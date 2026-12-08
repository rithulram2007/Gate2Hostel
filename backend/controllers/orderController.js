import crypto from 'crypto';
import Order, { DELIVERED_STATUSES, PICKED_UP_STATUSES, normalizeOrderStatus } from '../models/Order.js';
import User from '../models/User.js';
import Transaction from '../models/Transaction.js';
import ApiError from '../utils/apiError.js';
import { legacyAmount, parseAmount } from '../utils/money.js';
import { assignmentKey, discoveryHostel, discoveryTitle, orderChatRoom, orderPreview } from '../utils/orderAccess.js';
import { flushOrderNotifications, orderNotificationEvent } from '../utils/orderNotifications.js';
import { applyWalletChange, findReceipt, loadWallet, recordWalletEntry, requireWalletTransactions, saveReceipt, walletRequest, walletTransaction } from '../utils/wallet.js';
import { downloadPrivateImage, uploadImage } from '../config/cloudinary.js';
import { otpRetryAfter, queueOtpVerification, recordOtpFailure } from '../middlewares/rateLimiters.js';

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
  delete result.attachmentMedia;
  delete result.chatAssignment;
  delete result.notificationOutbox;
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
  const rooms = [`user:${order.student}`];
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

// @desc    Create an order and reserve its reward
export const createOrder = async (req, res, next) => {
  try {
    const { category, itemName, pickupLocation, dropHostel, rewardAmount, expectedTime, specialInstructions = '' } = req.body;
    if (typeof itemName !== 'string' || !itemName.trim() || itemName.trim().length > 100) {
      throw new ApiError('Item name must contain 1 to 100 characters', 400);
    }
    if (typeof specialInstructions !== 'string' || specialInstructions.trim().length > 500) {
      throw new ApiError('Special instructions cannot exceed 500 characters', 400);
    }
    const zone = discoveryHostel(dropHostel);
    if (typeof dropHostel !== 'string' || zone === 'Campus hostel' ||
        typeof pickupLocation !== 'string' || !pickupLocation.trim() || pickupLocation.length > 150) {
      throw new ApiError('Choose a campus hostel zone and a valid pickup location', 400);
    }

    const reward = parseAmount(rewardAmount, { minimum: 10, label: 'Reward' });
    const orderFields = {
      student: req.user.id, category, itemName: itemName.trim(), pickupLocation, dropHostel,
      rewardAmount: reward, expectedTime, specialInstructions: specialInstructions.trim()
    };
    const attachment = req.file && [req.file.mimetype, crypto.createHash('sha256').update(req.file.buffer).digest('hex')];
    const request = walletRequest(req, 'reserve_order_reward', [orderFields, attachment ?? null]);

    await requireWalletTransactions();
    const receipt = await findReceipt(request);
    const result = receipt ? { orderId: receipt.order, replayed: true } : await createReservedOrder(req, orderFields, request);
    const order = result.order ?? await Order.findById(result.orderId);
    if (!order) throw new ApiError('The recorded order is unavailable', 409);

    if (!result.replayed) {
      notifyOrder(req.io, order);
      req.io.emit('order_created', {
        id: order.id, category: order.category, itemName: discoveryTitle(order), pickupLocation: order.pickupLocation,
        dropHostel: discoveryHostel(order.dropHostel), rewardAmount: order.rewardAmount, expectedTime: order.expectedTime
      });
    }
    await flushOrderNotifications(req.io, order._id);
    res.status(201).json({
      success: true,
      message: 'Request posted. The reward is reserved in your simulated wallet.',
      order,
      walletBalance: (await loadWallet(req.user.id)).walletBalance,
      replayed: result.replayed
    });
  } catch (error) {
    next(error);
  }
};

