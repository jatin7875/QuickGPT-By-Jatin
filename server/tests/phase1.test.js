import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryReplSet } from "mongodb-memory-server";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "phase-1-test-secret";
process.env.GEMINI_API_KEY = "phase-1-test-key";
process.env.IMAGEKIT_PUBLIC_KEY = "phase-1-public";
process.env.IMAGEKIT_PRIVATE_KEY = "phase-1-private";
process.env.IMAGEKIT_URL_ENDPOINT = "https://example.invalid";
process.env.STRIPE_SECRET_KEY = "sk_test_phase_1";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_phase_1";

const User = (await import("../models/User.js")).default;
const Chat = (await import("../models/Chat.js")).default;
const Transaction = (await import("../models/Transaction.js")).default;
const userRouter = (await import("../routes/userRoutes.js")).default;
const messageRouter = (await import("../routes/messageRoutes.js")).default;
const creditRouter = (await import("../routes/creditRoutes.js")).default;
const { messageDependencies } = await import("../controllers/messageControllers.js");
const { paymentDependencies } = await import("../controllers/creditControllers.js");
const { processCheckoutSession } = await import("../controllers/webhooks.js");
const { fulfillPaidTransaction } = await import("../services/paymentService.js");

const app = express();
app.use(express.json());
app.use("/api/user", userRouter);
app.use("/api/message", messageRouter);
app.use("/api/credit", creditRouter);

let replSet;

const tokenFor = (userId) => jwt.sign({ id: userId }, process.env.JWT_SECRET);

const paidStripeSession = (transaction, sessionId = "cs_test_paid") => ({
  id: sessionId,
  payment_status: "paid",
  currency: "usd",
  amount_total: transaction.amount * 100,
  metadata: {
    transactionId: transaction._id.toString(),
    appId: "quickgpt",
  },
});

test.before(async () => {
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger" },
  });
  await mongoose.connect(replSet.getUri(), { dbName: "quickgpt-phase-1" });
  await Promise.all([User.init(), Chat.init(), Transaction.init()]);
});

test.after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test.beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Chat.deleteMany({}),
    Transaction.deleteMany({}),
  ]);
});

test("registration, login, and user responses never expose password hashes", async () => {
  const registration = await request(app).post("/api/user/register").send({
    name: "Phase One",
    email: "phase1@example.com",
    password: "secure-password",
  });

  assert.equal(registration.status, 200);
  assert.equal(registration.body.success, true);
  assert.ok(registration.body.token);
  assert.equal("password" in registration.body, false);

  const storedDefault = await User.findOne({ email: "phase1@example.com" });
  assert.equal(storedDefault.password, undefined);
  const storedWithPassword = await User.findOne({ email: "phase1@example.com" }).select("+password");
  assert.match(storedWithPassword.password, /^\$2[aby]\$/);

  const login = await request(app).post("/api/user/login").send({
    email: "phase1@example.com",
    password: "secure-password",
  });
  assert.equal(login.body.success, true);
  assert.equal("password" in login.body, false);

  const userResponse = await request(app)
    .get("/api/user/data")
    .set("Authorization", login.body.token);
  assert.equal(userResponse.body.success, true);
  assert.deepEqual(
    Object.keys(userResponse.body.user).sort(),
    ["_id", "credits", "email", "name"]
  );
});

test("successful AI response persists messages and deducts exactly one credit", async () => {
  const user = await User.create({ name: "AI", email: "ai@example.com", password: "password" });
  const chat = await Chat.create({ userId: user._id, userName: user.name, name: "New Chat", messages: [] });
  messageDependencies.generateTextReply = async () => ({
    role: "assistant",
    content: "mocked reply",
    timestamp: Date.now(),
    isImage: false,
  });

  const response = await request(app)
    .post("/api/message/text")
    .set("Authorization", tokenFor(user._id))
    .send({ chatId: chat._id, prompt: "hello" });

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.equal((await User.findById(user._id)).credits, 19);
  assert.equal((await Chat.findById(chat._id)).messages.length, 2);
});

test("failed AI response does not deduct credits or persist messages", async () => {
  const user = await User.create({ name: "AI Fail", email: "fail@example.com", password: "password" });
  const chat = await Chat.create({ userId: user._id, userName: user.name, name: "New Chat", messages: [] });
  messageDependencies.generateTextReply = async () => {
    throw new Error("mock provider failure");
  };

  const response = await request(app)
    .post("/api/message/text")
    .set("Authorization", tokenFor(user._id))
    .send({ chatId: chat._id, prompt: "fail" });

  assert.equal(response.status, 502);
  assert.equal((await User.findById(user._id)).credits, 20);
  assert.equal((await Chat.findById(chat._id)).messages.length, 0);
});

