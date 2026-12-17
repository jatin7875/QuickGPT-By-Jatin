import mongoose from "mongoose";
import Transaction from "../models/Transaction.js";
import { getStripe } from "../config/stripe.js";
import { fulfillPaidTransaction } from "../services/paymentService.js";

export const plans = [
  {
    _id: "basic",
    name: "Basic",
    price: 10,
    credits: 100,
    features: ["100 text generations", "50 image generations", "Standard support", "Access to basic models"],
  },
  {
    _id: "pro",
    name: "Pro",
    price: 20,
    credits: 500,
    features: ["500 text generations", "200 image generations", "Priority support", "Access to pro models", "Faster response time"],
  },
  {
    _id: "premium",
    name: "Premium",
    price: 30,
    credits: 1000,
    features: ["1000 text generations", "500 image generations", "24/7 VIP support", "Access to premium models", "Dedicated account manager"],
  },
];

export const paymentDependencies = {
  createCheckoutSession: (options) => getStripe().checkout.sessions.create(options),
  retrieveCheckoutSession: (sessionId) => getStripe().checkout.sessions.retrieve(sessionId),
};

const getClientOrigin = (req) => {
  const origin = process.env.CLIENT_URL || req.headers.origin;
  if (!origin) throw new Error("Client URL is not configured");

  const parsed = new URL(origin);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error("Client URL must use HTTP or HTTPS");
  }

  return parsed.origin;
};

export const getPlans = async (req, res) => {
  return res.json({ success: true, plans });
};

export const purchasePlan = async (req, res) => {
  let transaction;

  try {
    const { planId } = req.body;
    const userId = req.user._id;
    const plan = plans.find((item) => item._id === planId);

    if (!plan) {
      return res.status(400).json({ success: false, message: "Invalid plan" });
    }

    transaction = await Transaction.create({
      userId,
      planId: plan._id,
      amount: plan.price,
      credits: plan.credits,
      paymentStatus: "pending",
      isPaid: false,
    });

    const origin = getClientOrigin(req);
    const stripeSession = await paymentDependencies.createCheckoutSession({
      line_items: [
        {
          price_data: {
            currency: "usd",
            unit_amount: plan.price * 100,
            product_data: { name: plan.name },
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `${origin}/loading?transactionId=${transaction._id}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/credits`,
      metadata: {
        transactionId: transaction._id.toString(),
        appId: "quickgpt",
      },
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    });

    transaction.stripeSessionId = stripeSession.id;
    await transaction.save();

    return res.json({
      success: true,
      url: stripeSession.url,
      transactionId: transaction._id,
    });
  } catch (error) {
    if (transaction && !transaction.stripeSessionId) {
      await Transaction.updateOne(
        { _id: transaction._id, creditsApplied: false },
        { $set: { paymentStatus: "failed" } }
      ).catch(() => undefined);
    }

    return res.status(502).json({
      success: false,
      message: "Unable to start checkout right now",
    });
  }
};

export const getPaymentStatus = async (req, res) => {
  try {
    const { transactionId } = req.params;
    if (!mongoose.isValidObjectId(transactionId)) {
      return res.status(400).json({ success: false, message: "Invalid transaction ID" });
    }

    let transaction = await Transaction.findOne({
      _id: transactionId,
      userId: req.user._id,
    });

    if (!transaction) {
      return res.status(404).json({ success: false, message: "Transaction not found" });
    }

    if (transaction.creditsApplied) {
      return res.json({ success: true, status: "completed" });
    }

    if (transaction.paymentStatus === "failed" || !transaction.stripeSessionId) {
      return res.json({
        success: true,
        status: transaction.paymentStatus === "failed" ? "failed" : "pending",
      });
    }

    const stripeSession = await paymentDependencies.retrieveCheckoutSession(
      transaction.stripeSessionId
    );

    if (stripeSession.status === "expired") {
      await Transaction.updateOne(
        { _id: transactionId, userId: req.user._id, creditsApplied: false },
        { $set: { paymentStatus: "failed", isPaid: false } }
      );
      return res.json({ success: true, status: "failed" });
    }

    if (stripeSession.payment_status !== "paid") {
      return res.json({ success: true, status: "pending" });
    }

    await fulfillPaidTransaction({ transactionId, stripeSession });
    transaction = await Transaction.findById(transactionId).select("creditsApplied");

    return res.json({
      success: true,
      status: transaction?.creditsApplied ? "completed" : "pending",
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      message: "Payment status is temporarily unavailable",
    });
  }
};
