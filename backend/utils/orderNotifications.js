import Notification from '../models/Notification.js';

const titles = {
  created: 'Order posted', accepted: 'Order accepted', picked_up: 'Order picked up',
  delivered: 'Order delivered', cancelled: 'Order cancelled', released: 'Order reopened'
};

export async function publishOrderNotification(io, order, action, assignment = order.chatAssignment) {
  const recipients = [...new Set([order.student, order.partner].filter(Boolean).map(String))];
  const eventKey = [order.id, action, assignment || ''].join(':');
  try {
    await Notification.init();
    await Notification.bulkWrite(recipients.map((recipient) => ({
      updateOne: {
        filter: { recipient, eventKey },
        update: { $setOnInsert: {
          recipient, eventKey, order: order._id, type: 'order_status', title: titles[action],
          message: order.itemName, isRead: false, createdAt: new Date()
        } },
        upsert: true
      }
    })));
    io.to(recipients.map((id) => 'user:' + id)).emit('notifications_changed');
  } catch (error) {
    // The order operation has already committed. Notification failure cannot undo settlement.
    console.error('Order notification could not be saved:', error.code || error.name);
  }
}
