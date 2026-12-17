import mongoose from "mongoose";
import Chat from "../models/Chat.js";
import User from "../models/User.js";

export class InsufficientCreditsError extends Error {
  constructor() {
    super("You don't have enough credits to use this feature");
    this.name = "InsufficientCreditsError";
  }
}

export class ChatNotFoundError extends Error {
  constructor() {
    super("Chat not found");
    this.name = "ChatNotFoundError";
  }
}

export const commitGeneratedMessage = async ({
  userId,
  chatId,
  cost,
  userMessage,
  reply,
}) => {
  const session = await mongoose.startSession();

  try {
    await session.withTransaction(async () => {
      const creditResult = await User.updateOne(
        { _id: userId, credits: { $gte: cost } },
        { $inc: { credits: -cost } },
        { session }
      );

      if (creditResult.modifiedCount !== 1) {
        throw new InsufficientCreditsError();
      }

      const chatResult = await Chat.updateOne(
        { _id: chatId, userId },
        { $push: { messages: { $each: [userMessage, reply] } } },
        { session, runValidators: true }
      );

      if (chatResult.modifiedCount !== 1) {
        throw new ChatNotFoundError();
      }
    });
  } finally {
    await session.endSession();
  }
};
