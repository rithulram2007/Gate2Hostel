import express from 'express';
import Notification from '../models/Notification.js';
import { protect } from '../middlewares/authMiddleware.js';

const router = express.Router();
router.use(protect);
router.get('/', async (req, res, next) => {
  try {
    const recipient = req.user.id;
    const [notifications, unreadCount] = await Promise.all([
      Notification.find({ recipient }).select('-recipient -eventKey').sort({ createdAt: -1, _id: -1 }).limit(20).lean(),
      Notification.countDocuments({ recipient, isRead: false })
    ]);
    res.json({ notifications, unreadCount });
  } catch (error) { next(error); }
});

router.put('/read', async (req, res, next) => {
  try {
    await Notification.updateMany({ recipient: req.user.id, isRead: false }, { $set: { isRead: true } });
    req.io.to('user:' + req.user.id).emit('notifications_changed');
    res.json({ success: true });
  } catch (error) { next(error); }
});

export default router;
