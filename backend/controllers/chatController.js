import Message from '../models/Message.js';
import Order from '../models/Order.js';
import ApiError from '../utils/apiError.js';
import { assignmentKey, canWriteOrderChat, isOrderParticipant, orderChatRoom } from '../utils/orderAccess.js';

const chatOrder = async (req) => {
  const order = await Order.findById(req.params.orderId).select('student partner status chatAssignment');
  if (!order) throw new ApiError('Order not found', 404);
  if (!order.partner || !isOrderParticipant(order, req.user.id)) throw new ApiError('Chat is restricted to order participants', 403);
  return order;
};

export const getChatMessages = async (req, res, next) => {
  try {
    const order = await chatOrder(req);
    const assignment = assignmentKey(order);
    const readLegacy = !order.chatAssignment && order.student.toString() === req.user.id;
    const scope = {
      order: order._id,
      assignment: readLegacy ? { $in: [assignment, null] } : assignment
    };
    const { before, after } = req.query;
    const cursor = before ?? after;
    if ((before && after) || (cursor !== undefined && (typeof cursor !== 'string' || !/^[a-f0-9]{24}$/i.test(cursor)))) {
      throw new ApiError('Invalid chat cursor', 400);
    }
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    let condition = scope;
    if (cursor) {
      const anchor = await Message.findOne({ ...scope, _id: cursor }).select('createdAt').lean();
      if (!anchor) throw new ApiError('Chat cursor is no longer available', 409);
      const comparison = after ? '$gt' : '$lt';
      condition = { ...scope, $or: [
        { createdAt: { [comparison]: anchor.createdAt } },
        { createdAt: anchor.createdAt, _id: { [comparison]: anchor._id } }
      ] };
    }
    const direction = after ? 1 : -1;
    const messages = await Message.find(condition).populate('sender', 'name profilePhoto')
      .sort({ createdAt: direction, _id: direction }).limit(limit + 1).lean();
    const hasMore = messages.length > limit;
    if (hasMore) messages.pop();
    if (!after) messages.reverse();
    res.json({ success: true, assignment, messages, hasMore });
  } catch (error) {
    next(error);
  }
};

export const sendChatMessage = async (req, res, next) => {
  try {
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!content || content.length > 1000) throw new ApiError('Enter a message of 1 to 1000 characters', 400);
    const order = await chatOrder(req);
    if (!canWriteOrderChat(order)) throw new ApiError('Chat is closed for this order', 409);
    const assignment = assignmentKey(order);
    const { clientMessageId, assignment: expectedAssignment } = req.body;
    if (expectedAssignment !== undefined && expectedAssignment !== assignment) throw new ApiError('The delivery assignment changed', 409);
    if (clientMessageId !== undefined && (typeof clientMessageId !== 'string' || !/^[a-zA-Z0-9-]{16,64}$/.test(clientMessageId))) {
      throw new ApiError('Invalid message identifier', 400);
    }
    const scope = { order: order._id, assignment, sender: req.user.id };
    let message;
    let created = true;
    if (clientMessageId) {
      const key = { ...scope, clientMessageId };
      await Message.init();
      try {
        const result = await Message.findOneAndUpdate(key, { $setOnInsert: { ...key, content } },
          { upsert: true, new: true, includeResultMetadata: true });
        message = result.value;
        created = !result.lastErrorObject.updatedExisting;
      } catch (error) {
        if (error.code !== 11000) throw error;
        message = await Message.findOne(key);
        if (!message) throw error;
        created = false;
      }
      if (message.content !== content) throw new ApiError('Message identifier is already in use', 409);
    } else {
      message = await Message.create({ ...scope, content });
    }
    await message.populate('sender', 'name profilePhoto');
    if (created) req.io.to(orderChatRoom(order)).emit('new_message', message);
    res.status(created ? 201 : 200).json({ success: true, message });
  } catch (error) {
    next(error);
  }
};
