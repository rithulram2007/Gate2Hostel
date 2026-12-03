import express from 'express';
import { imageUpload } from '../middlewares/imageUpload.js';
import {
  createOrder,
  getOrders,
  getOrderById,
  getOrderAttachment,
  acceptOrder,
  pickupOrder,
  renewOrderOtp,
  completeOrder,
  cancelOrder,
  getUserOrderHistory
} from '../controllers/orderController.js';
import { protect } from '../middlewares/authMiddleware.js';
import { otpLimiter, otpRenewalLimiter, walletLimiter } from '../middlewares/rateLimiters.js';

const router = express.Router();

router.route('/')
  .post(protect, walletLimiter, ...imageUpload('image'), createOrder)
  .get(protect, getOrders);

router.get('/history', protect, getUserOrderHistory);
router.get('/:id/attachment', protect, getOrderAttachment);

router.route('/:id')
  .get(protect, getOrderById);

router.put('/:id/accept', protect, acceptOrder);
router.put('/:id/pickup', protect, pickupOrder);
router.put('/:id/otp/renew', protect, otpRenewalLimiter, renewOrderOtp);
router.put('/:id/deliver', protect, otpLimiter, completeOrder);
router.put('/:id/complete', protect, otpLimiter, completeOrder);
router.put('/:id/cancel', protect, cancelOrder);

export default router;
