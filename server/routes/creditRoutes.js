import express from "express";
import { getPaymentStatus, getPlans, purchasePlan } from "../controllers/creditControllers.js";
import { protect } from "../middlewares/auth.js";
import { paymentStatusRateLimit, purchaseRateLimit } from "../middlewares/rateLimits.js";

const creditRouter = express.Router()

creditRouter.get('/plan', getPlans)
creditRouter.post('/purchase', protect, purchaseRateLimit, purchasePlan)
creditRouter.get('/status/:transactionId', protect, paymentStatusRateLimit, getPaymentStatus)

export default creditRouter
