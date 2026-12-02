import User from '../models/User.js';
import Review from '../models/Review.js';
import Transaction from '../models/Transaction.js';
import ApiError from '../utils/apiError.js';
import { parseAmount } from '../utils/money.js';
import { applyWalletChange, findReceipt, loadWallet, recordWalletEntry, saveReceipt, walletRequest, walletTransaction } from '../utils/wallet.js';
import cloudinary from 'cloudinary';

// @desc    Get current user profile
// @route   GET /api/profile/me
// @access  Private
export const getProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new ApiError('User not found', 404));
    }

    res.status(200).json({
      success: true,
      user
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile details
// @route   PUT /api/profile/update
// @access  Private
export const updateProfile = async (req, res, next) => {
  const { name, hostel, block, roomNumber, phone, role } = req.body;

  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new ApiError('User not found', 404));
    }

    // Update fields
    if (name) user.name = name;
    if (hostel) user.hostel = hostel;
    if (block) user.block = block;
    if (roomNumber) user.roomNumber = roomNumber;
    if (phone) user.phone = phone;
    if (role && ['student', 'partner'].includes(role)) {
      user.role = role;
    }

    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      user
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Update user profile picture
// @route   POST /api/profile/photo
// @access  Private
export const updateProfilePhoto = async (req, res, next) => {
  try {
    if (!req.file) {
      return next(new ApiError('Please upload an image file', 400));
    }

    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new ApiError('User not found', 404));
    }

    let photoUrl = '';

    // Handle Cloudinary upload if keys are not mocks
    if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_CLOUD_NAME !== 'mock_cloud_name') {
      // Buffer upload helper
      const uploadFromBuffer = () => {
        return new Promise((resolve, reject) => {
          const stream = cloudinary.v2.uploader.upload_stream(
            { folder: 'gate2hostel/profiles' },
            (error, result) => {
              if (result) {
                resolve(result.secure_url);
              } else {
                reject(error);
              }
            }
          );
          stream.end(req.file.buffer);
        });
      };
      
      photoUrl = await uploadFromBuffer();
    } else {
      // Local fallback representation for mock testing (encode as base64 data URI)
      const base64Image = req.file.buffer.toString('base64');
      photoUrl = `data:${req.file.mimetype};base64,${base64Image}`;
    }

    user.profilePhoto = photoUrl;
    await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile photo updated successfully',
      profilePhoto: photoUrl
    });
  } catch (error) {
    next(error);
  }
};

const changeWallet = async (req, entry, apply) => {
  const request = walletRequest(req, entry.description, entry.amount);
  const replayed = await walletTransaction(async (session) => {
    if (await findReceipt(request, session)) return true;
    const user = await loadWallet(req.user.id, session);
    await apply(user, session);
    await user.save({ session });
    await recordWalletEntry({ user: user._id, ...entry }, session);
    await saveReceipt(request, session);
    return false;
  });
  const user = await User.findById(req.user.id);
  if (!user) throw new ApiError('Wallet owner not found', 404);
  return { user, replayed };
};

const SECURITY_DEPOSIT = 500;

const checkSecurityDepositLedger = async (user, expected, session) => {
  const [ledger] = await Transaction.aggregate([
    { $match: {
      user: user._id, order: null, status: 'success',
      $or: [{ type: 'security_deposit' }, { type: 'deposit_refund', description: 'Security Deposit Refund' }]
    } },
    { $group: { _id: null, held: { $sum: { $ifNull: ['$amountExact', { $toDecimal: '$amount' }] } } } }
  ]).session(session);
  if (Number(ledger?.held.toString() ?? 0) !== expected) {
    throw new ApiError('Partner deposit records require reconciliation before this operation', 409);
  }
};

// @desc    Simulated wallet top-up
export const depositWallet = async (req, res, next) => {
  try {
    const amount = parseAmount(req.body?.amount, { minimum: 0.01, maximum: 10000, label: 'Deposit' });
    const { user, replayed } = await changeWallet(req, { amount, type: 'deposit', description: 'Wallet Top-up' },
      (wallet) => applyWalletChange(wallet, amount));
    res.status(200).json({
      success: true,
      message: 'Wallet top-up completed',
      walletBalance: user.walletBalance,
      replayed
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Lock the simulated security deposit and activate partner verification
export const paySecurityDeposit = async (req, res, next) => {
  try {
    const { user, replayed } = await changeWallet(req,
      { amount: -SECURITY_DEPOSIT, type: 'security_deposit', description: 'Partner Security Deposit' },
      async (wallet, session) => {
        if (wallet.isVerifiedPartner || wallet.securityDepositPaid) {
          throw new ApiError('A partner security deposit is already active', 409);
        }
        await checkSecurityDepositLedger(wallet, 0, session);
        applyWalletChange(wallet, -SECURITY_DEPOSIT, 'Insufficient wallet balance for the security deposit');
        wallet.isVerifiedPartner = true;
        wallet.securityDepositPaid = true;
      });
    res.status(200).json({ success: true, message: 'Partner security deposit processed', user, replayed });
  } catch (error) {
    next(error);
  }
};

// @desc    Refund a held security deposit and deactivate partner verification
export const refundSecurityDeposit = async (req, res, next) => {
  try {
    const { user, replayed } = await changeWallet(req,
      { amount: SECURITY_DEPOSIT, type: 'deposit_refund', description: 'Security Deposit Refund' },
      async (wallet, session) => {
        if (!wallet.isVerifiedPartner || !wallet.securityDepositPaid) {
          throw new ApiError('No security deposit found to refund', 409);
        }
        await checkSecurityDepositLedger(wallet, -SECURITY_DEPOSIT, session);
        applyWalletChange(wallet, SECURITY_DEPOSIT);
        wallet.isVerifiedPartner = false;
        wallet.securityDepositPaid = false;
      });
    res.status(200).json({ success: true, message: 'Partner security deposit refund processed', user, replayed });
  } catch (error) {
    next(error);
  }
};

// @desc    Get user public profile with ratings & reviews
// @route   GET /api/profile/public/:userId
// @access  Private
export const getPublicProfile = async (req, res, next) => {
  try {
    const user = await User.findById(req.params.userId).select(
      'name email profilePhoto role hostel block roomNumber averageRating totalReviews totalDeliveries completionRate complaintsCount statusBadge isVerifiedPartner'
    );

    if (!user) {
      return next(new ApiError('User not found', 404));
    }

    // Retrieve reviews referencing this user
    const reviews = await Review.find({ reviewee: req.params.userId })
      .select('rating comment reviewerName createdAt')
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      profile: user,
      reviews
    });
  } catch (error) {
    next(error);
  }
};
