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
    const messages = await Message.find({
      order: order._id,
      assignment: readLegacy ? { $in: [assignment, null] } : assignment
    }).populate('sender', 'name profilePhoto').sort({ createdAt: 1 });
    res.json({ success: true, messages });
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
    const message = await Message.create({
      order: order._id, assignment: assignmentKey(order), sender: req.user.id, content
    });
    await message.populate('sender', 'name profilePhoto');
    req.io.to(orderChatRoom(order)).emit('new_message', message);
    res.status(201).json({ success: true, message });
  } catch (error) {
    next(error);
  }
};
