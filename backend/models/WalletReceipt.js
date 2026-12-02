import mongoose from 'mongoose';

const WalletReceiptSchema = new mongoose.Schema({
  _id: String,
  fingerprint: { type: String, required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' }
});

export default mongoose.model('WalletReceipt', WalletReceiptSchema);
