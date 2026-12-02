import crypto from 'crypto';
import Order, { DELIVERED_STATUSES, PICKED_UP_STATUSES, normalizeOrderStatus } from '../models/Order.js';
import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import ApiError from '../utils/apiError.js';
import cloudinary from 'cloudinary';

const OTP_LIFETIME = 30 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const otpIssuedAt = { $ifNull: ['$otpSentAt', '$createdAt'] };
const otpExpiry = { $add: [otpIssuedAt, OTP_LIFETIME] };
const validOtp = {
  $and: [
    { $gt: [otpExpiry, '$$NOW'] },
    { $lt: [{ $ifNull: ['$otpAttempts', 0] }, MAX_OTP_ATTEMPTS] }
  ]
};

const newOtp = (previous) => {
  let otp;
  do {
    otp = crypto.randomInt(100000, 1000000).toString();
  } while (otp === previous);
  return { otp, otpAttempts: 0, otpSentAt: new Date() };
};

const serializeOrder = (order, { owner = false, participant = false } = {}) => {
  const result = order.toObject ? order.toObject() : { ...order };
  result.status = normalizeOrderStatus(result.status);
  const isPickedUp = result.status === 'picked_up';
  if (isPickedUp && (owner || participant)) {
    result.otpExpiresAt = new Date(new Date(result.otpSentAt || result.createdAt).getTime() + OTP_LIFETIME);
  } else {
    delete result.otpAttempts;
  }
  if (!owner || !isPickedUp || result.otpExpiresAt <= Date.now() || result.otpAttempts >= MAX_OTP_ATTEMPTS) {
    delete result.otp;
  }
  delete result.otpSentAt;
  return result;
};

const notifyOrder = (io, order, event = 'order_status_change') => {
  const rooms = [order.id, `user:${order.student}`];
  if (order.partner) rooms.push(`user:${order.partner}`);
  io.to(rooms).emit(event, { orderId: order.id, status: normalizeOrderStatus(order.status) });
};

const requireParticipant = async (orderId, field, userId, select = '') => {
  const order = await Order.findById(orderId).select(select);
  if (!order) throw new ApiError('Order not found', 404);
  if (order[field]?.toString() !== userId) {
    const role = field === 'student' ? 'requester' : 'assigned delivery partner';
    throw new ApiError(`Only the ${role} can perform this action`, 403);
  }
  return order;
};

