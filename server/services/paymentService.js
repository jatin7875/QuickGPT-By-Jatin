import mongoose from "mongoose";
import Transaction from "../models/Transaction.js";
import User from "../models/User.js";

export class PaymentValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "PaymentValidationError";
  }
}

const validatePaidSession = (transaction, stripeSession) => {
  if (!Number.isSafeInteger(transaction.credits) || transaction.credits < 1) {
    throw new PaymentValidationError("Transaction credit quantity is invalid");
  }

  if (!stripeSession || stripeSession.payment_status !== "paid") {
    throw new PaymentValidationError("Payment has not been confirmed");
  }

  if (
    stripeSession.metadata?.appId !== "quickgpt" ||
    stripeSession.metadata?.transactionId !== transaction._id.toString()
  ) {
    throw new PaymentValidationError("Payment metadata does not match the transaction");
  }

  if (
    stripeSession.currency !== "usd" ||
    stripeSession.amount_total !== Math.round(transaction.amount * 100)
  ) {
    throw new PaymentValidationError("Payment amount does not match the transaction");
  }

  if (
    transaction.stripeSessionId &&
    transaction.stripeSessionId !== stripeSession.id
  ) {
    throw new PaymentValidationError("Stripe session does not match the transaction");
  }
};

export const fulfillPaidTransaction = async ({ transactionId, stripeSession }) => {
  const mongoSession = await mongoose.startSession();
  let fulfillmentStatus = "applied";

  try {
    await mongoSession.withTransaction(async () => {
      const transaction = await Transaction.findById(transactionId).session(mongoSession);

      if (!transaction) {
        throw new PaymentValidationError("Transaction not found");
      }

      validatePaidSession(transaction, stripeSession);

      if (transaction.creditsApplied) {
        fulfillmentStatus = "already_applied";
        return;
      }

      const userResult = await User.updateOne(
        { _id: transaction.userId },
        { $inc: { credits: transaction.credits } },
        { session: mongoSession }
      );

      if (userResult.modifiedCount !== 1) {
        throw new Error("User credit update failed");
      }

      transaction.stripeSessionId = stripeSession.id;
      transaction.paymentStatus = "paid";
      transaction.isPaid = true;
      transaction.creditsApplied = true;
      transaction.paidAt ||= new Date();
      transaction.fulfilledAt = new Date();
      await transaction.save({ session: mongoSession });
    });

    return fulfillmentStatus;
  } finally {
    await mongoSession.endSession();
  }
};
