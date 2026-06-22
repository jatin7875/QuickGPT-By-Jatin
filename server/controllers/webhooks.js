import Stripe from "stripe";
import Transaction from "../models/Transaction.js";
import User from "../models/User.js";

export const stripeWebhooks = async (request, response) => {
  const sig = request.headers["stripe-signature"];

  console.log("[Stripe Webhook] Received webhook event request.");
  console.log(`[Stripe Webhook] Stripe Signature Header: ${sig ? "Present" : "Missing"}`);
  console.log(`[Stripe Webhook] Payload size: ${request.body ? request.body.length : 0} bytes`);

  if (!process.env.STRIPE_SECRET_KEY) {
    console.error("[Stripe Webhook Error] STRIPE_SECRET_KEY environment variable is not defined!");
    return response.status(500).send("Server configuration error: STRIPE_SECRET_KEY is missing.");
  }

  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    console.error("[Stripe Webhook Error] STRIPE_WEBHOOK_SECRET environment variable is not defined!");
    return response.status(500).send("Server configuration error: STRIPE_WEBHOOK_SECRET is missing.");
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  let event;

  try {
    event = stripe.webhooks.constructEvent(
      request.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET
    );
    console.log(`[Stripe Webhook] Signature verified successfully. Event ID: ${event.id}, Type: ${event.type}`);
  } catch (error) {
    console.error(`[Stripe Webhook Error] Signature verification failed: ${error.message}`);
    return response.status(400).send(`Webhook Error: ${error.message}`);
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const { transactionId, appId } = session.metadata || {};

        console.log(`[Stripe Webhook] Processing checkout.session.completed. Metadata transactionId: ${transactionId}, appId: ${appId}`);

        if (appId !== "quickgpt") {
          console.log(`[Stripe Webhook] Ignored checkout session. AppId '${appId}' does not match 'quickgpt'.`);
          return response.json({ received: true, ignored: true });
        }

        if (!transactionId) {
          console.error("[Stripe Webhook Error] transactionId is missing in session metadata.");
          return response.status(400).send("Missing transactionId in metadata");
        }

        // ✅ IDEMPOTENCY check and transaction update:
        // Atomically find the unpaid transaction and mark it as paid.
        // This ensures that even if concurrent requests arrive, only one will succeed.
        console.log(`[Stripe Webhook] Querying and atomically updating transaction ${transactionId} to paid=true...`);
        const transaction = await Transaction.findOneAndUpdate(
          { _id: transactionId, isPaid: false },
          { $set: { isPaid: true } },
          { new: true }
        );

        if (!transaction) {
          console.warn(`[Stripe Webhook Warning] Transaction ${transactionId} not found or has already been marked as paid (duplicate event).`);
          return response.json({ received: true, alreadyProcessed: true });
        }

        console.log(`[Stripe Webhook] Transaction found and marked paid. Amount: $${transaction.amount}, Credits: ${transaction.credits}, UserId: ${transaction.userId}`);

        // ✅ User lookup
        console.log(`[Stripe Webhook] Finding user ${transaction.userId} for credit assignment...`);
        const user = await User.findById(transaction.userId);
        if (!user) {
          console.error(`[Stripe Webhook Error] User lookup failed. User with ID ${transaction.userId} does not exist. Reverting transaction payment status.`);
          // Revert the transaction payment state so Stripe can retry later
          await Transaction.updateOne({ _id: transactionId }, { $set: { isPaid: false } });
          return response.status(404).send("User not found");
        }

        console.log(`[Stripe Webhook] User found: ${user.name} (${user.email}). Current credits: ${user.credits}`);

        // ✅ Credit assignment & database update
        console.log(`[Stripe Webhook] Incrementing user credits by ${transaction.credits}...`);
        const userUpdate = await User.updateOne(
          { _id: transaction.userId },
          { $inc: { credits: transaction.credits } }
        );

        if (userUpdate.modifiedCount === 0) {
          console.error(`[Stripe Webhook Error] Database update failed. User credits were not modified. Reverting transaction payment status.`);
          // Revert the transaction payment state so Stripe can retry later
          await Transaction.updateOne({ _id: transactionId }, { $set: { isPaid: false } });
          return response.status(500).send("Failed to update user credits");
        }

        console.log(`[Stripe Webhook] Credit assignment successful! Added ${transaction.credits} credits to user ${transaction.userId}.`);
        break;
      }

      default:
        console.log(`[Stripe Webhook] Event ignored (no handler for type ${event.type}).`);
    }

    return response.json({ received: true });
  } catch (error) {
    console.error(`[Stripe Webhook Error] Webhook processing exception:`, error);
    return response.status(500).send("Internal Server Error");
  }
};

