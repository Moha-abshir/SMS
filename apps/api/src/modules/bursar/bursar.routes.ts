import {
  Router,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import multer from "multer";
import { authenticate, hasDelegatedPermission } from "../../middleware/auth.js";
import { BursarController as C } from "./bursar.controller.js";

const router = Router();
router.use(authenticate);
// Role checks are intentional: stale permission claims cannot expand financial access.
// Only explicit delegated permissions granted by the Head Teacher extend read access.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (
    ["BURSAR", "HEAD_TEACHER"].includes(req.user!.roleName) ||
    hasDelegatedPermission(req, "finance:view") ||
    hasDelegatedPermission(req, "finance:reports_read")
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Finance access is restricted to the bursar and Head Teacher.",
  });
});
const requireReportsRead = (req: Request, res: Response, next: NextFunction) => {
  if (
    ["BURSAR", "HEAD_TEACHER"].includes(req.user!.roleName) ||
    hasDelegatedPermission(req, "finance:reports_read")
  ) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Finance and Reporting oversight access denied.",
  });
};
const bursarOnly = (req: Request, res: Response, next: NextFunction) => {
  if (req.user!.roleName !== "BURSAR")
    return res.status(403).json({
      success: false,
      message: "Finance and Reporting is restricted to the bursar.",
    });
  next();
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1, fields: 15, fieldSize: 10000 },
}).single("attachment");
const attachmentUpload = (req: Request, res: Response, next: NextFunction) =>
  upload(req, res, (error) => {
    if (error)
      return res.status(400).json({
        success: false,
        message: "Attach one PDF, PNG or JPEG of at most 2 MB.",
      });
    next();
  });
router.get("/options", C.options);
router.get("/balances/export", C.exportBalances);
router.get("/balances", C.balances);
router.get("/outstanding-fees/classes", C.outstandingClasses);
router.get("/outstanding-fees/classes/:classId", C.outstandingLearners);
router.get("/outstanding-fees/classes/:classId/print-list", C.outstandingLearnerPrintList);
router.get("/outstanding-fees/carry-forward", C.outstandingCarryForward);
router.get("/reports", requireReportsRead, C.report);
router.get("/reports/:kind", requireReportsRead, C.reportTransactions);
router.get("/audit", requireReportsRead, C.audit);
router.get("/expenses", requireReportsRead, C.entries("expense"));
router.get("/expenses/:id/attachment", requireReportsRead, C.attachment("expense"));
router.get("/income", requireReportsRead, C.entries("income"));
router.get("/income/:id/attachment", requireReportsRead, C.attachment("income"));

router.use(bursarOnly);
router.get("/dashboard", C.dashboard);
router.post("/categories", C.category);
router.put("/categories/:id", C.updateCategory);
router.post("/expenses", attachmentUpload, C.record("expense"));
router.post("/expenses/:id/void", C.voidEntry("expense"));
router.post("/income", attachmentUpload, C.record("income"));
router.post("/income/:id/void", C.voidEntry("income"));
export default router;