test("insufficient balances reject generation before calling the provider", async () => {
  const user = await User.create({ name: "No Credit", email: "none@example.com", password: "password", credits: 0 });
  const chat = await Chat.create({ userId: user._id, userName: user.name, name: "New Chat", messages: [] });
  let providerCalled = false;
  messageDependencies.generateTextReply = async () => {
    providerCalled = true;
    throw new Error("must not be called");
  };

  const response = await request(app)
    .post("/api/message/text")
    .set("Authorization", tokenFor(user._id))
    .send({ chatId: chat._id, prompt: "hello" });

  assert.equal(response.status, 402);
  assert.equal(providerCalled, false);
  assert.equal((await User.findById(user._id)).credits, 0);
});

test("concurrent generation cannot drive the credit balance below zero", async () => {
  const user = await User.create({ name: "Concurrent", email: "concurrent@example.com", password: "password", credits: 1 });
  const chat = await Chat.create({ userId: user._id, userName: user.name, name: "New Chat", messages: [] });
  messageDependencies.generateTextReply = async () => ({
    role: "assistant",
    content: "mocked reply",
    timestamp: Date.now(),
    isImage: false,
  });

  const send = () => request(app)
    .post("/api/message/text")
    .set("Authorization", tokenFor(user._id))
    .send({ chatId: chat._id, prompt: "race" });
  const responses = await Promise.all([send(), send()]);

  assert.deepEqual(responses.map((item) => item.status).sort(), [200, 402]);
  assert.equal((await User.findById(user._id)).credits, 0);
  assert.equal((await Chat.findById(chat._id)).messages.length, 2);
});

test("duplicate paid webhook delivery applies credits exactly once", async () => {
  const user = await User.create({ name: "Paid", email: "paid@example.com", password: "password" });
  const transaction = await Transaction.create({
    userId: user._id,
    planId: "basic",
    amount: 10,
    credits: 100,
    stripeSessionId: "cs_test_duplicate",
  });
  const stripeSession = paidStripeSession(transaction, "cs_test_duplicate");

  const results = await Promise.all([
    processCheckoutSession(stripeSession),
    processCheckoutSession(stripeSession),
  ]);

  assert.ok(results.every((item) => ["applied", "already_applied"].includes(item.status)));
  assert.equal((await User.findById(user._id)).credits, 120);
  assert.equal((await Transaction.findById(transaction._id)).creditsApplied, true);
});

test("unpaid Checkout completion never applies credits", async () => {
  const user = await User.create({ name: "Unpaid", email: "unpaid@example.com", password: "password" });
  const transaction = await Transaction.create({
    userId: user._id,
    planId: "basic",
    amount: 10,
    credits: 100,
    stripeSessionId: "cs_test_unpaid",
  });
  const stripeSession = {
    ...paidStripeSession(transaction, "cs_test_unpaid"),
    payment_status: "unpaid",
  };

  const result = await processCheckoutSession(stripeSession);
  assert.equal(result.status, "pending");
  assert.equal((await User.findById(user._id)).credits, 20);
  assert.equal((await Transaction.findById(transaction._id)).creditsApplied, false);
});

test("database failure during fulfillment rolls back the user credit increment", async () => {
  const user = await User.create({ name: "Rollback", email: "rollback@example.com", password: "password" });
  const transaction = await Transaction.create({
    userId: user._id,
    planId: "basic",
    amount: 10,
    credits: 100,
    stripeSessionId: "cs_test_rollback",
  });
  const originalSave = Transaction.prototype.save;
  Transaction.prototype.save = async function forcedFailure() {
    throw new Error("forced transaction save failure");
  };

  try {
    await assert.rejects(
      fulfillPaidTransaction({
        transactionId: transaction._id,
        stripeSession: paidStripeSession(transaction, "cs_test_rollback"),
      }),
      /forced transaction save failure/
    );
  } finally {
    Transaction.prototype.save = originalSave;
  }

  assert.equal((await User.findById(user._id)).credits, 20);
  assert.equal((await Transaction.findById(transaction._id)).creditsApplied, false);
});

test("payment status reconciliation validates Stripe and fulfills a delayed webhook", async () => {
  const user = await User.create({ name: "Reconcile", email: "reconcile@example.com", password: "password" });
  const transaction = await Transaction.create({
    userId: user._id,
    planId: "basic",
    amount: 10,
    credits: 100,
    stripeSessionId: "cs_test_reconcile",
  });
  paymentDependencies.retrieveCheckoutSession = async () =>
    paidStripeSession(transaction, "cs_test_reconcile");

  const response = await request(app)
    .get(`/api/credit/status/${transaction._id}`)
    .set("Authorization", tokenFor(user._id));

  assert.equal(response.status, 200);
  assert.equal(response.body.status, "completed");
  assert.equal((await User.findById(user._id)).credits, 120);
  assert.equal((await Transaction.findById(transaction._id)).creditsApplied, true);
});

test("authentication endpoints enforce their configured rate limit", async () => {
  const responses = [];
  for (let attempt = 0; attempt < 25; attempt += 1) {
    responses.push(await request(app).post("/api/user/login").send({
      email: "rate-limit@example.com",
      password: "wrong-password",
    }));
  }

  assert.ok(responses.some((response) => response.status === 429));
  const limited = responses.find((response) => response.status === 429);
  assert.equal(limited.body.success, false);
});
