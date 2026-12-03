import { Types } from 'mongoose';
import Transaction from '../models/Transaction.js';
import ApiError from '../utils/apiError.js';

const VALID_TYPES = [
  'deposit',
  'withdrawal',
  'reward_payment',
  'reward_received',
  'security_deposit',
  'deposit_refund'
];

// @desc    Get user's transaction history (paginated, filtered, newest first)
// @route   GET /api/transactions
// @access  Private (strictly authenticated user)
export const getTransactions = async (req, res, next) => {
  try {
    const { page = 1, limit = 10, type } = req.query;

    // Build query strictly scoped to authenticated user ID
    const query = { user: req.user.id || req.user._id };

    // Validate type filter if provided
    if (type) {
      const typeList = String(type)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      if (typeList.length === 0 || !typeList.every((t) => VALID_TYPES.includes(t))) {
        return next(
          new ApiError(
            `Invalid transaction type filter. Allowed types: ${VALID_TYPES.join(', ')}`,
            400
          )
        );
      }

      query.type = typeList.length === 1 ? typeList[0] : { $in: typeList };
    }

    // Sanitize pagination inputs
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const rawLimit = parseInt(limit, 10) || 10;
    const parsedLimit = Math.min(50, Math.max(1, isNaN(rawLimit) ? 10 : rawLimit));
    const skip = (parsedPage - 1) * parsedLimit;

    // Total count for pagination metadata
    const total = await Transaction.countDocuments(query);
    const totalPages = Math.ceil(total / parsedLimit) || 1;

    // Query transactions (utilizing index { user: 1, createdAt: -1 })
    const transactions = await Transaction.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parsedLimit)
      .populate('order', 'itemName category status rewardAmount');

    res.status(200).json({
      success: true,
      transactions,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        totalPages
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getEarnings = async (req, res, next) => {
  try {
    const [earnings] = await Transaction.aggregate([
      { $match: { user: new Types.ObjectId(req.user.id), type: 'reward_received', status: 'success' } },
      { $group: {
        _id: null,
        total: { $sum: { $ifNull: ['$amountExact', { $toDecimal: '$amount' }] } },
        count: { $sum: 1 }
      } }
    ]);
    const total = earnings?.total.toString().replace(/(\.\d*?)0+(?=e|$)/i, '$1').replace(/\.(?=e|$)/i, '') ?? '0';
    res.json({ total, count: earnings?.count ?? 0 });
  } catch (error) {
    next(error);
  }
};