const createReservedOrder = async (req, orderFields, request) => {
  // Keep the external upload outside MongoDB's retried callback.
  if (req.file) await new Order(orderFields).validate();
  const attachment = req.file ? await uploadImage(req.file, 'gate2hostel/orders', true) : {};
  return walletTransaction(async (session) => {
    const receipt = await findReceipt(request, session);
    if (receipt) return { orderId: receipt.order, replayed: true };

    const wallet = await loadWallet(req.user.id, session);
    applyWalletChange(wallet, -orderFields.rewardAmount);
    await wallet.save({ session });
    const order = await new Order({
      ...orderFields, attachmentImage: attachment.url, attachmentMedia: attachment.media,
      notificationOutbox: [orderNotificationEvent('created')]
    }).save({ session });
    await recordWalletEntry({
      user: wallet._id, amount: -order.rewardAmount, type: 'reward_payment', order: order._id,
      description: 'Order Reward Escrow'
    }, session);
    await saveReceipt(request, session, order._id);
    return { order, replayed: false };
  });
};

const settlementEntries = ['reward_received', 'deposit_refund'];

const reservedReward = async (order, session) => {
  const reward = legacyAmount(order.rewardAmount);
  const reservations = await Transaction.find({
    order: order._id, user: order.student, type: 'reward_payment', status: 'success'
  }).limit(2).session(session);

  const settled = await Transaction.exists({
    order: order._id, type: { $in: settlementEntries }, status: 'success'
  }).session(session);

  if (!Number.isFinite(reward) || reward < 10 || reservations.length !== 1 ||
      legacyAmount(reservations[0].amount) !== -reward || settled) {
    throw new ApiError('This order?s wallet records require reconciliation before settlement', 409);
  }
  return reward;
};

const priorSettlement = async (orderId, userId, type, terminalStatuses, session) => {
  const participant = type === 'reward_received' ? 'partner' : 'student';
  const order = await Order.findOne({ _id: orderId, [participant]: userId, status: { $in: terminalStatuses } }).session(session);
  if (!order) return null;
  const entry = await Transaction.exists({ order: order._id, user: userId, type, status: 'success' }).session(session);
  return entry ? { order, replayed: true } : null;
};