// @desc    Create new order
// @route   POST /api/orders
// @access  Private
export const createOrder = async (req, res, next) => {
  const { category, itemName, pickupLocation, dropHostel, rewardAmount, expectedTime, specialInstructions } = req.body;

  // Strict input validation & boundaries
  if (!itemName || typeof itemName !== 'string' || itemName.trim() === '') {
    return next(new ApiError('Please specify the item name(s)', 400));
  }
  if (itemName.trim().length > 100) {
    return next(new ApiError('Item name cannot exceed 100 characters', 400));
  }
  if (specialInstructions && typeof specialInstructions === 'string' && specialInstructions.trim().length > 500) {
    return next(new ApiError('Special instructions cannot exceed 500 characters', 400));
  }

  const requiredReward = Number(rewardAmount);
  if (isNaN(requiredReward) || requiredReward < 10) {
    return next(new ApiError('Reward amount must be at least ₹10', 400));
  }

  let escrowDeducted = false;
  let createdOrder = null;

  try {
    // Atomic escrow deduction: only succeeds if balance >= requiredReward
    const student = await User.findOneAndUpdate(
      { _id: req.user.id, walletBalance: { $gte: requiredReward } },
      { $inc: { walletBalance: -requiredReward } },
      { new: true }
    );

    if (!student) {
      return next(new ApiError('Insufficient wallet balance. Please deposit funds first.', 400));
    }
    escrowDeducted = true;

    // Handle image upload if present
    let attachmentImage = '';
    if (req.file) {
      if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_CLOUD_NAME !== 'mock_cloud_name') {
        const uploadFromBuffer = () => {
          return new Promise((resolve, reject) => {
            const stream = cloudinary.v2.uploader.upload_stream(
              { folder: 'gate2hostel/orders' },
              (error, result) => {
                if (result) resolve(result.secure_url);
                else reject(error);
              }
            );
            stream.end(req.file.buffer);
          });
        };
        attachmentImage = await uploadFromBuffer();
      } else {
        // Base64 mock fallback
        const base64Image = req.file.buffer.toString('base64');
        attachmentImage = `data:${req.file.mimetype};base64,${base64Image}`;
      }
    }

    // Create Order
    createdOrder = await Order.create({
      student: req.user.id,
      category,
      itemName: itemName.trim(),
      pickupLocation,
      dropHostel,
      rewardAmount: requiredReward,
      expectedTime,
      specialInstructions: specialInstructions ? specialInstructions.trim() : '',
      attachmentImage,
      status: 'pending'
    });

    // Create transaction log
    await Transaction.create({
      user: req.user.id,
      amount: -requiredReward,
      type: 'reward_payment',
      order: createdOrder._id,
      status: 'success',
      description: 'Order Reward Escrow'
    });

    // Emit live order feed update to all online users
    req.io.emit('order_created', {
      id: createdOrder._id,
      category,
      itemName: createdOrder.itemName,
      pickupLocation,
      dropHostel,
      rewardAmount: requiredReward,
      expectedTime
    });

    res.status(201).json({
      success: true,
      message: 'Order created and reward locked successfully',
      order: createdOrder
    });

  } catch (error) {
    if (createdOrder) {
      await Order.findByIdAndDelete(createdOrder._id).catch(() => {});
    }
    if (escrowDeducted) {
      // Rollback escrow if order creation or transaction logging failed
      await User.findByIdAndUpdate(req.user.id, { $inc: { walletBalance: requiredReward } });
    }
    next(error);
  }
};

