import React, { useState } from 'react';
import { FiX, FiPlus, FiAlertCircle } from 'react-icons/fi';
import { MdOutlineFastfood } from 'react-icons/md';
import Modal from '../common/Modal';

const requestExamples = {
  restaurant: 'Swiggy Order',
  shop: 'Blinkit Order',
  parcel: 'DTDC Courier',
  medicine: 'Medicine Pickup',
  others: 'Stationery Pickup'
};

export const CreateOrderModal = ({ isOpen, onClose, onCreateSuccess, walletBalance }) => {
  const [formData, setFormData] = useState({
    category: 'restaurant',
    itemName: '',
    pickupLocation: '1A Gate',
    dropHostel: 'MH-A',
    rewardAmount: 20,
    expectedTime: '',
    specialInstructions: ''
  });
  const [image, setImage] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleFileChange = (e) => {
    setImage(e.target.files[0]);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Check reward validation
    if (Number(formData.rewardAmount) < 10) {
      setError('Reward amount must be at least ₹10');
      return;
    }

    // Check wallet balance
    if (Number(formData.rewardAmount) > walletBalance) {
      setError(`This reward needs ₹${formData.rewardAmount}. You have ₹${walletBalance} in your simulated wallet. Lower the reward or add simulated funds.`);
      return;
    }

    // Date check
    if (new Date(formData.expectedTime) <= new Date()) {
      setError('Expected delivery time must be in the future');
      return;
    }

    setSubmitting(true);

    // Build FormData for multipart file upload
    const data = new FormData();
    data.append('category', formData.category);
    data.append('itemName', formData.itemName);
    data.append('pickupLocation', formData.pickupLocation);
    data.append('dropHostel', formData.dropHostel);
    data.append('rewardAmount', formData.rewardAmount);
    data.append('expectedTime', formData.expectedTime);
    data.append('specialInstructions', formData.specialInstructions);
    if (image) {
      data.append('image', image);
    }

    try {
      await onCreateSuccess(data);
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not post your request. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal labelledBy="create-order-title" onClose={onClose}>
      <div className="p-4 sm:p-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="create-order-title" className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MdOutlineFastfood className="text-indigo-600 dark:text-indigo-400" /> Request a delivery
          </h2>
          <button type="button" aria-label="Close delivery request" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <FiX className="text-xl" />
          </button>
        </div>

        {error && (
          <div role="alert" className="flex items-center gap-2 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 p-3 rounded-lg border border-red-200/50 dark:border-red-900/30 text-xs my-4">
            <FiAlertCircle className="flex-shrink-0 text-base" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 mt-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="create-category" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Category
              </label>
              <select
                id="create-category" name="category"
                value={formData.category}
                onChange={handleChange}
                className="auth-field"
              >
                <option value="restaurant">Restaurant Food</option>
                <option value="shop">Daily Essentials / Grocery</option>
                <option value="parcel">Courier / Parcel</option>
                <option value="medicine">Medicine</option>
                <option value="others">Others</option>
              </select>
            </div>

            <div>
              <label htmlFor="create-itemName" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Request title
              </label>
              <input
                type="text"
                id="create-itemName" name="itemName"
                required
                value={formData.itemName}
                onChange={handleChange}
                placeholder={requestExamples[formData.category]}
                className="auth-field"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="create-pickupLocation" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Pickup From
              </label>
              <input
                type="text"
                id="create-pickupLocation" name="pickupLocation"
                required
                value={formData.pickupLocation}
                onChange={handleChange}
                placeholder="1A Gate or an agreed pickup point"
                className="auth-field"
              />
            </div>

            <div>
              <label htmlFor="create-dropHostel" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Drop Hostel Block
              </label>
              <select
                id="create-dropHostel" name="dropHostel"
                value={formData.dropHostel}
                onChange={handleChange}
                className="auth-field"
              >
                {['MH-A', 'MH-B', 'MH-C', 'MH-D', 'MH-E', 'MH-F', 'MH-G', 'MH-H', 'MH-J', 'MH-K', 'MH-L', 'MH-M', 'MH-N', 'MH-P', 'MH-Q', 'MH-R', 'MH-S', 'MH-T', 'LH-A', 'LH-B', 'LH-C', 'LH-D', 'LH-E', 'LH-F'].map((hostel) => (
                  <option key={hostel} value={hostel}>{hostel} Block</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="create-rewardAmount" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Simulated reward (₹)
              </label>
              <input
                type="number"
                id="create-rewardAmount" name="rewardAmount"
                required
                min="10"
                step="0.01"
                value={formData.rewardAmount}
                onChange={handleChange}
                className="auth-field"
              />
            </div>

            <div>
              <label htmlFor="create-expectedTime" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
                Expected delivery time
              </label>
              <input
                type="datetime-local"
                id="create-expectedTime" name="expectedTime"
                required
                value={formData.expectedTime}
                onChange={handleChange}
                className="auth-field"
              />
            </div>
          </div>

          <div>
            <label htmlFor="create-image" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
              Attachment Image (Optional)
            </label>
            <input
              id="create-image" type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="w-full text-xs text-slate-500 dark:text-slate-400 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 dark:file:bg-indigo-950/40 dark:file:text-indigo-400 hover:file:bg-indigo-100"
            />
          </div>

          <div>
            <label htmlFor="create-specialInstructions" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">
              Delivery instructions (optional)
            </label>
            <textarea
              id="create-specialInstructions" name="specialInstructions"
              rows="2"
              value={formData.specialInstructions}
              onChange={handleChange}
              placeholder="Where to meet or what the partner needs to identify the pickup"
              className="auth-field"
            ></textarea>
          </div>

          <div className="flex gap-3 justify-end pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl font-semibold text-xs transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/50 text-white rounded-xl font-semibold shadow-lg shadow-indigo-600/15 transition-colors text-xs flex items-center gap-1"
            >
              {submitting ? 'Placing Request...' : <><FiPlus /> Post Request</>}
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
};
export default CreateOrderModal;
