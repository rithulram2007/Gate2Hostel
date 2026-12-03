import mongoose from 'mongoose';

export const PICKED_UP_STATUSES = ['picked_up', 'delivered_to_hostel'];
export const DELIVERED_STATUSES = ['delivered', 'completed'];

export const normalizeOrderStatus = (status) => {
  if (status === 'delivered_to_hostel') return 'picked_up';
  if (status === 'completed') return 'delivered';
  return status;
};

const OrderNotificationEventSchema = new mongoose.Schema({
  action: { type: String, required: true },
  partner: mongoose.Schema.Types.ObjectId,
  createdAt: { type: Date, required: true },
  nextAttemptAt: { type: Date, required: true }
});

const OrderSchema = new mongoose.Schema({
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  partner: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  category: {
    type: String,
    enum: ['restaurant', 'shop', 'parcel', 'medicine', 'others'],
    required: [true, 'Please specify an order category']
  },
  itemName: {
    type: String,
    required: [true, 'Please specify the item name(s)'],
    maxLength: [100, 'Item name cannot exceed 100 characters']
  },
  pickupLocation: {
    type: String,
    required: [true, 'Please specify the pickup location']
  },
  dropHostel: {
    type: String,
    required: [true, 'Please specify the drop-off hostel']
  },
  rewardAmount: {
    type: Number,
    required: [true, 'Please specify the reward amount'],
    min: [10, 'Reward amount must be at least ₹10']
  },
  expectedTime: {
    type: Date,
    required: [true, 'Please specify the expected delivery time']
  },
  specialInstructions: {
    type: String,
    maxLength: [500, 'Special instructions cannot exceed 500 characters'],
    default: ''
  },
  attachmentImage: {
    type: String,
    default: ''
  },
  attachmentMedia: { type: String, select: false },
  chatAssignment: String,
  notificationOutbox: { type: [OrderNotificationEventSchema], default: undefined, select: false },
  status: {
    type: String,
    enum: ['pending', 'accepted', 'picked_up', 'delivered', 'cancelled', 'delivered_to_hostel', 'completed'],
    default: 'pending'
  },
  otp: {
    type: String,
    select: false
  },
  otpAttempts: {
    type: Number,
    default: 0
  },
  otpSentAt: Date,
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
});

OrderSchema.set('toJSON', {
  transform(_order, json) {
    json.status = normalizeOrderStatus(json.status);
    delete json.otp;
    delete json.attachmentMedia;
    delete json.chatAssignment;
    delete json.notificationOutbox;
  }
});

// Update timestamp hook on updates
OrderSchema.pre('save', function (next) {
  this.updatedAt = Date.now();
  next();
});

// Strategic database indexes for queries
OrderSchema.index({ status: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ status: 1, category: 1, createdAt: -1, _id: -1 });
OrderSchema.index({ status: 1, rewardAmount: -1, createdAt: -1, _id: -1 });
OrderSchema.index({ student: 1, createdAt: -1 });
OrderSchema.index({ partner: 1, createdAt: -1 });
OrderSchema.index({ 'notificationOutbox.nextAttemptAt': 1 }, { sparse: true });

const Order = mongoose.model('Order', OrderSchema);
export default Order;
