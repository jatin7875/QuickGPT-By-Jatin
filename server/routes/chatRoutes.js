import express from "express";
import { createChat, deleteChat, getChats } from "../controllers/chatControllers.js";
import { protect } from "../middlewares/auth.js";

const chatRouter = express.Router();

chatRouter.get('/create', protect, createChat)
chatRouter.get('/get', protect, getChats)
chatRouter.delete('/:chatId', protect, deleteChat)


export default chatRouter