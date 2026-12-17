import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const commonOptions = {
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    success: false,
    message: "Too many requests. Please try again later.",
  }),
};

const authenticatedKey = (req) =>
  req.user?._id?.toString() || ipKeyGenerator(req.ip);

export const authRateLimit = rateLimit({
  ...commonOptions,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => ipKeyGenerator(req.ip),
});

export const messageRateLimit = rateLimit({
  ...commonOptions,
  windowMs: 60 * 1000,
  limit: 30,
  keyGenerator: authenticatedKey,
});

export const purchaseRateLimit = rateLimit({
  ...commonOptions,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: authenticatedKey,
});

export const paymentStatusRateLimit = rateLimit({
  ...commonOptions,
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: authenticatedKey,
});