// @desc    Get all orders (with filters, pagination & sorting)
// @route   GET /api/orders
// @access  Private
export const getOrders = async (req, res, next) => {
  const { category, dropHostel, status, search, minReward, page = 1, limit = 10, sortBy = 'newest' } = req.query;

  try {
    let query = {};

    const requested = req.user.role === 'admin' && typeof status === 'string' ? normalizeOrderStatus(status) : 'pending';
    query.status = requested === 'delivered' ? { $in: DELIVERED_STATUSES }
      : requested === 'picked_up' ? { $in: PICKED_UP_STATUSES } : requested;
    if (typeof category === 'string' && category !== 'all') query.category = category;

    if (dropHostel === 'group_mh' || dropHostel === 'group_lh') {
      query.dropHostel = { $regex: dropHostel === 'group_mh' ? '^MH-' : '^LH-', $options: 'i' };
    } else if (typeof dropHostel === 'string' && dropHostel !== 'all') {
      if (!/^(?:MH|LH)-[A-Z]$/i.test(dropHostel)) throw new ApiError('Invalid hostel filter', 400);
      query.dropHostel = { $regex: '^' + dropHostel + '\\b', $options: 'i' };
    }
    if (typeof minReward === 'string' && minReward.trim() && Number.isFinite(Number(minReward))) {
      query.rewardAmount = { $gte: Math.max(0, Number(minReward)) };
    }
    if (search !== undefined && typeof search !== 'string') throw new ApiError('Invalid search query', 400);
    const term = search?.trim() || '';
    if (term.length > 100) throw new ApiError('Search query cannot exceed 100 characters', 400);

    const sorts = {
      newest: { createdAt: -1, _id: -1 }, oldest: { createdAt: 1, _id: 1 },
      reward_desc: { rewardAmount: -1, createdAt: -1, _id: -1 },
      reward_asc: { rewardAmount: 1, createdAt: 1, _id: 1 }
    };
    const sort = typeof sortBy === 'string' && Object.hasOwn(sorts, sortBy) ? sorts[sortBy] : sorts.newest;
    const requestedPage = Math.max(1, parseInt(page, 10) || 1);
    const size = Math.min(50, Math.max(1, parseInt(limit, 10) || 10));
    const fields = 'category itemName pickupLocation dropHostel rewardAmount expectedTime status createdAt student';
    const memberFields = 'name averageRating isVerifiedPartner';
    const projection = Object.fromEntries(fields.split(' ').map((field) => [field, 1]));
    let total, orders;
    const lastPage = (count) => Math.max(1, Math.ceil(count / size));
    if (term) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const contains = { $regex: escaped, $options: 'i' };
      const zones = ['MH','LH'].flatMap((prefix) => Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (letter) => prefix + '-' + letter));
      const foundZones = zones.filter((zone) => zone.toLowerCase().includes(term.toLowerCase()));
      const conditions = [{ itemName: contains }, { pickupLocation: contains }, { 'student.name': contains }];
      if (foundZones.length) conditions.push({ dropHostel: { $regex: '^(?:' + foundZones.join('|') + ')\\b', $options: 'i' } });
      const pipeline = [
        { $match: query }, { $project: projection },
        { $lookup: { from: 'users', localField: 'student', foreignField: '_id',
          pipeline: [{ $project: { name: 1, averageRating: 1, isVerifiedPartner: 1 } }], as: 'student' } },
        { $unwind: { path: '$student', preserveNullAndEmptyArrays: true } }, { $match: { $or: conditions } }
      ];
      const searchPage = async (target) => (await Order.aggregate([...pipeline, { $facet: {
        totals: [{ $count: 'count' }],
        rows: [{ $sort: sort }, { $skip: (target - 1) * size }, { $limit: size }]
      } }]).option({ maxTimeMS: 5000 }))[0];
      // Clamp very large offsets before handing them to MongoDB.
      const bounded = Math.min(requestedPage, 1000000);
      let result = await searchPage(bounded);
      total = result.totals[0]?.count ?? 0;
      if (total && bounded > lastPage(total)) result = await searchPage(lastPage(total));
      total = result.totals[0]?.count ?? 0;
      orders = result.rows;
    } else {
      total = await Order.countDocuments(query);
      orders = await Order.find(query).select(fields).populate('student', memberFields)
        .sort(sort).skip((Math.min(requestedPage, lastPage(total)) - 1) * size).limit(size).lean();
    }
    const totalPages = lastPage(total);
    const currentPage = Math.min(requestedPage, totalPages);
    res.json({ success: true, count: orders.length, total,
      pagination: { page: currentPage, limit: size, total, totalPages }, orders: orders.map(orderPreview) });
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
      .select('+otp +attachmentMedia')
      .populate('student', 'name phone hostel block roomNumber averageRating totalDeliveries isVerifiedPartner')
      .populate('partner', 'name phone averageRating completionRate totalDeliveries isVerifiedPartner');

    if (!order) {
      return next(new ApiError('Order not found', 404));
    }

    // Security check: Only the involved student, partner, or admin can inspect accepted orders
    const isOwner = order.student._id.toString() === req.user.id;
    const isPartner = order.partner && order.partner._id.toString() === req.user.id;
    if (!isOwner && !isPartner) {
      if (order.status !== 'pending') return next(new ApiError('Not authorized to view this order', 403));
      return res.json({ success: true, order: orderPreview(order) });
    }

    res.status(200).json({
      success: true,
      order: {
        ...serializeOrder(order, { owner: isOwner, participant: isPartner }),
        ...(order.partner && { chatVersion: assignmentKey(order) }),
        ...(order.attachmentMedia && { hasPrivateAttachment: true })
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getOrderAttachment = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).select('student partner +attachmentMedia');
    if (!order?.attachmentMedia) throw new ApiError('Image not found', 404);
    if (order.student?.toString() !== req.user.id && order.partner?.toString() !== req.user.id) {
      throw new ApiError('Image is restricted to order participants', 403);
    }
    const image = await downloadPrivateImage(order.attachmentMedia);
    const stillAuthorized = await Order.exists({
      _id: order._id, attachmentMedia: order.attachmentMedia,
      $or: [{ student: req.user.id }, { partner: req.user.id }]
    });
    if (!stillAuthorized) throw new ApiError('Image is restricted to order participants', 403);
    res.type(image.type).send(image.body);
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
        $set: { partner: req.user.id, status: 'accepted', chatAssignment: crypto.randomUUID(), otpAttempts: 0, updatedAt: new Date() },
        $push: { notificationOutbox: orderNotificationEvent('accepted', req.user.id) },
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
    await flushOrderNotifications(req.io, order._id);
    res.status(200).json({ success: true, message: 'Delivery accepted. Use the order chat to coordinate pickup.', order });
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
      { _id: order._id, partner: req.user.id, status: 'accepted', chatAssignment: order.chatAssignment ?? null },
      {
        $set: { status: 'picked_up', ...newOtp(order.otp), updatedAt: new Date() },
        $push: { notificationOutbox: orderNotificationEvent('picked_up', req.user.id) }
      },
      { new: true }
    );
    if (!updated) throw new ApiError('Order is no longer available for pickup', 409);

    notifyOrder(req.io, updated);
    await flushOrderNotifications(req.io, updated._id);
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
export const completeOrder = (req, res, next) => {
  const otp = typeof req.body?.otp === 'string' || typeof req.body?.otp === 'number'
    ? String(req.body.otp).trim()
    : '';
  if (!/^\d{6}$/.test(otp)) return next(new ApiError('Enter a six-digit delivery code', 400));
  return queueOtpVerification(req.user.id, () => verifyDelivery(req, res, next, otp));
};

const lockedOtpMessage = 'Delivery code locked. The requester can renew it once it expires.';

async function verifyDelivery(req, res, next, otp) {
  try {
    const activeOrder = {
      _id: req.params.id,
      partner: req.user.id,
      status: { $in: PICKED_UP_STATUSES },
      $expr: validOtp
    };
    const retryAfter = await otpRetryAfter(req.user.id);
    const result = await walletTransaction(async (session) => {
      const prior = await priorSettlement(req.params.id, req.user.id, 'reward_received', DELIVERED_STATUSES, session);
      if (prior) return prior;
      if (retryAfter) return null;
      const order = await Order.findOneAndUpdate(
        { ...activeOrder, otp },
        {
          $set: { status: 'delivered', otpAttempts: 0, updatedAt: new Date() },
          $push: { notificationOutbox: orderNotificationEvent('delivered', req.user.id) },
          $unset: { otp: '', otpSentAt: '' }
        },
        { new: true, session }
      );
      if (!order) return null;
      const amount = await reservedReward(order, session);
      const partner = await loadWallet(req.user.id, session);
      applyWalletChange(partner, amount);
      partner.totalDeliveries += 1;
      await updateCompletionRate(partner, 100, session);

      await recordWalletEntry({
        user: partner._id, amount, type: 'reward_received', order: order._id,
        description: 'Delivery Reward Received'
      }, session);
      return { order, replayed: false };
    });

    if (!result) {
      const failedAttempt = !retryAfter && await Order.findOneAndUpdate(
        { ...activeOrder, otp: { $type: 'string', $ne: otp } },
        [{ $set: { otpAttempts: { $add: [{ $ifNull: ['$otpAttempts', 0] }, 1] } } }],
        { new: true }
      );
      if (failedAttempt) {
        await recordOtpFailure(req.user.id);
        const remaining = MAX_OTP_ATTEMPTS - failedAttempt.otpAttempts;
        if (!remaining) notifyOrder(req.io, failedAttempt, 'order_otp_locked');
        throw new ApiError(remaining > 0
          ? 'Invalid delivery code. Attempts remaining: ' + remaining + '.'
          : lockedOtpMessage, 400);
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
        throw new ApiError(lockedOtpMessage, 400);
      }
      if (retryAfter) {
        res.set('Retry-After', String(retryAfter));
        const minutes = Math.ceil(retryAfter / 60);
        throw new ApiError(`Too many incorrect delivery codes on this account. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`, 429);
      }
      throw new ApiError('The delivery code changed. Check with the requester and try again.', 409);
    }

    if (!result.replayed) notifyOrder(req.io, result.order);
    await flushOrderNotifications(req.io, result.order._id);
    const wallet = await loadWallet(req.user.id);
    res.status(200).json({
      success: true,
      message: 'Delivery confirmed. The reward was added to your simulated wallet.',
      order: result.order,
      walletBalance: wallet.walletBalance,
      totalDeliveries: wallet.totalDeliveries,
      replayed: result.replayed
    });
  } catch (error) {
    next(error);
  }
}

const updateCompletionRate = async (partner, emptyRate = 100, session = null) => {
  const assigned = await Order.countDocuments({ partner: partner._id }).session(session);
  const delivered = await Order.countDocuments({ partner: partner._id, status: { $in: DELIVERED_STATUSES } }).session(session);
  partner.completionRate = assigned > 0 ? Math.round((delivered / assigned) * 100) : emptyRate;
  if (emptyRate === 0 && partner.completionRate < 95) {
    partner.statusBadge = 'none';
  } else if (emptyRate === 100 && partner.totalDeliveries >= 10 && partner.averageRating >= 4.7 && partner.completionRate >= 95) {
    partner.statusBadge = 'trusted';
  }
  await partner.save({ session });
};

// @desc    Cancel or release an order before pickup
export const cancelOrder = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id).select('student partner status chatAssignment');
    if (!order) throw new ApiError('Order not found', 404);
    const isStudent = order.student.toString() === req.user.id;
    const isPartner = order.partner?.toString() === req.user.id;
    if (!isStudent && !isPartner) throw new ApiError('Not authorized to cancel this order', 403);

    const resetCode = { $unset: { otp: '', otpSentAt: '' } };
    if (isStudent) {
      const result = await walletTransaction(async (session) => {
        const prior = await priorSettlement(order._id, req.user.id, 'deposit_refund', ['cancelled'], session);
        if (prior) return prior;
        const cancelled = await Order.findOneAndUpdate(
          { _id: order._id, student: req.user.id, status: { $in: ['pending', 'accepted'] } },
          { ...resetCode, $set: { status: 'cancelled', otpAttempts: 0, updatedAt: new Date() } },
          { new: true, session }
        );
        if (!cancelled) throw new ApiError('Orders can only be cancelled before pickup', 409);
        await cancelled.updateOne({
          $push: { notificationOutbox: orderNotificationEvent('cancelled', cancelled.partner) }
        }, { session });

        const amount = await reservedReward(cancelled, session);
        const wallet = await loadWallet(req.user.id, session);
        applyWalletChange(wallet, amount);
        await wallet.save({ session });
        await recordWalletEntry({
          user: wallet._id, amount, type: 'deposit_refund', order: cancelled._id,
          description: 'Order Reward Refund'
        }, session);
        return { order: cancelled, replayed: false };
      });

      if (!result.replayed) {
        if (result.order.partner) req.io.in(orderChatRoom(result.order)).socketsLeave(orderChatRoom(result.order));
        notifyOrder(req.io, result.order);
        req.io.emit('order_cancelled', { orderId: result.order.id });
      }
      await flushOrderNotifications(req.io, result.order._id);
      return res.status(200).json({
        success: true,
        message: 'Request cancelled. The reward was returned to your simulated wallet.',
        order: result.order,
        walletBalance: (await loadWallet(req.user.id)).walletBalance,
        replayed: result.replayed
      });
    }

    const reopened = await Order.findOneAndUpdate(
      { _id: order._id, partner: req.user.id, status: 'accepted', chatAssignment: order.chatAssignment ?? null },
      {
        $unset: { ...resetCode.$unset, chatAssignment: '' },
        $set: { status: 'pending', partner: null, otpAttempts: 0, updatedAt: new Date() },
        $push: { notificationOutbox: orderNotificationEvent('released') }
      },
      { new: true }
    );
    if (!reopened) throw new ApiError('A delivery run can only be released before pickup', 409);

    const partnerRoom = 'user:' + req.user.id;
    req.io.in(orderChatRoom(order)).socketsLeave(orderChatRoom(order));
    await updateCompletionRate(await User.findById(req.user.id), 0);
    notifyOrder(req.io, reopened);
    req.io.to(partnerRoom).emit('order_status_change', { orderId: reopened.id, status: 'pending' });
    await flushOrderNotifications(req.io, reopened._id);
    req.io.emit('order_created', {
      id: reopened._id,
      category: reopened.category,
      itemName: reopened.itemName,
      pickupLocation: reopened.pickupLocation,
      dropHostel: discoveryHostel(reopened.dropHostel),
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
    .populate('student', 'name')
    .populate('partner', 'name')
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
