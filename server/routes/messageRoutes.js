import express from 'express';
import { protect } from '../middlewares/auth.js';
import { imageMessageController, textMessageController } from '../controllers/messageControllers.js';
import { messageRateLimit } from '../middlewares/rateLimits.js';

const messageRouter = express.Router()

messageRouter.post('/text', protect, messageRateLimit, textMessageController)
messageRouter.post('/image', protect, messageRateLimit, imageMessageController)

export default messageRouter
