import Notification from '../models/Notification.js';
import Order from '../models/Order.js';

const titles = {
  created: 'Order posted', accepted: 'Order accepted', picked_up: 'Order picked up',
  delivered: 'Order delivered', cancelled: 'Order cancelled', released: 'Order reopened'
};

const RETRY_DELAY = 5000;
let indexReady;

export function orderNotificationEvent(action, partner) {
  const now = new Date();
  return { action, partner, createdAt: now, nextAttemptAt: now };
}

async function saveNotification(io, order, event) {
  const recipients = [...new Set([order.student, event.partner].filter(Boolean).map(String))];
  const eventKey = `order-event:${event._id}`;
  const eventQuery = { _id: order._id, 'notificationOutbox._id': event._id };
  try {
    indexReady ??= Notification.createIndexes().catch((error) => {
      indexReady = undefined;
      throw error;
    });
    await indexReady;
    await Notification.bulkWrite(recipients.map((recipient) => ({
      updateOne: {
        filter: { recipient, eventKey },
        update: { $setOnInsert: {
          recipient, eventKey, order: order._id, type: 'order_status', title: titles[event.action],
          message: order.itemName, isRead: false, createdAt: event.createdAt
        } },
        upsert: true
      }
    })), { ordered: false });
    // An interrupted or concurrent attempt can safely repeat these insert-only upserts.
    const acknowledged = await Order.updateOne(eventQuery, { $pull: { notificationOutbox: { _id: event._id } } });
    if (acknowledged.modifiedCount) {
      io.to(recipients.map((id) => 'user:' + id)).emit('notifications_changed');
    }
  } catch (error) {
    await Order.updateOne(eventQuery, {
      $set: { 'notificationOutbox.$.nextAttemptAt': new Date(Date.now() + RETRY_DELAY) }
    });
    console.error('Order notification will be retried:', error.code || error.name);
  }
}

export async function flushOrderNotifications(io, orderId) {
  try {
    const now = new Date();
    const orders = await Order.find({
      ...(orderId && { _id: orderId }),
      'notificationOutbox.nextAttemptAt': { $lte: now }
    }).select('student itemName +notificationOutbox').limit(25).lean();

    for (const order of orders) {
      for (const event of order.notificationOutbox) {
        if (event.nextAttemptAt <= now) await saveNotification(io, order, event);
      }
    }
  } catch (error) {
    console.error('Could not process queued order notifications:', error.code || error.name);
  }
}

export function startOrderNotificationWorker(io) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await flushOrderNotifications(io); }
    finally { running = false; }
  };
  const timer = setInterval(run, RETRY_DELAY);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}
