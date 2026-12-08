import { normalizeOrderStatus } from '../models/Order.js';

export const isOrderParticipant = (order, userId) =>
  order.student?.toString() === userId || order.partner?.toString() === userId;

export const canWriteOrderChat = (order) =>
  Boolean(order.partner) && ['accepted', 'picked_up'].includes(normalizeOrderStatus(order.status));

export const assignmentKey = (order) => order.chatAssignment || `legacy-${order.partner}`;
export const orderChatRoom = (order) => `order:${order.id}:${assignmentKey(order)}`;

// Discovery advertises a delivery zone. It never returns the requester’s room.
export const discoveryHostel = (value) => /^(?:MH|LH)-[A-Z]\b/i.exec(value || '')?.[0].toUpperCase() || 'Campus hostel';

// Public food and grocery previews identify the pickup without listing its contents.
export function discoveryTitle({ category, itemName }) {
  if (category === 'restaurant') {
    const vendor = /^(zomato|swiggy|kfc)\b/i.exec(itemName)?.[0];
    if (!vendor) return 'Food Delivery';
    return (vendor.toLowerCase() === 'kfc' ? 'KFC' : vendor[0].toUpperCase() + vendor.slice(1).toLowerCase()) + ' Order';
  }
  if (category === 'shop') {
    const vendor = /^(blinkit|zepto)\b/i.exec(itemName)?.[0];
    return vendor ? vendor[0].toUpperCase() + vendor.slice(1).toLowerCase() + ' Order' : 'Essentials Pickup';
  }
  return itemName;
}

export const orderPreview = (order) => ({
  _id: order._id, category: order.category, itemName: discoveryTitle(order), pickupLocation: order.pickupLocation,
  dropHostel: discoveryHostel(order.dropHostel), rewardAmount: order.rewardAmount, expectedTime: order.expectedTime,
  status: normalizeOrderStatus(order.status), createdAt: order.createdAt,
  student: order.student && {
    _id: order.student._id, name: order.student.name, averageRating: order.student.averageRating,
    isVerifiedPartner: order.student.isVerifiedPartner
  }
});
