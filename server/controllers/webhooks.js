import Transaction from "../models/Transaction.js";
import { getStripe } from "../config/stripe.js";
import {
  fulfillPaidTransaction,
  PaymentValidationError,
} from "../services/paymentService.js";

export const processCheckoutSession = async (stripeSession) => {
  const { transactionId, appId } = stripeSession.metadata || {};

  if (appId !== "quickgpt") {
    return { status: "ignored" };
  }

  if (!transactionId) {
    throw new PaymentValidationError("Missing transaction metadata");
  }

  if (stripeSession.payment_status !== "paid") {
    return { status: "pending" };
  }

  const status = await fulfillPaidTransaction({ transactionId, stripeSession });
  return { status };
};

const markPaymentFailed = async (stripeSession) => {
  const { transactionId, appId } = stripeSession.metadata || {};
  if (appId !== "quickgpt" || !transactionId) return;

  await Transaction.updateOne(
    { _id: transactionId, creditsApplied: false },
    {
      $set: {
        stripeSessionId: stripeSession.id,
        paymentStatus: "failed",
        isPaid: false,
      },
    }
  );
};

export const stripeWebhooks = async (request, response) => {
  const signature = request.headers["stripe-signature"];

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    return response.status(500).json({ error: "Stripe webhook is not configured" });
  }

  let event;
  try {
    event = getStripe().webhooks.constructEvent(
      request.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    return response.status(400).json({ error: "Invalid webhook signature" });
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await processCheckoutSession(event.data.object);
        break;
      case "checkout.session.async_payment_failed":
      case "checkout.session.expired":
        await markPaymentFailed(event.data.object);
        break;
      default:
        break;
    }

    return response.json({ received: true });
  } catch (error) {
    if (error instanceof PaymentValidationError) {
      return response.status(400).json({ error: error.message });
    }

    return response.status(500).json({ error: "Webhook processing failed" });
  }
};
