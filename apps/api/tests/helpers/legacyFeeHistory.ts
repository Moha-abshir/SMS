import { eq, feePayments, paymentReversals } from "@school/shared";
import { db } from "../../src/config/db.js";

/** Marks a test receipt as a historical record. The fixture supplies the resulting bill balances. */
export async function seedReversedReceipt(paymentId: string, requesterId: string, approverId: string) {
  await db.update(feePayments).set({ isReversed: true }).where(eq(feePayments.id, paymentId));
  await db.insert(paymentReversals).values({
    originalPaymentId: paymentId,
    reason: "Historical correction",
    reversedById: requesterId,
    approvedById: approverId,
    decidedAt: new Date(),
  });
}
