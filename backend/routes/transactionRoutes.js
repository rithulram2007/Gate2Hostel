import express from 'express';
import { getEarnings, getTransactions } from '../controllers/transactionController.js';
import { protect } from '../middlewares/authMiddleware.js';

const router = express.Router();

// All transaction routes are strictly authenticated
router.use(protect);

router.get('/', getTransactions);
router.get('/earnings', getEarnings);

export default router;
