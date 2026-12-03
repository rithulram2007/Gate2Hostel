import express from 'express';
import { register, login, googleLogin, refresh, logout, verifyEmail, resendVerification, forgotPassword, resetPassword } from '../controllers/authController.js';
import { loginLimiter, registerLimiter, emailActionLimiter, mailboxLimiter, authTokenLimiter } from '../middlewares/rateLimiters.js';

const router = express.Router();

router.post('/register', registerLimiter, mailboxLimiter, register);
router.post('/login', loginLimiter, login);
router.post('/google', loginLimiter, googleLogin);
router.post('/verify-email', authTokenLimiter, verifyEmail);
router.post('/resend-verification', emailActionLimiter, mailboxLimiter, resendVerification);
router.post('/forgot-password', emailActionLimiter, mailboxLimiter, forgotPassword);
router.post('/reset-password', authTokenLimiter, resetPassword);
router.post('/refresh', authTokenLimiter, refresh);
router.post('/logout', logout);

export default router;
