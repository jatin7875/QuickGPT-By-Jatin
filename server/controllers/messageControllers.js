import axios from "axios";
import mongoose from "mongoose";
import Chat from "../models/Chat.js";
import imagekit from "../config/imageKit.js";
import openai from "../config/openai.js";
import {
  ChatNotFoundError,
  commitGeneratedMessage,
  InsufficientCreditsError,
} from "../services/creditService.js";

const createUserMessage = (prompt) => ({
  role: "user",
  content: prompt,
  timestamp: Date.now(),
  isImage: false,
});

export const messageDependencies = {
  generateTextReply: async (prompt) => {
    const { choices } = await openai.chat.completions.create({
      model: "gemini-3-flash-preview",
      messages: [{ role: "user", content: prompt }],
    });

    if (!choices?.[0]?.message?.content) {
      throw new Error("The AI provider returned an empty response");
    }

    return {
      role: "assistant",
      content: choices[0].message.content,
      timestamp: Date.now(),
      isImage: false,
    };
  },

  generateImageReply: async (prompt, isPublished) => {
    const endpoint = process.env.IMAGEKIT_URL_ENDPOINT?.replace(/\/$/, "");
    if (!endpoint) {
      throw new Error("IMAGEKIT_URL_ENDPOINT is not configured");
    }

    const encodedPrompt = encodeURIComponent(prompt);
    const generatedImageUrl = `${endpoint}/ik-genimg-prompt-${encodedPrompt}/quickgpt/${Date.now()}.png?tr=w-800,h-800`;
    const aiImageResponse = await axios.get(generatedImageUrl, {
      responseType: "arraybuffer",
      timeout: 60_000,
      maxContentLength: 15 * 1024 * 1024,
    });

    const base64Image = `data:image/png;base64,${Buffer.from(
      aiImageResponse.data,
      "binary"
    ).toString("base64")}`;

    const uploadResponse = await imagekit.upload({
      file: base64Image,
      fileName: `${Date.now()}.png`,
      folder: "quickgpt",
    });

    return {
      role: "assistant",
      content: uploadResponse.url,
      timestamp: Date.now(),
      isImage: true,
      isPublished: Boolean(isPublished),
    };
  },
};

const validateRequest = async (req, res, cost) => {
  const { chatId, prompt } = req.body;

  if (!mongoose.isValidObjectId(chatId)) {
    res.status(400).json({ success: false, message: "Invalid chat ID" });
    return null;
  }

  if (typeof prompt !== "string" || !prompt.trim()) {
    res.status(400).json({ success: false, message: "Prompt is required" });
    return null;
  }

  if (req.user.credits < cost) {
    res.status(402).json({
      success: false,
      message: "You don't have enough credits to use this feature",
    });
    return null;
  }

  const ownsChat = await Chat.exists({ _id: chatId, userId: req.user._id });
  if (!ownsChat) {
    res.status(404).json({ success: false, message: "Chat not found" });
    return null;
  }

  return { chatId, prompt: prompt.trim() };
};

const handleControllerError = (error, res) => {
  if (error instanceof InsufficientCreditsError) {
    return res.status(402).json({ success: false, message: error.message });
  }

  if (error instanceof ChatNotFoundError) {
    return res.status(404).json({ success: false, message: error.message });
  }

  return res.status(502).json({
    success: false,
    message: "Unable to generate a response right now",
  });
};

export const textMessageController = async (req, res) => {
  try {
    const input = await validateRequest(req, res, 1);
    if (!input) return;

    const userMessage = createUserMessage(input.prompt);
    const reply = await messageDependencies.generateTextReply(input.prompt);

    await commitGeneratedMessage({
      userId: req.user._id,
      chatId: input.chatId,
      cost: 1,
      userMessage,
      reply,
    });

    return res.json({ success: true, reply });
  } catch (error) {
    return handleControllerError(error, res);
  }
};

export const imageMessageController = async (req, res) => {
  try {
    const input = await validateRequest(req, res, 2);
    if (!input) return;

    const userMessage = createUserMessage(input.prompt);
    const reply = await messageDependencies.generateImageReply(
      input.prompt,
      req.body.isPublished
    );

    await commitGeneratedMessage({
      userId: req.user._id,
      chatId: input.chatId,
      cost: 2,
      userMessage,
      reply,
    });

    return res.json({ success: true, reply });
  } catch (error) {
    return handleControllerError(error, res);
  }
};
