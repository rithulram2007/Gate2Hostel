import express from 'express';
import { imageUpload } from '../middlewares/imageUpload.js';
import { getProfile, updateProfile, updateProfilePhoto, depositWallet, getPublicProfile, paySecurityDeposit, refundSecurityDeposit } from '../controllers/profileController.js';
import { walletLimiter } from '../middlewares/rateLimiters.js';
import { protect } from '../middlewares/authMiddleware.js';

const router = express.Router();

router.get('/me', protect, getProfile);
router.put('/update', protect, updateProfile);
router.post('/photo', protect, ...imageUpload('photo'), updateProfilePhoto);
router.post('/wallet/deposit', protect, walletLimiter, depositWallet);
router.post('/partner/verify', protect, walletLimiter, paySecurityDeposit);
router.post('/partner/refund', protect, walletLimiter, refundSecurityDeposit);
router.get('/public/:userId', protect, getPublicProfile);

export default router;
