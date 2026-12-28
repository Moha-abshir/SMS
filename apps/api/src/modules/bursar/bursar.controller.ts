import type { Request, Response } from "express";
import { z } from "zod";
import { db } from "../../config/db.js";
import { BursarService } from "./bursar.service.js";
import { FeeDeferralsService } from "../finance/feeDeferrals.service.js";
import {
  balanceFilters,
  auditFilters,
  classPaymentStatus,
  entryInput,
  expenseInput,
  pageFilters,
  periodFilters,
  validateAttachment,
} from "./bursar.rules.js";
import { currentFinanceTerm, FinanceValidationError, type FinanceTransaction } from "../finance/financeRules.js";
import { logServerError } from "../../utils/publicError.js";

type Action = (req: Request) => Promise<unknown>;
type CurrentPeriod = { id: string; year: number; termNumber: number; schoolName: string };
function readCurrentPeriod(
  req: Request,
  query: (period: CurrentPeriod, reader: FinanceTransaction) => Promise<Record<string, unknown>>,
) {
  return db.transaction(async (reader) => {
    const { id, year, termNumber, schoolName } = await currentFinanceTerm(reader);
    const period = { id, year, termNumber, schoolName };
    if (req.query.currentTermId && req.query.currentTermId !== id)
      throw new FinanceValidationError("The school term changed. Refresh the current period.");
    return { ...await query(period, reader), period };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
export function bursarRead(action: Action) {
  return async (req: Request, res: Response) => {
    try {
      res.json({ success: true, data: await action(req) });
    } catch (error) {
      failure(res, error, false);
    }
  };
}
function failure(res: Response, error: unknown, write: boolean) {
  const invalid =
    error instanceof z.ZodError || error instanceof FinanceValidationError;
  if (!invalid) logServerError("Bursar workspace request failed", error);
  res.status(invalid ? 400 : write ? 503 : 500).json({
    success: false,
    message: invalid
      ? error instanceof z.ZodError
        ? error.issues[0]?.message || "Invalid finance details."
        : error.message
      : write
        ? "Transaction outcome could not be confirmed. Check history or retry the same request before starting another."
        : "Could not load finance records. Please retry.",
  });
}
export class BursarController {
  static options = bursarRead(() => BursarService.options(true));
  static outstandingClasses = bursarRead((req) =>
    readCurrentPeriod(req, (period, reader) => BursarService.outstandingClasses({
      academicYear: period.year,
      termNumber: period.termNumber,
    }, reader)),
  );
  static outstandingLearners = bursarRead(async (req) => {
    const classId = z.uuid().parse(req.params.classId);
    const paymentStatus = classPaymentStatus.default("all").parse(req.query.paymentStatus);
    const pagination = pageFilters.parse(req.query);
    return readCurrentPeriod(req, async (period, reader) => {
      const result = await BursarService.balances({
        ...pagination,
        classId,
        paymentStatus,
        academicYear: period.year,
        termNumber: period.termNumber,
      }, reader);
      return { ...result, classId, paymentStatus };
    });
  });
  static outstandingLearnerPrintList = bursarRead((req) => {
    const classId = z.uuid().parse(req.params.classId);
    const paymentStatus = classPaymentStatus.default("all").parse(req.query.paymentStatus);
    return readCurrentPeriod(req, async (period, reader) => {
      const items = await BursarService.outstandingLearnerPrintList(
        { academicYear: period.year, termNumber: period.termNumber },
        classId, paymentStatus, reader,
      );
      return { items, classId, paymentStatus };
    });
  });
  static outstandingCarryForward = bursarRead((req) => {
    const { limit, offset } = pageFilters.parse(req.query);
    return readCurrentPeriod(req, (period, reader) => FeeDeferralsService.incoming(period, limit, offset, reader));
  });
  static exportBalances = bursarRead(async (req) => {
    const term = await currentFinanceTerm();
    if (
      (req.query.academicYear !== undefined && Number(req.query.academicYear) !== term.year) ||
      (req.query.termNumber !== undefined && Number(req.query.termNumber) !== term.termNumber)
    ) {
      throw new FinanceValidationError("Learner balances use the current school term. Reload this page.");
    }
    if (req.query.currentTermId && req.query.currentTermId !== term.id) {
      throw new FinanceValidationError("The school term changed. Refresh the current period.");
    }
    return BursarService.exportBalances(
      balanceFilters.parse({ ...req.query, academicYear: term.year, termNumber: term.termNumber }),
    );
  });
  static balances = bursarRead(async(req) => {
    const term=await currentFinanceTerm();
    if((req.query.academicYear!==undefined&&Number(req.query.academicYear)!==term.year)||(req.query.termNumber!==undefined&&Number(req.query.termNumber)!==term.termNumber))throw new FinanceValidationError('Learner balances use the current school term. Reload this page.');
    if(req.query.currentTermId && req.query.currentTermId!==term.id)throw new FinanceValidationError('The school term changed. Refresh the current period.');
    const result=await BursarService.balances(balanceFilters.parse({...req.query,academicYear:term.year,termNumber:term.termNumber}));
    return {...result,period:term};
  });
  static report = bursarRead((req) =>
    BursarService.report(periodFilters.parse(req.query)),
  );
  static reportTransactions = bursarRead((req) =>
    BursarService.reportTransactions(
      z.enum(["collections", "expenses", "income"]).parse(req.params.kind),
      periodFilters.parse(req.query),
    ),
  );
  static dashboard = bursarRead((req) =>
    BursarService.dashboard(periodFilters.parse(req.query)),
  );
  static audit = bursarRead((req) =>
    BursarService.audit(auditFilters.parse(req.query)),
  );
  static entries(kind: "expense" | "income") {
    return bursarRead((req) => {
      const pagination = pageFilters.parse(req.query);
      const approvalStatus =
        kind === "expense" && req.query.approvalStatus
          ? z.enum(["PENDING_APPROVAL", "APPROVED", "DECLINED"]).parse(req.query.approvalStatus)
          : undefined;
      if (req.query.historical === "true") {
        const period = periodFilters.parse(req.query);
        return db.transaction(async (reader) => {
          const current = await currentFinanceTerm(reader);
          const data = await BursarService.entries(
            kind,
            {
              ...pagination,
              academicYear: period.academicYear,
              termNumber: period.termNumber,
              approvalStatus,
            },
            reader,
          );
          const isCurrent =
            period.academicYear === current.year &&
            period.termNumber === current.termNumber;
          return {
            ...data,
            historical: !isCurrent,
            period: {
              id: isCurrent ? current.id : `historical-${period.academicYear}-${period.termNumber ?? "all"}`,
              year: period.academicYear,
              termNumber: period.termNumber ?? 0,
              schoolName: current.schoolName,
            },
          };
        }, { isolationLevel: "repeatable read", accessMode: "read only" });
      }
      return readCurrentPeriod(req, (period, reader) =>
        BursarService.entries(
          kind,
          {
            ...pagination,
            academicYear: period.year,
            termNumber: period.termNumber,
            approvalStatus,
          },
          reader,
        ),
      );
    });
  }
  static record(kind: "expense" | "income") {
    return async (req: Request, res: Response) => {
      try {
        const result = await BursarService.record(
          kind,
          (kind === "expense" ? expenseInput : entryInput).parse(req.body),
          req.user!.id,
          validateAttachment(req.file),
          req.user!.roleName,
        );
        res
          .status(result.alreadyRecorded ? 200 : 201)
          .json({ success: true, data: result });
      } catch (error) {
        failure(res, error, true);
      }
    };
  }
  static decideExpense = bursarRead((req) => {
    const body = z
      .object({
        decision: z.enum(["APPROVE", "DECLINE"]),
        reason: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);
    return BursarService.decideExpense(
      z.uuid().parse(req.params.id),
      body.decision,
      body.reason,
      req.user!.id,
    );
  });
  static voidEntry(kind: "expense" | "income") {
    return bursarRead((req) =>
      BursarService.voidEntry(
        kind,
        z.uuid().parse(req.params.id),
        z.string().trim().min(10).max(1000).parse(req.body.reason),
        req.user!.id,
      ),
    );
  }
  static category = bursarRead((req) => {
    const input = z
      .object({
        name: z.string().trim().min(2).max(100),
        description: z.string().trim().max(1000).default(""),
      })
      .parse(req.body);
    return BursarService.category(input.name, input.description, req.user!.id);
  });
  static updateCategory = bursarRead((req) =>
    BursarService.updateCategory(
      z.uuid().parse(req.params.id),
      z
        .object({
          name: z.string().trim().min(2).max(100).optional(),
          archived: z.boolean().optional(),
        })
        .refine((v) => v.name || v.archived, "Choose a category change.")
        .parse(req.body),
      req.user!.id,
    ),
  );
  static attachment(kind: "expense" | "income") {
    return async (req: Request, res: Response) => {
      try {
        const file = await BursarService.attachment(kind, z.uuid().parse(req.params.id));
        res.setHeader("Content-Type", String(file.type));
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${String(file.name).replace(/[^a-zA-Z0-9._ -]/g, "_")}"`,
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "private, no-store");
        res.send(file.data);
      } catch (error) {
        failure(res, error, false);
      }
    };
  }
}
