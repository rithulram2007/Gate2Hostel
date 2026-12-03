import { normalizeOrderStatus } from '../models/Order.js';

export const isOrderParticipant = (order, userId) =>
  order.student?.toString() === userId || order.partner?.toString() === userId;

export const canWriteOrderChat = (order) =>
  Boolean(order.partner) && ['accepted', 'picked_up'].includes(normalizeOrderStatus(order.status));

export const assignmentKey = (order) => order.chatAssignment || `legacy-${order.partner}`;
export const orderChatRoom = (order) => `order:${order.id}:${assignmentKey(order)}`;

// Discovery advertises a delivery zone. It never returns the requester’s room.
export const discoveryHostel = (value) => /^(?:MH|LH)-[A-Z]\b/i.exec(value || '')?.[0].toUpperCase() || 'Campus hostel';

export const orderPreview = (order) => ({
  _id: order._id, category: order.category, itemName: order.itemName, pickupLocation: order.pickupLocation,
  dropHostel: discoveryHostel(order.dropHostel), rewardAmount: order.rewardAmount, expectedTime: order.expectedTime,
  status: normalizeOrderStatus(order.status), createdAt: order.createdAt,
  student: order.student && {
    _id: order.student._id, name: order.student.name, averageRating: order.student.averageRating,
    isVerifiedPartner: order.student.isVerifiedPartner
  }
});
