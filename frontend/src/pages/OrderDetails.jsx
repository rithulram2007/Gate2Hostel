import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useRealtime, useTheme } from '../contexts/appContexts';
import { useOrderChat } from '../hooks/useOrderChat';
import { useAuth } from '../hooks/useAuth';

import { useAxiosPrivate } from '../hooks/useAxiosPrivate';
import {
  FiArrowLeft,
  FiMapPin,
  FiClock,
  FiSend,
  FiUser,
  FiShield,
  FiCheckCircle,
  FiAlertCircle,
  FiXCircle,
  FiCopy,
  FiCheck,
  FiSun,
  FiMoon,
  FiMessageSquare,
  FiPhone,
  FiAward,
  FiImage,
  FiAlertTriangle
} from 'react-icons/fi';
import { MdOutlineDeliveryDining, MdOutlineFastfood } from 'react-icons/md';
import FileComplaintModal from '../components/common/FileComplaintModal';
import ReviewCard from '../components/reviews/ReviewCard';
import ReviewForm from '../components/reviews/ReviewForm';

export const OrderDetails = () => {
  const { orderId } = useParams();
  const { user, updateUserInfo } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const axiosPrivate = useAxiosPrivate();

  // Order & Chat States
  const [order, setOrder] = useState(null);
  const [privateAttachment, setPrivateAttachment] = useState(null);
  const [isComplaintModalOpen, setIsComplaintModalOpen] = useState(false);
  const [messageText, setMessageText] = useState('');
  const [loading, setLoading] = useState(true);
  const [orderLoadError, setOrderLoadError] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [otpInput, setOtpInput] = useState('');
  const [copiedOtp, setCopiedOtp] = useState(false);
  const [expiredOtpAt, setExpiredOtpAt] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [unauthorized, setUnauthorized] = useState(false);
  const [notFound, setNotFound] = useState(false);

  // Review States
  const [existingReview, setExistingReview] = useState(null);
  const [reviewSuccess, setReviewSuccess] = useState('');

  // References
  const socket = useRealtime();
  const assignment = order?._id === orderId ? order.chatVersion : null;
  const chatWritable = ['accepted', 'picked_up'].includes(order?.status);
  const { messages, loading: chatLoading, error: chatError, typing: typingUser, connected,
    hasOlder, fetchingOlder, loadOlder, refresh: refreshChat, addMessage } = useOrderChat(orderId, assignment, chatWritable);
  const pendingMessage = useRef(null);
  const verifyingDelivery = useRef(false);
  const orderRequest = useRef(null);
  const chatPanelRef = useRef(null);
  const olderAnchor = useRef(null);
  const typingTimeoutRef = useRef(null);
  const otpExpiresAt = order?.otpExpiresAt;
  const hasPrivateAttachment = Boolean(order?.hasPrivateAttachment && order._id === orderId);

  useEffect(() => {
    setPrivateAttachment(null);
    if (!hasPrivateAttachment) return;
    let active = true;
    let imageUrl;
    axiosPrivate.get(`/orders/${orderId}/attachment`, { responseType: 'blob' }).then(({ data }) => {
      if (!active) return;
      imageUrl = URL.createObjectURL(data);
      setPrivateAttachment(imageUrl);
    }).catch(() => {
      if (active) setPrivateAttachment(false);
    });
    return () => {
      active = false;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [axiosPrivate, hasPrivateAttachment, orderId]);

  useEffect(() => {
    setOtpInput('');
    if (!otpExpiresAt) return;
    const remaining = Date.parse(otpExpiresAt) - Date.now();
    if (remaining <= 0) return;
    const timer = setTimeout(() => setExpiredOtpAt(otpExpiresAt), remaining);
    return () => clearTimeout(timer);
  }, [orderId, otpExpiresAt]);

  // Check if current user has already reviewed the other party for this order
  const viewerId = user?._id;
  const fetchOrderReview = useCallback(async (currentOrder, signal) => {
    if (!currentOrder || currentOrder.status !== 'delivered' || !viewerId) {
      setExistingReview(null);
      return;
    }

    const currentUserId = viewerId;
    const isStudentOwner = String(currentOrder.student?._id || currentOrder.student) === String(currentUserId);
    const isPartnerAssigned = currentOrder.partner && String(currentOrder.partner?._id || currentOrder.partner) === String(currentUserId);
    if (!isStudentOwner && !isPartnerAssigned) {
      setExistingReview(null);
      return;
    }

    const revieweeId = isStudentOwner ? (currentOrder.partner?._id || currentOrder.partner) : (currentOrder.student?._id || currentOrder.student);
    if (!revieweeId) {
      setExistingReview(null);
      return;
    }

    try {
      const response = await axiosPrivate.get(`/reviews/user/${revieweeId}`, { signal });
      if (signal?.aborted) return;
      const myRev = response.data.reviews?.find(
        (r) =>
          String(r.order?._id || r.order) === String(currentOrder._id) &&
          String(r.reviewer?._id || r.reviewer) === String(currentUserId)
      );
      setExistingReview(myRev || null);
    } catch {
      if (!signal?.aborted) setExistingReview(null);
    }
  }, [axiosPrivate, viewerId]);

  // Fetch Order Details
  const fetchOrder = useCallback(async () => {
    orderRequest.current?.abort();
    const controller = new AbortController();
    orderRequest.current = controller;
    setOrderLoadError('');
    setNotFound(false);
    setUnauthorized(false);
    try {
      const response = await axiosPrivate.get(`/orders/${orderId}`, { signal: controller.signal });
      if (controller.signal.aborted) return null;
      setOrder(response.data.order);
      setNotFound(false);
      setUnauthorized(false);
      if (response.data.order?.status === 'delivered') {
        fetchOrderReview(response.data.order, controller.signal);
      } else {
        setExistingReview(null);
      }
      return response.data.order;
    } catch (err) {
      if (controller.signal.aborted) return null;
      if (err.response?.status === 404) {
        setOrder(null);
        setNotFound(true);
      } else if (err.response?.status === 403) {
        setOrder(null);
        setUnauthorized(true);
      } else {
        setOrderLoadError(err.response?.data?.message || 'Could not load order details.');
      }
      return null;
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [axiosPrivate, orderId, fetchOrderReview]);

  useEffect(() => {
    setLoading(true);
    fetchOrder();
    return () => orderRequest.current?.abort();
  }, [fetchOrder]);

  useEffect(() => {
    setMessageText('');
    setSendingMessage(false);
    pendingMessage.current = null;
    return () => clearTimeout(typingTimeoutRef.current);
  }, [orderId, assignment]);

  useEffect(() => {
    if (!socket) return;
    let timer;
    const update = () => { clearTimeout(timer); timer = setTimeout(fetchOrder, 100); };
    const onStatus = ({ orderId: changed }) => { if (changed === orderId) update(); };
    const onFeed = onStatus;
    socket.on('order_status_change', onStatus);
    socket.on('order_otp_renewed', onStatus);
    socket.on('order_otp_locked', onStatus);
    socket.on('order_feed_changed', onFeed);
    socket.on('order_cancelled', onFeed);
    socket.on('realtime_ready', update);
    return () => {
      clearTimeout(timer);
      socket.off('order_status_change', onStatus);
      socket.off('order_otp_renewed', onStatus);
      socket.off('order_otp_locked', onStatus);
      socket.off('order_feed_changed', onFeed);
      socket.off('order_cancelled', onFeed);
      socket.off('realtime_ready', update);
    };
  }, [socket, orderId, fetchOrder]);

  useEffect(() => {
    const panel = chatPanelRef.current;
    if (panel && olderAnchor.current !== null) {
      panel.scrollTop = panel.scrollHeight - olderAnchor.current;
      olderAnchor.current = null;
    } else if (panel) {
      panel.scrollTop = panel.scrollHeight;
    }
  }, [messages]);

  const handleInputChange = (event) => {
    setMessageText(event.target.value);
    if (!socket?.connected) return;
    if (!typingTimeoutRef.current) socket.emit('typing_start', { roomId: orderId });
    clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      typingTimeoutRef.current = null;
      if (socket.connected) socket.emit('typing_stop', { roomId: orderId });
    }, 1500);
  };

  const handleSendMessage = async (event) => {
    event.preventDefault();
    const content = messageText.trim();
    if (!content || sendingMessage || !assignment) return;
    if (pendingMessage.current?.content !== content) {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      pendingMessage.current = { content, clientMessageId: id, assignment };
    }
    const attempt = pendingMessage.current;
    setErrorMsg('');
    setSendingMessage(true);
    if (socket?.connected) socket.emit('typing_stop', { roomId: orderId });
    try {
      const { data } = await axiosPrivate.post('/chat/' + orderId, attempt);
      if (pendingMessage.current !== attempt) return;
      addMessage(data.message);
      pendingMessage.current = null;
      setMessageText('');
      setSendingMessage(false);
    } catch (error) {
      if (pendingMessage.current !== attempt) return;
      setErrorMsg(error.response?.data?.message || 'Could not send message. Try again.');
      setSendingMessage(false);
    }
  };

  // Copy OTP helper
  const handleCopyOtp = (code) => {
    if (!code) return;
    navigator.clipboard.writeText(code);
    setCopiedOtp(true);
    setTimeout(() => setCopiedOtp(false), 2500);
  };

  // Accept Order Action (for Partners)
  const handleAcceptOrder = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    setSubmittingAction(true);
    try {
      const { data } = await axiosPrivate.put(`/orders/${orderId}/accept`);
      setSuccessMsg(data.message);
      await fetchOrder();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not accept this request. Try again.');
      if (err.response?.status === 409) await fetchOrder();
    } finally {
      setSubmittingAction(false);
    }
  };

  const handleDeliveryCodeAction = async (action) => {
    setErrorMsg('');
    setSuccessMsg('');
    setCopiedOtp(false);
    setSubmittingAction(true);
    try {
      const { data } = await axiosPrivate.put(`/orders/${orderId}/${action}`);
      setSuccessMsg(data.message);
      await fetchOrder();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not update the delivery code.');
      await fetchOrder();
    } finally {
      setSubmittingAction(false);
    }
  };

  // Complete Order with OTP Action (for Partners)
  const handleCompleteOrder = async (e) => {
    e.preventDefault();
    if (verifyingDelivery.current) return;
    if (!/^\d{6}$/.test(otpInput.trim())) {
      setErrorMsg('Enter the six-digit delivery code from the requester.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    verifyingDelivery.current = true;
    setSubmittingAction(true);
    try {
      const response = await axiosPrivate.put(`/orders/${orderId}/deliver`, { otp: otpInput.trim() });
      setSuccessMsg(response.data.message);
      
      // Update partner wallet balance locally
      updateUserInfo((current) => ({
        ...current,
        walletBalance: response.data.walletBalance,
        totalDeliveries: response.data.totalDeliveries
      }));
      setOtpInput('');
      await fetchOrder();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not confirm delivery. Check the code and try again.');
      await fetchOrder();
    } finally {
      verifyingDelivery.current = false;
      setSubmittingAction(false);
    }
  };

  // Cancel Order Action
  const handleCancelOrder = async () => {
    const isOwner = order?.student?._id === user?._id;
    const confirmText = isOwner
      ? 'Cancel this request? The reserved reward will return to your simulated wallet.'
      : 'Release this delivery? Another partner will be able to accept it.';

    if (!window.confirm(confirmText)) return;

    setErrorMsg('');
    setSuccessMsg('');
    setSubmittingAction(true);
    try {
      const { data } = await axiosPrivate.put(`/orders/${orderId}/cancel`);
      setSuccessMsg(data.message);

      // If student cancelled, refund was issued
      if (data.walletBalance !== undefined) {
        updateUserInfo((current) => ({ ...current, walletBalance: data.walletBalance }));
      }

      await fetchOrder();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not update the request. Try again.');
    } finally {
      setSubmittingAction(false);
    }
  };

  // ---------------- Loading State ----------------
  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-500 font-sans">
        <div className="relative w-12 h-12">
          <div className="absolute inset-0 rounded-full border-4 border-indigo-200 dark:border-indigo-950"></div>
          <div className="absolute inset-0 rounded-full border-4 border-t-indigo-600 dark:border-t-indigo-400 animate-spin"></div>
        </div>
        <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-slate-600 dark:text-slate-400">Loading Order Details...</p>
      </div>
    );
  }

  // ---------------- Not Found State ----------------
  if (notFound) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center font-sans">
        <div className="w-16 h-16 rounded-3xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center text-3xl mb-4">
          <FiAlertCircle />
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white">Order Not Found</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 max-w-sm">
          The requested delivery order could not be located or may have expired.
        </p>
        <Link
          to="/dashboard"
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-xs shadow-lg shadow-indigo-600/15 transition-all"
        >
          <FiArrowLeft /> Back to Dashboard
        </Link>
      </div>
    );
  }

  // ---------------- Unauthorized State ----------------
  if (unauthorized) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center font-sans">
        <div className="w-16 h-16 rounded-3xl bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center text-3xl mb-4">
          <FiShield />
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white">Access Restricted</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 max-w-sm">
          You are not authorized to view this order. Accepted order details and chat channels are private to the requester and the assigned partner.
        </p>
        <Link
          to="/dashboard"
          className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-xs shadow-lg shadow-indigo-600/15 transition-all"
        >
          <FiArrowLeft /> Return to Dashboard
        </Link>
      </div>
    );
  }

  if (!order || order._id !== orderId) return orderLoadError ? (
    <main className="mx-auto max-w-md p-8 text-center" role="alert">
      <p>{orderLoadError}</p>
      <button type="button" className="mt-3 underline" onClick={() => { setLoading(true); fetchOrder(); }}>Retry</button>
    </main>
  ) : null;

  // Determine User Role in this Order
  const isOwner = order.student?._id === user?._id;
  const isAssignedPartner = order.partner && order.partner._id === user?._id;
  const isParticipant = isOwner || isAssignedPartner;
  const canChat = isParticipant && Boolean(assignment);
  const otpExpired = !otpExpiresAt || expiredOtpAt === otpExpiresAt || Date.parse(otpExpiresAt) <= Date.now();
  const otpLocked = order.otpAttempts >= 5;
  const otpExpiryTime = otpExpiresAt && new Date(otpExpiresAt).toLocaleTimeString([], {
    hour: 'numeric', minute: '2-digit', second: '2-digit'
  });
  const targetUser = isOwner ? order.partner : order.student;
  const targetRoleLabel = isOwner ? 'Delivery Partner' : 'Requester';

  // Status mapping
  const statusSteps = [
    { key: 'pending', label: 'Pending', desc: 'Waiting for a partner' },
    { key: 'accepted', label: 'Accepted', desc: 'Partner on the way' },
    { key: 'picked_up', label: 'Picked Up', desc: 'Item collected and delivery code active' },
    { key: 'delivered', label: 'Delivered', desc: 'Handoff confirmed' }
  ];

  const currentStep = statusSteps.findIndex((step) => step.key === order.status);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-300 font-sans flex flex-col">
      {/* Navbar Header */}
      <header className="sticky top-0 z-40 bg-white/70 dark:bg-slate-950/70 backdrop-blur-md border-b border-slate-200/50 dark:border-slate-800/50">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 sm:gap-4">
            <Link
              to="/dashboard"
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 text-slate-700 dark:text-slate-300 transition-all flex items-center gap-1.5 text-xs font-bold"
            >
              <FiArrowLeft /> Dashboard
            </Link>
            <div className="hidden sm:flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-md">
                <MdOutlineDeliveryDining className="text-xl" />
              </div>
              <span className="font-extrabold text-lg font-display tracking-tight text-slate-900 dark:text-white">
                Gate<span className="text-indigo-600 dark:text-indigo-400">2</span>Hostel
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 text-slate-700 dark:text-slate-200 transition-all text-sm"
              aria-label={darkMode ? "Use light theme" : "Use dark theme"}
            >
              {darkMode ? <FiSun /> : <FiMoon />}
            </button>
            <Link
              to="/profile"
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 text-xs font-bold text-slate-700 dark:text-slate-300 transition-all"
            >
              <FiUser /> Profile
            </Link>
          </div>
        </div>
      </header>

      {/* Main Body */}
      <main className="flex-grow max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-8 w-full space-y-4">
        {/* Alerts Console */}
        {errorMsg && (
          <div role="alert" className="flex items-center justify-between gap-2 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 p-4 rounded-2xl border border-red-200/50 dark:border-red-900/30 text-sm">
            <div className="flex items-center gap-2">
              <FiAlertCircle className="text-lg flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
            <button type="button" aria-label="Dismiss error" onClick={() => setErrorMsg('')} className="p-1 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-lg">
              <FiXCircle />
            </button>
          </div>
        )}
        {successMsg && (
          <div role="status" className="flex items-center justify-between gap-2 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 p-4 rounded-2xl border border-emerald-200/50 dark:border-emerald-900/30 text-sm">
            <div className="flex items-center gap-2">
              <FiCheckCircle className="text-lg flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
            <button type="button" aria-label="Dismiss confirmation" onClick={() => setSuccessMsg('')} className="p-1 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded-lg">
              <FiXCircle />
            </button>
          </div>
        )}

        {/* Order Hero Banner */}
        <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6 relative overflow-hidden">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <MdOutlineFastfood /> {order.category}
              </span>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                  order.status === 'delivered'
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400'
                    : order.status === 'accepted'
                    ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-400'
                    : order.status === 'picked_up'
                    ? 'bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-400'
                    : order.status === 'cancelled'
                    ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-400'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-400'
                }`}
              >
                {order.status.replace('_', ' ')}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-1">
                <FiClock /> Placed {new Date(order.createdAt).toLocaleDateString()} at {new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            </div>

            <h1 className="break-words text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tracking-tight">
              {order.itemName}
            </h1>

            <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Order ID:</span>
              <span className="font-mono text-[11px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md select-all">
                {order._id}
              </span>
            </p>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_auto] md:flex md:flex-col items-center gap-x-3 md:items-end border-t md:border-t-0 pt-4 md:pt-0 border-slate-200 dark:border-slate-800">
            <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Delivery reward</span>
            <div className="text-3xl font-black text-indigo-600 dark:text-indigo-400 flex items-center">
              ₹{order.rewardAmount}
            </div>
            <span className="col-span-2 text-xs text-slate-600 dark:text-slate-400 mt-1">Simulated wallet reward</span>
          </div>
        </div>

        {/* Status Lifecycle Stepper */}
        <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-slate-900 dark:text-white">Delivery progress</h2>

          {order.status === 'cancelled' ? (
            <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/20 border border-red-200/50 dark:border-red-900/30 flex items-center gap-3 text-red-600 dark:text-red-400 text-xs">
              <FiXCircle className="text-2xl flex-shrink-0" />
              <div>
                <p className="font-bold text-sm">Order Cancelled</p>
                <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                  This order was cancelled and the locked reward has been refunded to the student's wallet.
                </p>
              </div>
            </div>
          ) : (
            <ol aria-label="Delivery stages" className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
              {statusSteps.map((step, idx) => {
                const isPassed = currentStep >= idx;
                const isCurrent = currentStep === idx;
                return (
                  <li
                    key={step.key} aria-current={isCurrent ? "step" : undefined}
                    className={`min-w-0 p-3 rounded-xl border ${
                      isCurrent
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-800 shadow-md ring-2 ring-indigo-500/10'
                        : isPassed
                        ? 'bg-slate-50 dark:bg-slate-800/40 border-slate-200/80 dark:border-slate-700/60'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span
                        className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                          isPassed
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {isPassed && !isCurrent ? <FiCheck aria-label="Completed" /> : idx + 1}
                      </span>
                      {isCurrent && (
                        <span className="ml-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300">Current</span>
                      )}
                    </div>
                    <h4 className="font-bold text-xs text-slate-900 dark:text-white">{step.label}</h4>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{step.desc}</p>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* Core Layout: Left Info & Actions, Right Realtime Chat */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6 items-start">
          
          {/* Left Column: Details, Participants & Action Console */}
          <div className="min-w-0 lg:col-span-7 space-y-4">
            
            {/* Delivery Locations & Specifications Card */}
            <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm space-y-5">
              <h3 className="font-extrabold text-sm text-slate-800 dark:text-white flex items-center gap-2">
                <FiMapPin className="text-indigo-600 dark:text-indigo-400" /> Route & Instructions
              </h3>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/50 dark:border-slate-800/50 space-y-1">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Pickup Location</span>
                  <p className="font-bold text-xs text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <FiMapPin className="text-indigo-500 flex-shrink-0" /> {order.pickupLocation}
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/50 dark:border-slate-800/50 space-y-1">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Destination Hostel</span>
                  <p className="font-bold text-xs text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <MdOutlineDeliveryDining className="text-indigo-500 flex-shrink-0 text-base" />
                    {order.dropHostel} Block
                    {order.student?.roomNumber && ` (Room ${order.student.roomNumber})`}
                  </p>
                </div>
              </div>

              {order.expectedTime && (
                <div className="p-3.5 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100/50 dark:border-indigo-900/30 flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-medium">
                    <FiClock className="text-indigo-600 dark:text-indigo-400" /> Expected Delivery Time:
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    {new Date(order.expectedTime).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  </span>
                </div>
              )}

              {order.specialInstructions && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Special Instructions</span>
                  <div className="p-4 rounded-2xl bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200/40 dark:border-amber-900/30 text-xs text-amber-900 dark:text-amber-200 italic">
                    "{order.specialInstructions}"
                  </div>
                </div>
              )}

              {(order.attachmentImage || privateAttachment) && (
                <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest flex items-center gap-1">
                    <FiImage /> Attached Reference Image
                  </span>
                  <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 max-h-64 flex justify-center bg-slate-900">
                    <img
                      src={privateAttachment || order.attachmentImage}
                      alt="Order attachment"
                      className="object-contain w-full h-full max-h-64"
                    />
                  </div>
                </div>
              )}
              {hasPrivateAttachment && privateAttachment === false && (
                <p className="text-xs text-slate-500">The attachment is temporarily unavailable.</p>
              )}
            </div>

            {/* Participants Card */}
            <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-sm text-slate-800 dark:text-white flex items-center gap-2">
                  <FiUser className="text-indigo-600 dark:text-indigo-400" /> Participants
                </h3>
                {isParticipant && targetUser && (
                  <button
                    type="button"
                    onClick={() => setIsComplaintModalOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 border border-rose-200/50 dark:border-rose-900/40 transition-colors"
                    title={`Report an issue with ${targetRoleLabel}`}
                  >
                    <FiAlertTriangle className="text-xs" />
                    <span>Report Issue</span>
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                {/* Requester (Student) */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/50 dark:border-slate-800/50 space-y-3">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Requester</span>
                  <div className="flex items-center gap-3">
                    <img
                      src={order.student?.profilePhoto || `https://api.dicebear.com/7.x/initials/svg?seed=${order.student?.name || 'Student'}`}
                      alt="Student"
                      className="w-11 h-11 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                    />
                    <div>
                      <h4 className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1">
                        {order.student?.name}
                        {order.student?.isVerifiedPartner && (
                          <span className="text-amber-500 text-[10px]" title="Verified Partner">
                            <FiAward />
                          </span>
                        )}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                        Requester
                      </p>
                    </div>
                  </div>

                  {order.student?.phone && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 pt-2 border-t border-slate-200/50 dark:border-slate-800">
                      <FiPhone className="text-slate-600 dark:text-slate-400" /> {order.student.phone}
                    </p>
                  )}

                  <Link
                    to={`/profile/${order.student?._id}`}
                    className="inline-block text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                  >
                    View Student Profile →
                  </Link>
                </div>

                {/* Delivery Partner */}
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/50 dark:border-slate-800/50 space-y-3">
                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">Delivery Partner</span>
                  {order.partner ? (
                    <>
                      <div className="flex items-center gap-3">
                        <img
                          src={order.partner?.profilePhoto || `https://api.dicebear.com/7.x/initials/svg?seed=${order.partner?.name || 'Partner'}`}
                          alt="Partner"
                          className="w-11 h-11 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                        />
                        <div>
                          <h4 className="font-bold text-xs text-slate-900 dark:text-white flex items-center gap-1">
                            {order.partner?.name}
                            {order.partner?.isVerifiedPartner && (
                              <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-700 text-[9px] font-bold">
                                Verified
                              </span>
                            )}
                          </h4>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                            {order.partner?.totalDeliveries || 0} deliveries
                          </p>
                        </div>
                      </div>

                      {order.partner?.phone && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 pt-2 border-t border-slate-200/50 dark:border-slate-800">
                          <FiPhone className="text-slate-600 dark:text-slate-400" /> {order.partner.phone}
                        </p>
                      )}

                      <Link
                        to={`/profile/${order.partner?._id}`}
                        className="inline-block text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        View Partner Profile →
                      </Link>
                    </>
                  ) : (
                    <div className="py-3 text-center text-slate-600 dark:text-slate-500">
                      <p className="text-xs">No partner assigned yet.</p>
                      <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1">Order is currently available on the campus feed.</p>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Action Console: Role-based Operations */}
            <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm space-y-4">
              <h3 className="font-extrabold text-sm text-slate-800 dark:text-white flex items-center gap-2">
                <FiShield className="text-indigo-600 dark:text-indigo-400" /> Order Actions & Verification
              </h3>

              {/* Student Owner View: OTP Code Box */}
              {isOwner && order.status === 'accepted' && (
                <p className="text-xs text-slate-500 dark:text-slate-400">Your delivery code will appear after the partner confirms pickup.</p>
              )}

              {isOwner && order.status === 'picked_up' && (
                <div className="p-5 rounded-2xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-900/40 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-widest flex items-center gap-1.5">
                      <FiShield /> Student Verification OTP
                    </span>
                    <span className="text-[10px] text-slate-600 dark:text-slate-400">Keep confidential</span>
                  </div>

                  {otpExpired ? (
                    <button
                      type="button"
                      disabled={submittingAction}
                      onClick={() => handleDeliveryCodeAction('otp/renew')}
                      className="px-3 py-2 bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-bold disabled:opacity-50"
                    >
                      Renew Delivery Code
                    </button>
                  ) : otpLocked ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      The code is locked. You can renew it at <time dateTime={otpExpiresAt}>{otpExpiryTime}</time>.
                    </p>
                  ) : (
                    <div className="flex items-center justify-between bg-white dark:bg-slate-900 px-4 py-3 rounded-xl border border-indigo-100 dark:border-indigo-900/30">
                      <span className="font-mono text-2xl font-black text-indigo-700 dark:text-indigo-300 tracking-widest select-all">
                        {order.otp || '••••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyOtp(order.otp)}
                        className="px-3 py-1.5 bg-indigo-100 dark:bg-indigo-900/60 hover:bg-indigo-200 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-bold transition-all flex items-center gap-1"
                      >
                        {copiedOtp ? <><FiCheck /> Copied</> : <><FiCopy /> Copy</>}
                      </button>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Share this 6-digit code with your delivery partner <span className="font-bold text-slate-700 dark:text-slate-300">ONLY after</span> you receive and verify your item at the hostel.
                  </p>
                </div>
              )}

              {isAssignedPartner && order.status === 'accepted' && (
                <button
                  type="button"
                  disabled={submittingAction}
                  onClick={() => handleDeliveryCodeAction('pickup')}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/50 text-white font-bold rounded-xl text-xs"
                >
                  Confirm Pickup
                </button>
              )}

              {/* Partner View: OTP Verification Form */}
              {isAssignedPartner && order.status === 'picked_up' && (otpExpired || otpLocked) && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {otpExpired ? 'The delivery code has expired. Ask the requester to renew it.' : (
                    <>The code is locked until <time dateTime={otpExpiresAt}>{otpExpiryTime}</time>. Ask the requester to renew it then.</>
                  )}
                </p>
              )}
              {isAssignedPartner && order.status === 'picked_up' && !otpExpired && !otpLocked && (
                <form onSubmit={handleCompleteOrder} className="p-5 rounded-2xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-800/60 space-y-3">
                  <label htmlFor="delivery-code" className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
                    Delivery code from the requester
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text" id="delivery-code" autoComplete="one-time-code"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      placeholder="6-digit code"
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      className="min-w-0 flex-grow px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono tracking-widest text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    />
                    <button
                      type="submit"
                      disabled={submittingAction}
                      className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-600/50 text-white font-bold rounded-xl text-xs shadow-md transition-all flex-shrink-0"
                    >
                      {submittingAction ? 'Verifying...' : 'Verify & Deliver'}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-600 dark:text-slate-400">
                    Once verified, ₹{order.rewardAmount} will be credited to your simulated wallet.
                  </p>
                </form>
              )}

              {/* Public Partner View: Accept Order Button */}
              {!isOwner && !order.partner && order.status === 'pending' && (
                <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/30 space-y-3">
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    This order is open and waiting for a delivery partner. Accepting will assign this run to you.
                  </p>
                  <button
                    type="button"
                    disabled={submittingAction}
                    onClick={handleAcceptOrder}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/50 text-white font-bold rounded-xl text-xs shadow-lg shadow-indigo-600/15 transition-all flex items-center justify-center gap-1.5"
                  >
                    <MdOutlineDeliveryDining className="text-base" />
                    {submittingAction ? 'Accepting...' : 'Accept This Delivery Request'}
                  </button>
                </div>
              )}

              {/* Cancellation Controls */}
              {(order.status === 'pending' || order.status === 'accepted') && isParticipant && (
                <div className="pt-2">
                  <button
                    type="button"
                    disabled={submittingAction}
                    onClick={handleCancelOrder}
                    className="w-full py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/20 text-red-700 hover:text-red-500 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1"
                  >
                    <FiXCircle /> {isOwner ? 'Cancel Order Request' : 'Cancel Delivery Run'}
                  </button>
                </div>
              )}

              {order.status === 'delivered' && (
                <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/20 border border-emerald-200/50 dark:border-emerald-900/30 flex items-center gap-2 text-emerald-700 dark:text-emerald-400 text-xs">
                  <FiCheckCircle className="text-lg flex-shrink-0" />
                  <span>This order is verified and completed. Thank you for using Gate2Hostel!</span>
                </div>
              )}
            </div>

            {/* Ratings & Reviews Section (Completed Orders Only) */}
            {order.status === 'delivered' && isParticipant && targetUser && (
              <div className="space-y-4">
                {reviewSuccess && (
                  <div className="flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 p-4 rounded-2xl border border-emerald-200/50 dark:border-emerald-900/30 text-xs">
                    <FiCheckCircle className="text-base flex-shrink-0" />
                    <span>{reviewSuccess}</span>
                  </div>
                )}

                {existingReview ? (
                  /* Display Already-Submitted Review Card */
                  <ReviewCard
                    review={existingReview}
                    isOwnReview={true}
                    targetName={targetUser.name}
                  />
                ) : (
                  /* Interactive Review Submission Form */
                  <ReviewForm
                    orderId={orderId}
                    targetUser={targetUser}
                    onReviewSubmitted={(newRev) => {
                      setExistingReview(newRev);
                      setReviewSuccess('Review submitted successfully! Thank you for rating.');
                      fetchOrder();
                    }}
                  />
                )}
              </div>
            )}
          </div>

          {/* Order chat */}
          <div id="order-chat" className="min-w-0 scroll-mt-24 lg:col-span-5">
            <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm flex min-h-[22rem] flex-col h-[min(38rem,75dvh)]">
              {/* Chat Header */}
              <div className="pb-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="font-extrabold text-sm text-slate-800 dark:text-white flex items-center gap-2">
                    <FiMessageSquare className="text-indigo-600 dark:text-indigo-400" /> Order chat
                  </h3>
                  <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                    {order.partner ? 'Private conversation for order participants' : 'Available after a partner accepts'}
                  </p>
                </div>
                {canChat && (
                  <span role="status" className="shrink-0 rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                    {!chatWritable ? "Read only" : connected ? "Connected" : "Reconnecting"}
                  </span>
                )}
              </div>

              {/* Chat Messages Body */}
              <div ref={chatPanelRef} tabIndex={0} role="region" aria-label="Chat messages" className="min-h-0 flex-grow overflow-y-auto py-3 space-y-3 px-1">
                {canChat && hasOlder && (
                  <button type="button" disabled={fetchingOlder} className="text-sm text-indigo-700 dark:text-indigo-300 underline" onClick={async () => {
                    const panel = chatPanelRef.current;
                    olderAnchor.current = panel.scrollHeight - panel.scrollTop;
                    await loadOlder();
                    requestAnimationFrame(() => { olderAnchor.current = null; });
                  }}>{fetchingOlder ? "Loading older messages..." : "Load older messages"}</button>
                )}
                {canChat && chatError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">{chatError} <button type="button" className="underline" onClick={refreshChat}>Retry</button></p>}
                {!canChat ? (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-600 dark:text-slate-400">
                    <FiMessageSquare className="text-3xl mb-2 opacity-50" />
                    <p className="text-xs font-semibold">Chat opens after acceptance</p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 max-w-xs">
                      Return here to coordinate pickup and drop-off with your delivery partner.
                    </p>
                  </div>
                ) : chatLoading ? (
                  <div className="h-full flex items-center justify-center text-xs text-slate-600 dark:text-slate-400">
                    Loading conversation...
                  </div>
                ) : messages.length === 0 && !chatError ? (
                  <div className="h-full flex flex-col items-center justify-center text-center p-6 text-slate-600 dark:text-slate-400">
                    <FiMessageSquare className="text-2xl mb-2 text-indigo-400 opacity-60" />
                    <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">No messages yet</p>
                    <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-1 max-w-xs">
                      Use this chat to coordinate pickup and handoff.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.sender?._id === user?._id || msg.sender === user?._id;
                    const senderName = msg.sender?.name || (isMine ? 'You' : 'Participant');

                    return (
                      <div
                        key={msg._id}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1 px-1">
                          {isMine ? 'You' : senderName}
                        </span>
                        <div
                          className={`max-w-[85%] px-3 py-2 rounded-xl text-sm leading-relaxed ${
                            isMine
                              ? 'bg-indigo-600 text-white rounded-br-sm shadow-md shadow-indigo-600/10'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200/50 dark:border-slate-700/50 rounded-bl-sm'
                          }`}
                        >
                          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{msg.content}</p>
                        </div>
                        <time dateTime={msg.createdAt} className="text-xs text-slate-600 dark:text-slate-400 mt-1 px-1">
                          {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </time>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Typing indicator */}
              {typingUser && (
                <div className="text-[10px] text-indigo-600 dark:text-indigo-400 italic px-2 py-1 flex items-center gap-1.5 animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-ping"></span>
                  {typingUser} is typing...
                </div>
              )}

              {/* Chat Input Form */}
              {canChat && chatWritable ? (
                <form onSubmit={handleSendMessage} className="pt-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
                  <input
                    type="text"
                    aria-label="Message to order participant"
                    placeholder="Write a message"
                    value={messageText}
                    onChange={handleInputChange}
                    disabled={sendingMessage || order.status === 'cancelled' || order.status === 'delivered'}
                    className="min-w-0 flex-grow px-3 py-2 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/50 rounded-xl text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <button
                    type="submit"
                    aria-label="Send message"
                    disabled={!messageText.trim() || sendingMessage || order.status === 'cancelled' || order.status === 'delivered'}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/40 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center flex-shrink-0"
                  >
                    <FiSend />
                  </button>
                </form>
              ) : (
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-center">
                  <span className="text-[10px] text-slate-600 dark:text-slate-400 font-medium">
                    {order.status === 'pending' ? 'Available after a partner accepts' : 'This conversation is read only'}
                  </span>
                </div>
              )}
            </div>
          </div>

        </div>
      </main>

      {/* File Complaint Modal */}
      {isParticipant && targetUser && (
        <FileComplaintModal
          isOpen={isComplaintModalOpen}
          onClose={() => setIsComplaintModalOpen(false)}
          reportedUser={targetUser}
          orderId={order._id}
          orderTitle={order.itemName}
          onSuccess={() => {
            setSuccessMsg('Report submitted for administrator review.');
          }}
        />
      )}
    </div>
  );
};

export default OrderDetails;
