import express from 'express';
import { getChatMessages, sendChatMessage } from '../controllers/chatController.js';
import { protect } from '../middlewares/authMiddleware.js';
import { chatLimiter } from '../middlewares/rateLimiters.js';

const router = express.Router();

router.route('/:orderId')
  .get(protect, getChatMessages)
  .post(protect, chatLimiter, sendChatMessage);

export default router;