// @desc    Get all orders (with filters, pagination & sorting)
// @route   GET /api/orders
// @access  Private
export const getOrders = async (req, res, next) => {
  const { category, dropHostel, status, search, minReward, page = 1, limit = 10, sortBy = 'newest' } = req.query;

  try {
    let query = {};

    // Public discovery feed is strictly for pending orders for normal users
    if (req.user && req.user.role === 'admin' && status && typeof status === 'string') {
      const normalizedStatus = normalizeOrderStatus(status);
      query.status = normalizedStatus === 'delivered' ? { $in: DELIVERED_STATUSES }
        : normalizedStatus === 'picked_up' ? { $in: PICKED_UP_STATUSES }
        : normalizedStatus;
    } else {
      query.status = 'pending'; // Normal users strictly discover pending requests
    }

    if (category && typeof category === 'string' && category !== 'all') {
      query.category = category;
    }

    if (dropHostel && typeof dropHostel === 'string' && dropHostel !== 'all') {
      // Support grouped hostel prefix filters (group_mh -> /^MH-/, group_lh -> /^LH-/)
      if (dropHostel === 'group_mh') {
        query.dropHostel = { $regex: '^MH-', $options: 'i' };
      } else if (dropHostel === 'group_lh') {
        query.dropHostel = { $regex: '^LH-', $options: 'i' };
      } else {
        query.dropHostel = { $regex: `^${dropHostel.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, $options: 'i' };
      }
    }

    if (minReward && !isNaN(Number(minReward))) {
      const minVal = Math.max(0, Number(minReward));
      query.rewardAmount = { $gte: minVal };
    }

    // Search query with 100 character length restriction & regex injection escaping
    if (search && typeof search === 'string') {
      if (search.trim().length > 100) {
        return next(new ApiError('Search query cannot exceed 100 characters', 400));
      }
      const sanitizedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (sanitizedSearch) {
        query.$or = [
          { itemName: { $regex: sanitizedSearch, $options: 'i' } },
          { pickupLocation: { $regex: sanitizedSearch, $options: 'i' } },
          { dropHostel: { $regex: sanitizedSearch, $options: 'i' } }
        ];
      }
    }

    // Whitelist backend sorting
    const SORT_MAP = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      reward_desc: { rewardAmount: -1, createdAt: -1 },
      reward_asc: { rewardAmount: 1, createdAt: -1 }
    };
    const sortKey = (sortBy && typeof sortBy === 'string' && SORT_MAP[sortBy]) ? sortBy : 'newest';
    const sortObject = SORT_MAP[sortKey];

    // Sanitize pagination inputs
    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const rawLimit = parseInt(limit, 10) || 10;
    const parsedLimit = Math.min(50, Math.max(1, isNaN(rawLimit) ? 10 : rawLimit));
    const skip = (parsedPage - 1) * parsedLimit;

    // Total count for pagination metadata
    const total = await Order.countDocuments(query);
    const totalPages = Math.ceil(total / parsedLimit) || 1;

    // Execute query with OTP projection exclusion, sorting, pagination, and lean()
    const orders = await Order.find(query)
      .select('-otp')
      .populate('student', 'name averageRating isVerifiedPartner')
      .sort(sortObject)
      .skip(skip)
      .limit(parsedLimit)
      .lean();

    res.status(200).json({
      success: true,
      count: orders.length,
      total,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        totalPages
      },
      orders: orders.map((order) => serializeOrder(order))
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single order details
// @route   GET /api/orders/:id
// @access  Private
export const getOrderById = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id)
      .select('+otp')
      .populate('student', 'name phone hostel block roomNumber averageRating totalDeliveries isVerifiedPartner')
      .populate('partner', 'name phone averageRating completionRate totalDeliveries isVerifiedPartner');

    if (!order) {
      return next(new ApiError('Order not found', 404));
    }

    // Security check: Only the involved student, partner, or admin can inspect accepted orders
    const isOwner = order.student._id.toString() === req.user.id;
    const isPartner = order.partner && order.partner._id.toString() === req.user.id;
    const isAdmin = req.user.role === 'admin';

    if (order.status !== 'pending' && !isOwner && !isPartner && !isAdmin) {
      return next(new ApiError('Not authorized to view this order details', 403));
    }

    res.status(200).json({
      success: true,
      order: serializeOrder(order, { owner: isOwner, participant: isPartner })
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Assign a pending order to one delivery partner
export const acceptOrder = async (req, res, next) => {
  try {
    const order = await Order.findOneAndUpdate(
      { _id: req.params.id, status: 'pending', student: { $ne: req.user.id }, partner: null },
      {
        $set: { partner: req.user.id, status: 'accepted', otpAttempts: 0, updatedAt: new Date() },
        $unset: { otp: '', otpSentAt: '' }
      },
      { new: true }
    );
    if (!order) {
      const current = await Order.findById(req.params.id).select('student');
      if (!current) throw new ApiError('Order not found', 404);
      if (current.student.toString() === req.user.id) {
        throw new ApiError('You cannot accept your own delivery request', 403);
      }
      throw new ApiError('Order is no longer available', 409);
    }

    notifyOrder(req.io, order);
    req.io.emit('order_feed_changed', { orderId: order.id });
    res.status(200).json({ success: true, message: 'Order accepted successfully', order });
  } catch (error) {
    next(error);
  }
};

// @desc    Mark pickup and activate the requester's delivery code
export const pickupOrder = async (req, res, next) => {
  try {
    const order = await requireParticipant(req.params.id, 'partner', req.user.id, '+otp');
    if (order.status !== 'accepted') throw new ApiError('Only accepted orders can be picked up', 409);

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, partner: req.user.id, status: 'accepted' },
      { $set: { status: 'picked_up', ...newOtp(order.otp), updatedAt: new Date() } },
      { new: true }
    );
    if (!updated) throw new ApiError('Order is no longer available for pickup', 409);

    notifyOrder(req.io, updated);
    res.status(200).json({
      success: true,
      message: 'Pickup confirmed. The requester has the delivery code.',
      order: serializeOrder(updated, { participant: true })
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Replace an expired delivery code for the requester
export const renewOrderOtp = async (req, res, next) => {
  try {
    const order = await requireParticipant(req.params.id, 'student', req.user.id, '+otp');
    const updated = await Order.findOneAndUpdate(
      {
        _id: order._id,
        student: req.user.id,
        status: { $in: PICKED_UP_STATUSES },
        otp: order.otp ?? null,
        $or: [{ otp: null }, { $expr: { $lte: [otpExpiry, '$$NOW'] } }]
      },
      { $set: { ...newOtp(order.otp), updatedAt: new Date() } },
      { new: true }
    ).select('+otp');
    if (!updated) throw new ApiError('The delivery code can only be renewed after pickup and expiry', 409);

    notifyOrder(req.io, updated, 'order_otp_renewed');
    res.status(200).json({
      success: true,
      message: 'A new delivery code is ready.',
      order: serializeOrder(updated, { owner: true })
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Confirm delivery with the active requester's code
export const completeOrder = async (req, res, next) => {
  const otp = typeof req.body?.otp === 'string' || typeof req.body?.otp === 'number'
    ? String(req.body.otp).trim()
    : '';
  if (!/^\d{6}$/.test(otp)) return next(new ApiError('Enter a six-digit delivery code', 400));

  try {
    const activeOrder = {
      _id: req.params.id,
      partner: req.user.id,
      status: { $in: PICKED_UP_STATUSES },
      $expr: validOtp
    };
    const deliveredOrder = await Order.findOneAndUpdate(
      { ...activeOrder, otp },
      {
        $set: { status: 'delivered', otpAttempts: 0, updatedAt: new Date() },
        $unset: { otp: '', otpSentAt: '' }
      },
      { new: true }
    );

    if (!deliveredOrder) {
      const failedAttempt = await Order.findOneAndUpdate(
        { ...activeOrder, otp: { $type: 'string', $ne: otp } },
        [{ $set: { otpAttempts: { $add: [{ $ifNull: ['$otpAttempts', 0] }, 1] } } }],
        { new: true }
      );
      if (failedAttempt) {
        const remaining = MAX_OTP_ATTEMPTS - failedAttempt.otpAttempts;
        throw new ApiError(remaining > 0
          ? 'Invalid delivery code. Attempts remaining: ' + remaining + '.'
          : 'Delivery code locked. The requester can renew it once it expires.', 400);
      }

      const order = await requireParticipant(req.params.id, 'partner', req.user.id, '+otp');
      if (!PICKED_UP_STATUSES.includes(order.status)) {
        throw new ApiError('Confirm pickup before verifying delivery', 409);
      }
      const expiresAt = new Date(order.otpSentAt || order.createdAt).getTime() + OTP_LIFETIME;
      if (!order.otp || expiresAt <= Date.now()) {
        throw new ApiError('Delivery code expired. Ask the requester to renew it.', 409);
      }
      if (order.otpAttempts >= MAX_OTP_ATTEMPTS) {
        throw new ApiError('Delivery code locked. The requester can renew it once it expires.', 400);
      }
      throw new ApiError('The delivery code changed. Check with the requester and try again.', 409);
    }

    // Only the request that claimed the delivery can reach the existing payout path.
    const partnerUser = await User.findByIdAndUpdate(
      req.user.id,
      { $inc: { walletBalance: deliveredOrder.rewardAmount, totalDeliveries: 1 } },
      { new: true }
    );
    await updateCompletionRate(partnerUser);

    await Transaction.create({
      user: req.user.id,
      amount: deliveredOrder.rewardAmount,
      type: 'reward_received',
      order: deliveredOrder._id,
      status: 'success',
      description: 'Delivery Reward Received'
    });

    notifyOrder(req.io, deliveredOrder);
    res.status(200).json({
      success: true,
      message: 'Order verified and delivered. Wallet payout completed.',
      order: deliveredOrder
    });
  } catch (error) {
    next(error);
  }
};

const updateCompletionRate = async (partner, emptyRate = 100) => {
  const [assigned, delivered] = await Promise.all([
    Order.countDocuments({ partner: partner._id }),
    Order.countDocuments({ partner: partner._id, status: { $in: DELIVERED_STATUSES } })
  ]);
  partner.completionRate = assigned > 0 ? Math.round((delivered / assigned) * 100) : emptyRate;
  if (emptyRate === 0 && partner.completionRate < 95) {
    partner.statusBadge = 'none';
  } else if (emptyRate === 100 && partner.totalDeliveries >= 10 && partner.averageRating >= 4.7 && partner.completionRate >= 95) {
    partner.statusBadge = 'trusted';
  }
  await partner.save();
};

// @desc    Cancel or release an order before pickup
export const cancelOrder = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).select('student partner status');
    if (!order) throw new ApiError('Order not found', 404);
    const isStudent = order.student.toString() === req.user.id;
    const isPartner = order.partner?.toString() === req.user.id;
    if (!isStudent && !isPartner) throw new ApiError('Not authorized to cancel this order', 403);

    const resetCode = { $unset: { otp: '', otpSentAt: '' } };
    if (isStudent) {
      const cancelled = await Order.findOneAndUpdate(
        { _id: order._id, student: req.user.id, status: { $in: ['pending', 'accepted'] } },
        { ...resetCode, $set: { status: 'cancelled', otpAttempts: 0, updatedAt: new Date() } },
        { new: true }
      );
      if (!cancelled) throw new ApiError('Orders can only be cancelled before pickup', 409);

      // Only the request that claimed cancellation can issue the refund.
      await User.findByIdAndUpdate(cancelled.student, { $inc: { walletBalance: cancelled.rewardAmount } });
      await Transaction.create({
        user: cancelled.student,
        amount: cancelled.rewardAmount,
        type: 'deposit_refund',
        order: cancelled._id,
        status: 'success',
        description: 'Order Reward Refund'
      });

      notifyOrder(req.io, cancelled);
      req.io.emit('order_cancelled', { orderId: cancelled.id });
      return res.status(200).json({ success: true, message: 'Order cancelled. Reward refunded to wallet.', order: cancelled });
    }

    const reopened = await Order.findOneAndUpdate(
      { _id: order._id, partner: req.user.id, status: 'accepted' },
      { ...resetCode, $set: { status: 'pending', partner: null, otpAttempts: 0, updatedAt: new Date() } },
      { new: true }
    );
    if (!reopened) throw new ApiError('A delivery run can only be released before pickup', 409);

    const partnerRoom = 'user:' + req.user.id;
    req.io.in(partnerRoom).socketsLeave(reopened.id);
    await updateCompletionRate(await User.findById(req.user.id), 0);
    notifyOrder(req.io, reopened);
    req.io.to(partnerRoom).emit('order_status_change', { orderId: reopened.id, status: 'pending' });
    req.io.emit('order_created', {
      id: reopened._id,
      category: reopened.category,
      itemName: reopened.itemName,
      pickupLocation: reopened.pickupLocation,
      dropHostel: reopened.dropHostel,
      rewardAmount: reopened.rewardAmount,
      expectedTime: reopened.expectedTime
    });

    res.status(200).json({ success: true, message: 'Delivery released. The request is open again.', order: reopened });
  } catch (error) {
    next(error);
  }
};

// @desc    Get active orders history for logged in user (both student & partner views)
// @route   GET /api/orders/user/history
// @access  Private
export const getUserOrderHistory = async (req, res, next) => {
  try {
    const rawOrders = await Order.find({
      $or: [
        { student: req.user.id },
        { partner: req.user.id }
      ]
    })
    .select('+otp')
    .populate('student', 'name email')
    .populate('partner', 'name email')
    .sort({ createdAt: -1 })
    .lean();

    const orders = rawOrders.map((order) => serializeOrder(order, {
      owner: order.student?._id.toString() === req.user.id,
      participant: true
    }));

    res.status(200).json({
      success: true,
      orders
    });
  } catch (error) {
    next(error);
  }
};
