import Stripe from "stripe";

let stripeClient;

export const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY is not configured");
  }

  if (!stripeClient) {
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }

  return stripeClient;
};

export const resetStripeClientForTests = () => {
  if (process.env.NODE_ENV === "test") {
    stripeClient = undefined;
  }
};
