import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme, useRealtime } from '../contexts/appContexts';
import { useAxiosPrivate } from '../hooks/useAxiosPrivate';

import { useLiveQuery } from '../hooks/useLiveQuery';
import NotificationInbox from '../components/common/NotificationInbox';
import CreateOrderModal from '../components/orders/CreateOrderModal';
import OrderDiscoveryToolbar from '../components/orders/OrderDiscoveryToolbar';
import TransactionHistory from '../components/wallet/TransactionHistory';
import { 
  FiPlus, FiLogOut, FiSun, FiMoon, FiBriefcase,
  FiMapPin, FiClock, FiActivity, FiCreditCard, FiAward,
  FiShield, FiCheckCircle, FiAlertCircle, FiXCircle, FiTrendingUp,
  FiEye, FiSearch, FiRotateCcw, FiChevronLeft, FiChevronRight
} from 'react-icons/fi';
import { MdOutlineDeliveryDining } from 'react-icons/md';

const formatRupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const Dashboard = () => {
  const { user, logout, updateUserInfo } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const axiosPrivate = useAxiosPrivate();
  const socket = useRealtime();
  const pendingWalletPosts = useRef(new Map());

  // States
  const [activeTab, setActiveTab] = useState('student'); // 'student' | 'partner'
  const [isOnline, setIsOnline] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [walletAmount, setWalletAmount] = useState('');
  const [otpInputs, setOtpInputs] = useState({});
  const [submittingWallet, setSubmittingWallet] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [txRefreshTrigger, setTxRefreshTrigger] = useState(0);

  // Discovery Filter & Pagination States (Partner Mode)
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedHostel, setSelectedHostel] = useState('all');
  const [sortBy, setSortBy] = useState('newest');
  const [publicPage, setPublicPage] = useState(1);

  // Debounce search input to prevent rapid API requests
  useEffect(() => {
    if (searchQuery.trim() === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPublicPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, debouncedSearch]);

  const loadDiscovery = useCallback(async (signal) => {
    const params = { status: 'pending', page: publicPage, limit: 10, sortBy };
    if (selectedCategory !== 'all') params.category = selectedCategory;
    if (selectedHostel !== 'all') params.dropHostel = selectedHostel;
    if (debouncedSearch) params.search = debouncedSearch;
    return (await axiosPrivate.get('/orders', { params, signal })).data;
  }, [axiosPrivate, publicPage, sortBy, selectedCategory, selectedHostel, debouncedSearch]);
  const { data: feed, loading: loadingPublicOrders, error: feedError, refresh: fetchPublicOrders } =
    useLiveQuery(loadDiscovery, activeTab === 'partner' && isOnline);
  const uniqueOrders = (rows) => [...new Map(rows.map((order) => [order._id, order])).values()];
  const orders = uniqueOrders(feed?.orders || []);
  const publicPagination = feed?.pagination || { page: 1, limit: 10, total: 0, totalPages: 1 };

  const loadHistory = useCallback(async (signal) => (await axiosPrivate.get('/orders/history', { signal })).data.orders, [axiosPrivate]);
  const { data: historyOrders = [], loading: historyLoading, error: historyError, refresh: fetchPersonalHistory } = useLiveQuery(loadHistory);
  const loadEarnings = useCallback(async (signal) => (await axiosPrivate.get('/transactions/earnings', { signal })).data, [axiosPrivate]);
  const { data: earnings, error: earningsError, refresh: refreshEarnings } = useLiveQuery(loadEarnings, activeTab === 'partner');

  useEffect(() => {
    const now = Date.now();
    const expiry = Math.min(...historyOrders.map((order) => Date.parse(order.otpExpiresAt)).filter((time) => time > now));
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(fetchPersonalHistory, expiry - now);
    return () => clearTimeout(timer);
  }, [historyOrders, fetchPersonalHistory]);

  useEffect(() => {
    if (!socket) return;
    const reconnect = () => { fetchPublicOrders(); fetchPersonalHistory(); refreshEarnings(); };
    const statusChanged = ({ status }) => {
      fetchPersonalHistory();
      if (status === 'delivered') refreshEarnings();
    };
    const handlers = {
      realtime_ready: reconnect, order_created: fetchPublicOrders, order_feed_changed: fetchPublicOrders,
      order_cancelled: fetchPublicOrders, order_status_change: statusChanged, order_otp_renewed: fetchPersonalHistory
    };
    for (const [event, handler] of Object.entries(handlers)) socket.on(event, handler);
    return () => { for (const [event, handler] of Object.entries(handlers)) socket.off(event, handler); };
  }, [socket, fetchPublicOrders, fetchPersonalHistory, refreshEarnings]);

  // Create Order handler
  const postWalletAction = async (url, data, headers = {}) => {
    const isForm = data instanceof FormData;
    const fields = isForm ? [...data].filter(([, value]) => typeof value === 'string') : data;
    const fingerprint = JSON.stringify(fields);
    const image = isForm ? data.get('image') : null;
    let intent = pendingWalletPosts.current.get(url);
    if (!intent || intent.fingerprint !== fingerprint || intent.image !== image) {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      intent = { key, fingerprint, image };
      pendingWalletPosts.current.set(url, intent);
    }

    const response = await axiosPrivate.post(url, data, {
      headers: { ...headers, 'Idempotency-Key': intent.key }
    });
    if (pendingWalletPosts.current.get(url) === intent) pendingWalletPosts.current.delete(url);
    return response;
  };

  const handleCreateOrder = async (formData) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const response = await postWalletAction('/orders', formData, { 'Content-Type': 'multipart/form-data' });
      setSuccessMsg(response.data.message);
      
      // Update wallet balance locally
      updateUserInfo((current) => ({ ...current, walletBalance: response.data.walletBalance }));
      setTxRefreshTrigger((prev) => prev + 1);
      fetchPersonalHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to place request.');
      throw err;
    }
  };

  // Accept Order handler
  const handleAcceptOrder = async (orderId) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const { data } = await axiosPrivate.put(`/orders/${orderId}/accept`);
      setSuccessMsg(data.message);
      fetchPublicOrders();
      fetchPersonalHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to accept delivery.');
    }
  };

  const handlePickupOrder = async (orderId) => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      await axiosPrivate.put(`/orders/${orderId}/pickup`);
      setSuccessMsg('Pickup confirmed. The requester has the delivery code.');
      fetchPersonalHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not confirm pickup.');
    }
  };

  // Complete Order with OTP handler
  const handleCompleteOrder = async (orderId) => {
    setErrorMsg('');
    setSuccessMsg('');
    const otp = otpInputs[orderId]?.trim();
    if (!/^\d{6}$/.test(otp || '')) {
      setErrorMsg('Enter the six-digit delivery code from the requester.');
      return;
    }

    try {
      const response = await axiosPrivate.put(`/orders/${orderId}/deliver`, { otp });
      setSuccessMsg(response.data.message);
      
      // Update wallet balance locally
      updateUserInfo((current) => ({
        ...current,
        walletBalance: response.data.walletBalance,
        totalDeliveries: response.data.totalDeliveries
      }));
      setTxRefreshTrigger((prev) => prev + 1);
      fetchPersonalHistory();
      refreshEarnings();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not confirm delivery. Check the code and try again.');
    }
  };

  // Cancel Order handler
  const handleCancelOrder = async (orderId) => {
    const isRequester = activePlaced.some((order) => order._id === orderId);
    if (!window.confirm(isRequester
      ? 'Cancel this request? The reserved reward will return to your simulated wallet.'
      : 'Release this delivery? Another partner will be able to accept it.')) return;

    setErrorMsg('');
    setSuccessMsg('');
    try {
      const { data } = await axiosPrivate.put(`/orders/${orderId}/cancel`);
      setSuccessMsg(data.message);
      
      if (data.walletBalance !== undefined) {
        updateUserInfo((current) => ({ ...current, walletBalance: data.walletBalance }));
      }
      
      setTxRefreshTrigger((prev) => prev + 1);
      fetchPublicOrders();
      fetchPersonalHistory();
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not update the request. Try again.');
    }
  };

  // Deposit funds handler
  const handleWalletDeposit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    if (!walletAmount || Number(walletAmount) <= 0) return;

    setSubmittingWallet(true);
    try {
      const response = await postWalletAction('/profile/wallet/deposit', { amount: walletAmount });
      setSuccessMsg(`Added ${formatRupees.format(walletAmount)} to your simulated wallet.`);
      updateUserInfo((current) => ({ ...current, walletBalance: response.data.walletBalance }));
      setWalletAmount('');
      setTxRefreshTrigger((prev) => prev + 1);
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Could not add simulated funds. Try again.');
    } finally {
      setSubmittingWallet(false);
    }
  };

  // Security Deposit handler (₹500 verified status upgrade)
  const handlePaySecurityDeposit = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const response = await postWalletAction('/profile/partner/verify', {});
      setSuccessMsg('Your verified partner badge is active. The refundable deposit is reserved.');
      updateUserInfo(response.data.user);
      setTxRefreshTrigger((prev) => prev + 1);
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to pay security deposit.');
    }
  };

  // Security Deposit Refund handler
  const handleRefundSecurityDeposit = async () => {
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const response = await postWalletAction('/profile/partner/refund', {});
      setSuccessMsg('Security deposit refunded and verification badge removed.');
      updateUserInfo(response.data.user);
      setTxRefreshTrigger((prev) => prev + 1);
    } catch (err) {
      setErrorMsg(err.response?.data?.message || 'Failed to refund deposit.');
    }
  };

  // Filter personal active runs vs completed histories
  const pastOrders = historyOrders.filter((o) => ['delivered', 'cancelled'].includes(o.status));
  const activeOrders = historyOrders.filter((o) => !['delivered', 'cancelled'].includes(o.status));
  const activePlaced = activeOrders.filter((o) => o.student?._id === user._id);
  const activeAccepted = activeOrders.filter((o) => o.partner?._id === user._id);

  // Check if any filters are actively applied
  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    selectedCategory !== 'all' ||
    selectedHostel !== 'all' ||
    sortBy !== 'newest';
  const searchPending = searchQuery.trim() !== debouncedSearch;

  // Handlers for discovery toolbar with automatic page reset to 1
  const handleCategoryChange = (cat) => {
    setSelectedCategory(cat);
    setPublicPage(1);
  };

  const handleHostelChange = (hostel) => {
    setSelectedHostel(hostel);
    setPublicPage(1);
  };

  const handleSortChange = (sort) => {
    setSortBy(sort);
    setPublicPage(1);
  };

  const handleSearchChange = (query) => {
    setSearchQuery(query);
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setDebouncedSearch('');
    setSelectedCategory('all');
    setSelectedHostel('all');
    setSortBy('newest');
    setPublicPage(1);
  };

  const handlePublicPageChange = (newPage) => {
    if (newPage < 1 || newPage > publicPagination.totalPages) return;
    if (newPage === publicPage) fetchPublicOrders();
    else setPublicPage(newPage);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-300 font-sans flex flex-col">
      {/* Navbar */}
      <header className="sticky top-0 z-40 bg-white/70 dark:bg-slate-950/70 backdrop-blur-md border-b border-slate-200/50 dark:border-slate-800/50">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-lg">
              <MdOutlineDeliveryDining className="text-2xl" />
            </div>
            <span className="font-extrabold text-base sm:text-xl font-display tracking-tight text-slate-900 dark:text-white">
              Gate<span className="text-indigo-600 dark:text-indigo-400">2</span>Hostel
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {user?.role === 'admin' && (
              <Link
                to="/admin"
                className="px-3 py-2 rounded-xl bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/40 dark:hover:bg-purple-900/50 text-purple-700 dark:text-purple-300 border border-purple-200/50 dark:border-purple-800/40 text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm"
              >
                <FiShield /> Admin
              </Link>
            )}
            <NotificationInbox />
            <button
              onClick={toggleTheme}
              aria-label={darkMode ? "Use light theme" : "Use dark theme"}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 text-slate-700 dark:text-slate-200 transition-all"
            >
              {darkMode ? <FiSun /> : <FiMoon />}
            </button>
            <button
              onClick={() => logout().catch(() => setErrorMsg('Could not sign out. Please try again.'))}
              className="p-2 rounded-xl bg-red-50 hover:bg-red-100 dark:bg-red-950/20 text-red-700 dark:text-red-300 hover:text-red-800 transition-all flex items-center gap-1 text-xs font-bold"
            >
              <FiLogOut /> <span className="sr-only sm:not-sr-only">Sign out</span>
            </button>
          </div>
        </div>
        <nav aria-label="Dashboard navigation" className="mx-auto flex max-w-7xl flex-wrap gap-x-1 gap-y-1 px-3 py-2 text-sm font-semibold text-slate-700 dark:text-slate-300 sm:px-6">
          <a href="#dashboard" className="rounded-lg px-2 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950">Dashboard</a>
          <a href="#orders" className="rounded-lg px-2 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950">Orders</a>
          <a href="#wallet" className="rounded-lg px-2 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950">Wallet</a>
          <Link to="/profile" className="rounded-lg px-2 py-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950">Profile</Link>
        </nav>
      </header>

      {/* Main Dashboard Body */}
      <main id="dashboard" tabIndex={-1} className="scroll-mt-40 flex-grow max-w-7xl mx-auto px-3 sm:px-6 py-5 sm:py-8 w-full grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
        <h1 className="text-2xl sm:text-3xl font-bold lg:col-span-12">Dashboard</h1>
        
        {/* Alerts Console */}
        {errorMsg && (
          <div role="alert" className="lg:col-span-12 flex items-center gap-2 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-400 p-4 rounded-2xl border border-red-200/50 dark:border-red-900/30 text-sm">
            <FiAlertCircle className="text-lg flex-shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {successMsg && (
          <div role="status" className="lg:col-span-12 flex items-center gap-2 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 p-4 rounded-2xl border border-emerald-200/50 dark:border-emerald-900/30 text-sm">
            <FiCheckCircle className="text-lg flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Feeds and Workspace Right Panel */}
        <section id="orders" tabIndex={-1} className="scroll-mt-40 min-w-0 lg:col-span-8 space-y-4">

          {/* Tab selectors */}
          <div role="group" aria-label="Dashboard mode" className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button" aria-pressed={activeTab === 'student'} onClick={() => setActiveTab('student')}
              className={`rounded-lg px-2 py-2.5 text-sm font-semibold ${
                activeTab === 'student'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              Student mode
            </button>
            <button
              type="button" aria-pressed={activeTab === 'partner'} onClick={() => setActiveTab('partner')}
              className={`rounded-lg px-2 py-2.5 text-sm font-semibold ${
                activeTab === 'partner'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-700 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              Partner mode
            </button>
          </div>

          {/* Student Mode Workspace */}
          {activeTab === 'student' && (
            <div className="space-y-6">
              
              {/* Order creation controller */}
              <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-extrabold text-slate-800 dark:text-white">Request a Delivery</h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Get food, parcels, or medications brought to your hostel block.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs flex items-center gap-1 shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 transition-all hover:-translate-y-0.5"
                >
                  <FiPlus /> New Request
                </button>
              </div>

              {/* Active requested orders */}
              <div className="space-y-4">
                <h3 className="font-extrabold text-base text-slate-800 dark:text-white flex items-center gap-2">
                  <FiActivity className="text-indigo-700 dark:text-indigo-400 " /> Active Requests
                </h3>
                {historyError ? (
                  <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Could not load your orders. <button type="button" className="underline" onClick={fetchPersonalHistory}>Retry</button></p>
                ) : historyLoading && !historyOrders.length ? <p role="status" className="text-sm">Loading your orders...</p> : activePlaced.length === 0 ? (
                  <div className="p-8 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-slate-600 dark:text-slate-400">
                    <p className="text-xs">No active requests yet. Start with a new delivery request.</p>
                  </div>
                ) : (
                  <div className="grid sm:grid-cols-2 gap-4">
                    {activePlaced.map((ord) => (
                      <div key={ord._id} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 shadow-md space-y-4">
                        <div className="flex justify-between items-start">
                          <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 text-[10px] font-bold uppercase tracking-wider">
                            {ord.category}
                          </span>
                          <span className="font-extrabold text-indigo-700 dark:text-indigo-400 text-sm">₹{ord.rewardAmount} Reward</span>
                        </div>

                        <div>
                          <h4 className="font-bold text-sm text-slate-800 dark:text-white">{ord.itemName}</h4>
                          <div className="mt-2 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                            <p className="flex items-center gap-1"><FiMapPin className="text-[10px]" /> Pickup: {ord.pickupLocation}</p>
                            <p className="flex items-center gap-1"><FiClock className="text-[10px]" /> Deliver To: {ord.dropHostel}</p>
                          </div>
                        </div>

                        {/* Status progression check */}
                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col gap-2">
                          <div className="flex justify-between items-center text-xs">
                            <span className="font-bold text-slate-600 dark:text-slate-400">Status:</span>
                            <span className={`px-2 py-0.5 rounded-md font-bold uppercase text-[9px] ${
                              ord.status === 'accepted' ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' : 'bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200'
                            }`}>
                              {ord.status.replace('_', ' ')}
                            </span>
                          </div>

                          {ord.status === 'picked_up' && (
                            <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-100/50 dark:border-indigo-900/30 text-xs">
                              <p className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-widest mb-1">Verification Code</p>
                              <div className="flex items-center justify-between">
                                {ord.otp && Date.parse(ord.otpExpiresAt) > Date.now() ? (
                                  <>
                                    <span className="font-mono text-base font-bold text-indigo-700 dark:text-indigo-300 select-all tracking-widest">{ord.otp}</span>
                                    <span className="text-[9px] text-slate-400">Share this code upon delivery</span>
                                  </>
                                ) : <span>Open the order to check or renew the code.</span>}
                              </div>
                            </div>
                          )}

                          <Link
                            to={`/order/${ord._id}`}
                            className="w-full py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1"
                          >
                            <FiEye /> View Order & Chat
                          </Link>

                          {ord.status !== 'picked_up' && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(ord._id)}
                              className="w-full py-1.5 bg-red-50 hover:bg-red-100 dark:bg-red-950/20 text-red-700 hover:text-red-500 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1"
                            >
                              <FiXCircle /> Cancel Request
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Partner Mode Workspace */}
          {activeTab === 'partner' && (
            <div className="space-y-6">
              <section aria-labelledby="partner-earnings" className="rounded-2xl border border-slate-200/50 bg-white p-4 shadow-sm dark:border-slate-800/50 dark:bg-slate-900 sm:p-6">
                <h2 id="partner-earnings" className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                  <FiCreditCard aria-hidden="true" className="text-indigo-700 dark:text-indigo-300" /> Simulated delivery earnings
                </h2>
                {earningsError ? (
                  <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-300">Could not load earnings. <button type="button" onClick={refreshEarnings} className="underline">Retry</button></p>
                ) : !earnings ? (
                  <p role="status" className="mt-2 text-sm text-slate-600 dark:text-slate-400">Loading earnings…</p>
                ) : earnings.count === 0 ? (
                  <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">No delivery rewards credited yet.</p>
                ) : (
                  <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <p className="text-2xl font-bold tabular-nums text-indigo-700 dark:text-indigo-300">{formatRupees.format(earnings.total)}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-400">All time · {earnings.count} credited {earnings.count === 1 ? 'reward' : 'rewards'}</p>
                  </div>
                )}
              </section>
              
              {/* Online/Offline Coordinator toggles */}
              <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
                    Delivery availability
                    <span className={`h-2.5 w-2.5 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-slate-400'}`}></span>
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {isOnline ? 'You’re browsing live campus requests.' : 'You’re offline. Go online to browse and accept campus requests.'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={isOnline}
                  onClick={() => setIsOnline(!isOnline)}
                  className={`px-5 py-2.5 font-bold rounded-xl text-xs transition-all shadow-md ${
                    isOnline 
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/10'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                  }`}
                >
                  {isOnline ? 'Go Offline' : 'Go Online'}
                </button>
              </div>

              {/* Ongoing runs */}
              {historyError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Could not load your deliveries. <button type="button" className="underline" onClick={fetchPersonalHistory}>Retry</button></p>}
              {historyLoading && !historyOrders.length && <p role="status" className="text-sm">Loading your deliveries...</p>}
              {activeAccepted.length > 0 && (
                <div className="space-y-4">
                  <h3 className="font-extrabold text-base text-slate-800 dark:text-white flex items-center gap-2">
                    <FiActivity className="text-amber-700 dark:text-amber-400" /> Ongoing Deliveries ({activeAccepted.length})
                  </h3>
                  <div className="grid sm:grid-cols-2 gap-4">
                    {activeAccepted.map((ord) => (
                      <div key={ord._id} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 shadow-md space-y-4">
                        <div className="flex justify-between items-start">
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-400 text-[10px] font-bold uppercase tracking-wider">
                            {ord.category}
                          </span>
                          <span className="font-extrabold text-indigo-700 dark:text-indigo-400 text-sm">₹{ord.rewardAmount} Reward</span>
                        </div>

                        <div>
                          <h4 className="font-bold text-sm text-slate-800 dark:text-white">{ord.itemName}</h4>
                          <div className="mt-2 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                            <p className="flex items-center gap-1"><FiMapPin className="text-[10px]" /> Pickup: {ord.pickupLocation}</p>
                            <p className="flex items-center gap-1"><FiClock className="text-[10px]" /> Deliver To: {ord.dropHostel}</p>
                            <p className="mt-1 pt-1 border-t border-slate-100 dark:border-slate-800 font-semibold text-[10px] text-slate-700 dark:text-slate-200">
                              Student Contact: {ord.student?.name} ({ord.student?.phone})
                            </p>
                          </div>
                        </div>

                        {/* Verification OTP console */}
                        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                          {ord.status === 'accepted' && (
                            <button
                              type="button"
                              onClick={() => handlePickupOrder(ord._id)}
                              className="w-full px-4 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs transition-colors"
                            >
                              Confirm Pickup
                            </button>
                          )}
                          {ord.status === 'picked_up' && (
                            Date.parse(ord.otpExpiresAt) <= Date.now() || ord.otpAttempts >= 5 ? (
                              <p className="text-xs text-slate-500">Check the order for the delivery code status.</p>
                            ) : (
                              <>
                                <label className="block text-[9px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-widest">
                                  Enter Student's Verification OTP
                                </label>
                                <div className="flex gap-2">
                                  <input
                                    type="text" aria-label="Delivery code from the requester" autoComplete="one-time-code"
                                    inputMode="numeric"
                                    maxLength={6}
                                    placeholder="6-digit OTP"
                                    value={otpInputs[ord._id] || ''}
                                    onChange={(e) => setOtpInputs({ ...otpInputs, [ord._id]: e.target.value })}
                                    className="flex-grow px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-750 rounded-xl text-xs font-mono tracking-widest focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleCompleteOrder(ord._id)}
                                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition-colors"
                                  >
                                    Verify
                                  </button>
                                </div>
                              </>
                            )
                          )}

                          <Link
                            to={`/order/${ord._id}`}
                            className="w-full py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1"
                          >
                            <FiEye /> View Order & Chat
                          </Link>

                          {ord.status === 'accepted' && (
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(ord._id)}
                              className="w-full py-1 bg-red-50 hover:bg-red-100 dark:bg-red-950/10 text-red-700 hover:text-red-500 rounded-lg text-[10px] font-bold transition-all"
                            >
                              Cancel Delivery Run
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!isOnline ? (
                <div className="p-12 border border-dashed border-slate-200 dark:border-slate-800 rounded-3xl text-center text-slate-600 dark:text-slate-400">
                  <FiBriefcase className="text-3xl mx-auto mb-3 text-slate-400" />
                  <h4 className="font-bold text-sm">Offline</h4>
                  <p className="text-xs mt-1">Go online to discover new requests.</p>
                </div>
              ) : (
                <div className="space-y-6">
                  
                  {/* Public Feed Orders */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="font-extrabold text-base text-slate-800 dark:text-white flex items-center gap-2">
                        <FiTrendingUp className="text-indigo-700 dark:text-indigo-400" /> Available requests
                      </h3>
                    </div>

                    {/* Discovery & Filter Toolbar */}
                    <OrderDiscoveryToolbar
                      searchQuery={searchQuery}
                      onSearchChange={handleSearchChange}
                      selectedCategory={selectedCategory}
                      onCategoryChange={handleCategoryChange}
                      selectedHostel={selectedHostel}
                      onHostelChange={handleHostelChange}
                      sortBy={sortBy}
                      onSortChange={handleSortChange}
                      onResetFilters={handleResetFilters}
                      hasActiveFilters={hasActiveFilters}
                      totalOrdersCount={publicPagination.total}
                    />
                    
                    {feedError ? (
                      <div role="alert" className="text-sm text-rose-700 dark:text-rose-300">Could not load requests. <button type="button" className="underline" onClick={fetchPublicOrders}>Retry</button></div>
                    ) : searchPending || (loadingPublicOrders && !feed) ? (
                      /* Skeleton Loading Cards */
                      <div className="grid sm:grid-cols-2 gap-4">
                        {[1, 2, 3, 4].map((n) => (
                          <div
                            key={n}
                            className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 shadow-md space-y-4 animate-pulse"
                          >
                            <div className="flex justify-between items-start">
                              <div className="w-20 h-4 bg-slate-200 dark:bg-slate-800 rounded-full" />
                              <div className="w-16 h-4 bg-slate-200 dark:bg-slate-800 rounded-full" />
                            </div>
                            <div className="w-3/4 h-5 bg-slate-200 dark:bg-slate-800 rounded-lg" />
                            <div className="space-y-2">
                              <div className="w-1/2 h-3 bg-slate-100 dark:bg-slate-800/60 rounded" />
                              <div className="w-2/3 h-3 bg-slate-100 dark:bg-slate-800/60 rounded" />
                            </div>
                            <div className="flex gap-2 pt-2">
                              <div className="w-10 h-8 bg-slate-100 dark:bg-slate-800 rounded-xl" />
                              <div className="flex-grow h-8 bg-slate-200 dark:bg-slate-800 rounded-xl" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : orders.length === 0 && !hasActiveFilters ? (
                      /* Empty State Case A: No pending orders on campus */
                      <div className="p-8 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-slate-600 dark:text-slate-400">
                        <p className="text-xs">No pending requests available on campus right now. Check back soon!</p>
                      </div>
                    ) : orders.length === 0 ? (
                      /* Empty State Case B: Orders exist, but none match filters */
                      <div className="p-8 rounded-3xl border border-dashed border-slate-200 dark:border-slate-800 text-center space-y-3">
                        <div className="w-10 h-10 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center text-lg mx-auto">
                          <FiSearch />
                        </div>
                        <div>
                          <h4 className="font-bold text-sm text-slate-800 dark:text-white">No matching requests found</h4>
                          <p className="text-xs text-slate-400 mt-1">
                            No pending orders match your active search and filter criteria.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleResetFilters}
                          className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5"
                        >
                          <FiRotateCcw className="text-[11px]" /> Clear All Filters
                        </button>
                      </div>
                    ) : (
                      /* Filtered Order Grid */
                      <div className="grid sm:grid-cols-2 gap-4">
                        {orders.map((ord) => (
                          <div key={ord._id} className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/60 shadow-md flex flex-col justify-between space-y-4 hover:border-indigo-500/20 transition-all">
                            <div>
                              <div className="flex justify-between items-start">
                                <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-400 text-[10px] font-bold uppercase tracking-wider">
                                  {ord.category}
                                </span>
                                <span className="font-extrabold text-indigo-700 dark:text-indigo-400 text-sm">₹{ord.rewardAmount} Reward</span>
                              </div>

                              <Link to={`/order/${ord._id}`} className="hover:underline">
                                <h4 className="font-bold text-sm text-slate-800 dark:text-white mt-3 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors">{ord.itemName}</h4>
                              </Link>
                              
                              <div className="mt-2 space-y-1 text-xs text-slate-500 dark:text-slate-400">
                                <p className="flex items-center gap-1"><FiMapPin className="text-[10px]" /> Pickup: {ord.pickupLocation}</p>
                                <p className="flex items-center gap-1"><FiClock className="text-[10px]" /> Drop: {ord.dropHostel}</p>
                              </div>
                            </div>

                            <div className="flex gap-2">
                              <Link
                                to={`/order/${ord._id}`}
                                className="py-2 px-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-xs transition-all flex items-center justify-center"
                                title="View Details & Location"
                              >
                                <FiEye />
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleAcceptOrder(ord._id)}
                                className="flex-grow py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md shadow-indigo-600/5 transition-all flex items-center justify-center gap-1"
                              >
                                <MdOutlineDeliveryDining className="text-base" /> Accept Delivery
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Public Orders Pagination Controls */}
                    {publicPagination.totalPages > 1 && (
                      <div className="flex items-center justify-between pt-4 border-t border-slate-200/60 dark:border-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
                        <div>
                          Page <span className="font-bold text-slate-700 dark:text-slate-300">{publicPagination.page}</span> of{' '}
                          <span className="font-bold text-slate-700 dark:text-slate-300">{publicPagination.totalPages}</span>
                          <span className="ml-2 text-slate-400">({publicPagination.total} total requests)</span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handlePublicPageChange(publicPagination.page - 1)}
                            disabled={publicPagination.page <= 1 || loadingPublicOrders}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                          >
                            <FiChevronLeft className="w-3.5 h-3.5" />
                            <span>Previous</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePublicPageChange(publicPagination.page + 1)}
                            disabled={publicPagination.page >= publicPagination.totalPages || loadingPublicOrders}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                          >
                            <span>Next</span>
                            <FiChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                </div>
              )}
            </div>
          )}


          {/* Past Order Delivery History Logs */}
          <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm space-y-4">
            <div>
              <h4 className="font-extrabold text-slate-800 dark:text-white">Past Delivery Orders</h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Record of completed and cancelled campus delivery requests
              </p>
            </div>
            {pastOrders.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">No completed or cancelled orders on record.</p>
            ) : (
              <div tabIndex={0} role="region" aria-label="Past orders table" className="overflow-x-auto">
                <table className="w-full min-w-[25rem] text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 uppercase text-[10px] tracking-wider">
                      <th className="py-2.5 font-bold">Item</th>
                      <th className="py-2.5 font-bold">Type</th>
                      <th className="py-2.5 font-bold">Reward</th>
                      <th className="py-2.5 font-bold">Status</th>
                      <th className="py-2.5 font-bold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pastOrders.map((ord) => (
                      <tr key={ord._id} className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50/50 dark:hover:bg-slate-800/50 transition-colors">
                        <td className="py-3 font-semibold text-slate-800 dark:text-slate-200">
                          <Link to={`/order/${ord._id}`} className="hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline">
                            {ord.itemName}
                          </Link>
                        </td>
                        <td className="py-3 text-slate-500 capitalize">{ord.category}</td>
                        <td className="py-3 font-bold text-slate-700 dark:text-slate-350">₹{ord.rewardAmount}</td>
                        <td className="py-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                            ord.status === 'delivered'
                              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400'
                              : 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-400'
                          }`}>
                            {ord.status}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <Link
                            to={`/order/${ord._id}`}
                            className="text-indigo-600 dark:text-indigo-400 hover:underline font-bold text-[11px] inline-flex items-center gap-1"
                          >
                            Details →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </section>
        {/* Profile Card & Wallet Left Panel */}
        <section className="min-w-0 lg:col-span-4 space-y-4">

          {/* User Profile Info Card */}
          <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm relative overflow-hidden">
            <div className="flex items-center gap-4">
              <img
                src={user?.profilePhoto || `https://api.dicebear.com/7.x/initials/svg?seed=${user?.name || 'User'}`}
                alt="Profile"
                className="w-12 h-12 shrink-0 rounded-2xl object-cover border border-slate-200 dark:border-slate-800"
              />
              <div>
                <h3 className="font-extrabold text-slate-800 dark:text-white text-lg flex items-center gap-1.5">
                  {user?.name}
                  {activeTab === "partner" && user?.isVerifiedPartner && (
                    <span className="p-0.5 rounded-full bg-amber-500 text-white text-[10px] title-badge" title="Verified Gold Partner">
                      <FiAward />
                    </span>
                  )}
                </h3>
                <p className="break-all text-sm text-slate-600 dark:text-slate-400">{user?.email}</p>
                <div className="mt-1 flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-400 text-[10px] font-bold uppercase tracking-wider">
                    {user?.role}
                  </span>
                  {activeTab === 'partner' && user?.statusBadge === 'trusted' && (
                    <span className="px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-400 text-[10px] font-bold uppercase tracking-wider">
                      Trusted Partner
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Micro Stats Grid */}
            <div className="grid grid-cols-3 gap-3 mt-6 pt-6 border-t border-slate-200/50 dark:border-slate-800/50 text-center">
              <div>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Deliveries</p>
                <p className="text-base font-black text-indigo-700 dark:text-indigo-400">{user?.totalDeliveries || 0}</p>
              </div>
              <div>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Rating</p>
                <p className="text-base font-black text-indigo-700 dark:text-indigo-400">{user?.totalReviews > 0 ? user.averageRating.toFixed(1) : 'No reviews'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-600 dark:text-slate-400 font-medium">Completion</p>
                <p className="text-base font-bold text-indigo-700 dark:text-indigo-300">{user?.totalDeliveries > 0 || (user?.completionRate >= 0 && user.completionRate < 100) ? user.completionRate + "%" : "No data"}</p>
              </div>
            </div>
          </div>

          {/* Double-Ledger Wallet Balance Panel */}
          <div id="wallet" tabIndex={-1} className="scroll-mt-40 p-4 sm:p-6 rounded-2xl bg-gradient-to-br from-indigo-900 to-indigo-950 text-white border border-indigo-900/30 shadow-sm space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-xs font-bold text-indigo-200 uppercase tracking-widest">Simulated wallet</span>
              <FiCreditCard className="text-xl text-indigo-300" />
            </div>
            <h2 className="text-3xl font-black font-display tracking-tight flex items-baseline">
              ₹{user?.walletBalance || 0}
            </h2>

            <p className="text-sm text-indigo-200">Top-ups and rewards use simulated funds.</p>
            <a href="#transactions" className="inline-block text-sm font-semibold text-white underline underline-offset-4">View transactions</a>
            {/* Quick Wallet deposit simulator */}
            <form onSubmit={handleWalletDeposit} className="pt-2 flex gap-2">
              <div className="relative min-w-0 flex-grow">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-indigo-300 pointer-events-none">
                  ₹
                </span>
                <input
                  type="number"
                  aria-label="Simulated top-up amount in rupees"
                  required
                  min="0.01"
                  max="10000"
                  step="0.01"
                  placeholder="500"
                  value={walletAmount}
                  onChange={(e) => setWalletAmount(e.target.value)}
                  className="w-full pl-7 pr-3 py-2 bg-white/10 border border-white/20 rounded-xl text-white placeholder-indigo-300 focus:outline-none focus:ring-2 focus:ring-white/20 text-xs font-medium"
                />
              </div>
              <button
                type="submit"
                disabled={submittingWallet}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-indigo-900 font-bold rounded-xl text-xs transition-colors flex-shrink-0"
              >
                {submittingWallet ? 'Adding...' : 'Simulate top-up'}
              </button>
            </form>
          </div>

          {/* Optional delivery partner verification */}
          {activeTab === "partner" && <div className="p-4 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/50 dark:border-slate-800/50 shadow-sm space-y-4">
            <h4 className="font-bold text-sm text-slate-800 dark:text-white flex items-center gap-1.5">
              <FiShield className="text-indigo-600 dark:text-indigo-400" /> Partner verification
            </h4>

            {user?.isVerifiedPartner ? (
              <div className="space-y-3">
                <div className="p-3 bg-emerald-500/10 rounded-xl border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2">
                  <FiCheckCircle className="text-lg flex-shrink-0" />
                  <span>Your verified partner badge is active.</span>
                </div>
                <button
                  type="button"
                  onClick={handleRefundSecurityDeposit}
                  className="w-full py-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold rounded-xl text-xs transition-all"
                >
                  Refund ₹500 Security Deposit
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Get an optional verified partner badge by reserving a refundable ₹500 deposit from your simulated wallet.
                </p>
                <button
                  type="button"
                  onClick={handlePaySecurityDeposit}
                  className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 transition-all flex items-center justify-center gap-1"
                >
                  Pay ₹500 Deposit & Verify
                </button>
              </div>
            )}
          </div>}
        </section>

        <div className="min-w-0 lg:col-span-12"><TransactionHistory refreshTrigger={txRefreshTrigger} /></div>
      </main>

      {/* Creation modal injection */}
      <CreateOrderModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onCreateSuccess={handleCreateOrder}
        walletBalance={user?.walletBalance || 0}
      />
    </div>
  );
};
export default Dashboard;
