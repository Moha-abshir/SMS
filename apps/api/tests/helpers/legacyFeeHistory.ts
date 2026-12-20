import { eq, feePayments } from "@school/shared";
import { db } from "../../src/config/db.js";

/** Marks a test receipt as a historical record. The fixture supplies the resulting bill balances. */
export async function seedReversedReceipt(paymentId: string, _requesterId: string, _approverId: string) {
  await db.update(feePayments).set({ isReversed: true }).where(eq(feePayments.id, paymentId));
}
