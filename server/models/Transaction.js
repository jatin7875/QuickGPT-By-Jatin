import mongoose from "mongoose";

const transactionSchema = new mongoose.Schema({
  userId: {type: mongoose.Schema.Types.ObjectId, ref: "User", required: true},
  planId: {type: String, required: true },
  amount: {type: Number, required: true },
  credits: {type: Number, required: true, min: 1 },
  stripeSessionId: {type: String, unique: true, sparse: true },
  paymentStatus: {
    type: String,
    enum: ["pending", "paid", "failed"],
    default: "pending",
    index: true,
  },
  isPaid: {type: Boolean, default: false },
  creditsApplied: {type: Boolean, default: false },
  paidAt: {type: Date},
  fulfilledAt: {type: Date},
}, {timestamps: true})

const Transaction = mongoose.model('Transaction', transactionSchema);

export default Transaction;
