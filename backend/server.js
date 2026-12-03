import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import ApiError from './utils/apiError.js';
import { authenticateAccess } from './middlewares/authMiddleware.js';
import { assignmentKey, canWriteOrderChat, isOrderParticipant, orderChatRoom } from './utils/orderAccess.js';
import { startOrderNotificationWorker } from './utils/orderNotifications.js';

import validateEnv from './utils/validateEnv.js';
import connectDB from './config/db.js';
import { mountFrontend } from './config/frontend.js';
import { requireWalletTransactions } from './utils/wallet.js';
import errorHandler from './middlewares/errorMiddleware.js';
import Order from './models/Order.js';

import authRoutes from './routes/authRoutes.js';
import profileRoutes from './routes/profileRoutes.js';
import orderRoutes from './routes/orderRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import reviewRoutes from './routes/reviewRoutes.js';
import complaintRoutes from './routes/complaintRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import transactionRoutes from './routes/transactionRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';

// Load Env variables and validate critical secrets fail-fast
dotenv.config();
process.env.FRONTEND_URL ||= process.env.RENDER_EXTERNAL_URL || '';
validateEnv();

const app = express();
const server = http.createServer(app);

// Trust only an explicitly configured number of reverse-proxy hops.
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
if (Number.isInteger(proxyHops) && proxyHops > 0) app.set('trust proxy', proxyHops);
const frontendOrigin = new URL(process.env.FRONTEND_URL || 'http://localhost:5173').origin;
const originAllowed = (origin) => !origin || origin === frontendOrigin;
const io = new Server(server, {
  cors: { origin: frontendOrigin, credentials: true },
  allowRequest: (req, callback) => callback(null, originAllowed(req.headers.origin)),
  maxHttpBufferSize: 16 * 1024
});

// Attach Socket.IO to requests
app.use((req, res, next) => {
  req.io = io;
  next();
});

// Security Middlewares
app.use(helmet());
app.use('/api', (req, res, next) => {
  if (!originAllowed(req.get('Origin'))) return next(new ApiError('Origin not allowed', 403));
  res.set('Cache-Control', 'no-store');
  next();
});
app.use(cors({ origin: frontendOrigin, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '50kb' }));
app.use(express.urlencoded({ extended: true, limit: '50kb' }));

// NoSQL Query Injection Sanitizer
const sanitizeNoSql = (obj) => {
  if (obj && typeof obj === 'object') {
    for (const key of Object.keys(obj)) {
      if (key.startsWith('$') || key.includes('.')) {
        delete obj[key];
      } else {
        sanitizeNoSql(obj[key]);
      }
    }
  }
  return obj;
};

app.use((req, res, next) => {
  if (req.body) sanitizeNoSql(req.body);
  if (req.params) sanitizeNoSql(req.params);
  if (req.query) sanitizeNoSql(req.query);
  next();
});

// Global Rate Limiter
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300, // Limit each IP to 300 general requests per windowMs
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again after 15 minutes'
  }
});
app.use('/api', limiter);

// Mount Routes
app.use('/api/auth', authRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/complaints', complaintRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/notifications', notificationRoutes);

// Health Check
app.get('/api/health', (req, res) => {
  const isReady = mongoose.connection.readyState === 1;
  res.status(isReady ? 200 : 503).json({
    success: isReady,
    message: isReady ? 'Gate2Hostel API is running successfully.' : 'MongoDB is unavailable.',
    timestamp: new Date()
  });
});

// HTTP and Socket.IO share the same session validation.
io.use(async (socket, next) => {
  try {
    const { user, claims, sessionExpiresAt } = await authenticateAccess(socket.handshake.auth?.token);
    socket.data.userId = user.id;
    socket.data.name = user.name;
    socket.data.sessionId = claims.sid;
    socket.data.expiresAt = Math.min(claims.exp * 1000, sessionExpiresAt);
    next();
  } catch {
    next(new Error('Invalid or expired session'));
  }
});

const onlineUsers = new Map();
io.on('connection', (socket) => {
  const { userId, sessionId, expiresAt, name } = socket.data;
  socket.join('session:' + sessionId);
  let counted = false;
  // Join the revocation room before the second check so a concurrent logout cannot miss this socket.
  const ready = authenticateAccess(socket.handshake.auth?.token).then(() => {
    if (!socket.connected) return false;
    socket.join('user:' + userId);
    onlineUsers.set(userId, (onlineUsers.get(userId) || 0) + 1);
    counted = true;
    io.emit('online_count', onlineUsers.size);
    socket.emit('realtime_ready');
    return true;
  }, () => {
    socket.disconnect(true);
    return false;
  });

  const expires = setTimeout(() => {
    // Close the transport so clients can reconnect with a refreshed access token.
    socket.conn.close();
  }, Math.min(2147483647, Math.max(0, expiresAt - Date.now())));

  let packetWindow = Date.now();
  let packets = 0;
  socket.use((_packet, next) => {
    if (Date.now() - packetWindow >= 1000) {
      packetWindow = Date.now();
      packets = 0;
    }
    if (++packets <= 30) next();
  });

  const allowedChat = async (id) => {
    if (!(await ready) || !socket.connected) return null;
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
    const order = await Order.findById(id).select('student partner status chatAssignment');
    return order && canWriteOrderChat(order) && isOrderParticipant(order, userId) ? order : null;
  };
  socket.on('join_room', async (id, acknowledge) => {
    try {
      const order = await allowedChat(id);
      if (!order) throw new Error('Order chat is unavailable');
      const room = orderChatRoom(order);
      await socket.join(room);
      const current = await allowedChat(id);
      if (!current || orderChatRoom(current) !== room) {
        await socket.leave(room);
        throw new Error('Order chat is unavailable');
      }
      if (typeof acknowledge === 'function') acknowledge({ success: true });
    } catch {
      if (typeof acknowledge === 'function') acknowledge({ success: false });
      else socket.emit('room_error', { message: 'Order chat is unavailable' });
    }
  });
  socket.on('leave_room', (id) => {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return;
    for (const room of socket.rooms) if (room.startsWith('order:' + id + ':')) socket.leave(room);
  });

  const typing = (event) => async (payload) => {
    try {
      const order = await allowedChat(payload?.roomId);
      if (!order) return;
      const room = orderChatRoom(order);
      if (socket.rooms.has(room)) socket.to(room).emit(event, {
        orderId: order.id, assignment: assignmentKey(order), userName: name
      });
    } catch { /* Discard unavailable or unauthorized typing updates. */ }
  };
  socket.on('typing_start', typing('user_typing'));
  socket.on('typing_stop', typing('user_stopped_typing'));

  socket.on('disconnect', () => {
    clearTimeout(expires);
    if (!counted) return;
    const remaining = (onlineUsers.get(userId) || 1) - 1;
    if (remaining) onlineUsers.set(userId, remaining);
    else onlineUsers.delete(userId);
    io.emit('online_count', onlineUsers.size);
  });
});

app.use('/api', (_req, _res, next) => next(new ApiError('API endpoint not found', 404)));
if (process.env.SERVE_FRONTEND === 'true') mountFrontend(app, frontendOrigin);

// Global Error Handler
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
await connectDB();
if (process.env.NODE_ENV === 'production') await requireWalletTransactions();
server.once('close', startOrderNotificationWorker(io));
server.listen({ port: Number(PORT), host: process.env.BIND_HOST }, () => {
  console.log(`Server running in ${process.env.NODE_ENV || 'development'} mode on port ${PORT}`);
});
