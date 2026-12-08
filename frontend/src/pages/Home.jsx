import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useTheme } from '../contexts/appContexts';
import { FiSun, FiMoon, FiArrowRight, FiShield } from 'react-icons/fi';
import { MdOutlineDeliveryDining, MdFastfood, MdLocalPharmacy, MdCardGiftcard } from 'react-icons/md';

export const Home = () => {
  const { user } = useAuth();
  const { darkMode, toggleTheme } = useTheme();

  const categories = [
    { name: 'Food Delivery', icon: <MdFastfood />, desc: 'Pick up Zomato, Swiggy or restaurant deliveries such as KFC from 1A Gate.' },
    { name: 'Courier Parcels', icon: <MdCardGiftcard />, desc: 'Collect a DTDC courier or similar parcel arranged for pickup at 1A Gate.' },
    { name: 'Medicines', icon: <MdLocalPharmacy />, desc: 'Collect medicine deliveries from nearby pharmacies at the agreed pickup point.' },
    { name: 'Daily Essentials', icon: <MdOutlineDeliveryDining />, desc: 'Pick up Blinkit or Zepto orders and other essentials delivered to 1A Gate.' }
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 transition-colors duration-300 relative overflow-hidden flex flex-col font-sans">
      
      {/* Dynamic Gradients */}
      <div className="absolute top-[-30%] left-[-20%] w-[800px] h-[800px] rounded-full bg-indigo-500/10 dark:bg-indigo-500/5 blur-3xl" />
      <div className="absolute bottom-[-30%] right-[-20%] w-[800px] h-[800px] rounded-full bg-purple-500/10 dark:bg-purple-500/5 blur-3xl" />

      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/60 dark:bg-slate-950/60 backdrop-blur-md border-b border-slate-200/50 dark:border-slate-800/50 transition-all duration-300">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap gap-2 items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 flex items-center justify-center text-white shadow-lg shadow-indigo-600/20">
              <MdOutlineDeliveryDining className="text-2xl" />
            </div>
            <span className="font-extrabold text-xl font-display tracking-tight text-slate-900 dark:text-white">
              Gate<span className="text-indigo-600 dark:text-indigo-400">2</span>Hostel
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-4">
            <button
              onClick={toggleTheme}
              aria-label={darkMode ? "Use light theme" : "Use dark theme"}
              className="p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-all"
            >
              {darkMode ? <FiSun /> : <FiMoon />}
            </button>

            {user ? (
              <Link
                to="/dashboard"
                className="px-2.5 sm:px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold shadow-lg shadow-indigo-600/15 transition-all text-sm"
              >
                Go to Dashboard
              </Link>
            ) : (
              <div className="flex items-center gap-1 sm:gap-3">
                <Link
                  to="/login"
                  className="px-2 sm:px-4 py-2.5 text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 font-semibold text-sm transition-all"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-semibold shadow-lg shadow-indigo-600/15 hover:-translate-y-0.5 transition-all text-sm"
                >
                  Sign Up
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Hero */}
      <main className="flex-grow flex items-center max-w-7xl mx-auto px-6 py-12 lg:py-24 relative z-10 w-full">
        <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-center w-full">
          <div className="lg:col-span-7 min-w-0 space-y-6 text-left">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-xs font-semibold uppercase tracking-wider">
              <FiShield /> Exclusively for VIT Vellore Students
            </div>
            
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black font-display text-slate-900 dark:text-white leading-[1.1] tracking-tight">
              Get Anything Delivered. <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-indigo-600 to-purple-600 dark:from-indigo-400 dark:to-purple-400">
                By Students, For Students.
              </span>
            </h1>

            <p className="text-slate-600 dark:text-slate-400 text-base sm:text-lg leading-relaxed max-w-xl">
              Request a pickup for food, parcels or daily essentials from 1A Gate to your hostel. A fellow VITian can bring it to you on the way back.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-start gap-3">
              <Link
                to={user ? "/dashboard" : "/login"}
                className="w-full sm:w-auto px-8 py-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-bold shadow-xl shadow-indigo-600/20 hover:shadow-indigo-600/30 hover:-translate-y-0.5 transition-all flex items-center justify-center gap-2 group text-base"
              >
                Place a Request <FiArrowRight className="group-hover:translate-x-1 transition-transform" />
              </Link>
              <Link
                to={user ? "/dashboard" : "/register"}
                className="w-full sm:w-auto px-8 py-4 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-850 rounded-2xl font-bold hover:shadow-lg transition-all text-base flex items-center justify-center"
              >
                Become a delivery partner
              </Link>
            </div>

            <p className="max-w-xl border-t border-slate-200 pt-5 text-sm leading-relaxed text-slate-600 dark:border-slate-800 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-white">Heading back from 1A Gate?</strong> Pick up a request on the way and earn a small reward.
              <span className="mt-1 block text-xs">Wallet rewards are simulated.</span>
            </p>
          </div>

          <div className="lg:col-span-5 relative min-w-0">
            {/* Startup Mockup Graphic card */}
            <div className="w-full p-4 sm:p-6 rounded-3xl bg-white/70 dark:bg-slate-900/60 backdrop-blur-xl border border-slate-200/50 dark:border-slate-800/50 shadow-2xl space-y-6">
              <div className="flex items-center justify-between pb-4 border-b border-slate-200/50 dark:border-slate-800/50">
                <h2 className="text-xs font-bold text-slate-600 dark:text-slate-300 uppercase tracking-widest">Example delivery requests</h2>
              </div>
              
              {/* Request 1 */}
              <div className="p-4 rounded-2xl bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100/50 dark:border-indigo-900/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold uppercase tracking-wider">Restaurant Food</span>
                  <span className="font-extrabold text-indigo-600 dark:text-indigo-400 text-sm">₹30 Reward</span>
                </div>
                <h3 className="font-bold text-slate-800 dark:text-white text-sm">Zomato Order</h3>
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>From: 1A Gate</span>
                  <span>To: MH-Q Block</span>
                </div>
              </div>

              {/* Request 2 */}
              <div className="p-4 rounded-2xl bg-purple-50/50 dark:bg-purple-950/20 border border-purple-100/50 dark:border-purple-900/30 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 text-[10px] font-bold uppercase tracking-wider">Parcel</span>
                  <span className="font-extrabold text-purple-600 dark:text-purple-400 text-sm">₹25 Reward</span>
                </div>
                <h3 className="font-bold text-slate-800 dark:text-white text-sm">DTDC Courier</h3>
                <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>From: 1A Gate</span>
                  <span>To: LH-D Block</span>
                </div>
              </div>

            </div>
          </div>
        </div>
      </main>

      <section aria-labelledby="how-it-works" className="relative z-10 mx-auto w-full max-w-7xl px-6 pb-10 lg:pb-16">
        <h2 id="how-it-works" className="mb-5 text-2xl font-bold text-slate-900 dark:text-white">How It Works</h2>
        <ol className="grid gap-3 md:grid-cols-3">
          {[
            ['Post a request', 'Verify your VIT student email, then enter what to pick up, where to deliver it, and the simulated reward.'],
            ['Coordinate pickup', 'A delivery partner accepts your request. Use the order chat to agree on pickup and handoff.'],
            ['Confirm the handoff', 'Share the delivery code when the item arrives. The partner uses it to complete the order and receive the simulated reward.']
          ].map(([title, description], index) => (
            <li key={title} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <h3 className="font-bold text-slate-900 dark:text-white"><span aria-hidden="true" className="mr-2 text-indigo-700 dark:text-indigo-300">{index + 1}.</span>{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-400">{description}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Categories Grid */}
      <section className="bg-white dark:bg-slate-900/50 py-16 relative z-10 transition-colors">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center space-y-3 mb-12">
            <h2 className="text-3xl font-bold text-slate-800 dark:text-white">What students can request</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {categories.map((cat, idx) => (
              <div key={idx} className="p-6 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200/50 dark:border-slate-800/50 hover:border-indigo-500/30 dark:hover:border-indigo-500/20 hover:shadow-lg transition-all group">
                <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center text-2xl mb-4 group-hover:scale-110 transition-transform">
                  {cat.icon}
                </div>
                <h3 className="font-bold text-slate-800 dark:text-white mb-2">{cat.name}</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{cat.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-900 bg-slate-50 dark:bg-slate-950 py-8 text-center text-slate-500 dark:text-slate-400 text-xs">
        <p>© 2026 Gate2Hostel. Campus delivery for VIT Vellore.</p>
      </footer>
    </div>
  );
};
export default Home;
