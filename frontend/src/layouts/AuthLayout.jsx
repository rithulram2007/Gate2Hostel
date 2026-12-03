import React from 'react';
import { Link } from 'react-router-dom';
import { FiMoon, FiSun } from 'react-icons/fi';
import { useTheme } from '../contexts/appContexts';
import { MdOutlineDeliveryDining } from 'react-icons/md';

const AuthLayout = ({ children }) => {
  const { darkMode, toggleTheme } = useTheme();
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4 transition-colors duration-300 relative overflow-hidden">
      {/* Premium Decorative Blob Gradients */}
      <div className="absolute -top-40 -left-40 w-96 h-96 rounded-full bg-indigo-500/10 dark:bg-indigo-500/5 blur-3xl" />
      <div className="absolute -bottom-40 -right-40 w-96 h-96 rounded-full bg-purple-500/10 dark:bg-purple-500/5 blur-3xl" />
      
      <main className="w-full max-w-md relative z-10">
        <div className="mb-2 flex justify-end">
          <button type="button" aria-label={darkMode ? "Use light theme" : "Use dark theme"} onClick={toggleTheme}
            className="grid size-10 place-items-center rounded-xl bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-200">
            {darkMode ? <FiSun aria-hidden="true" /> : <FiMoon aria-hidden="true" />}
          </button>
        </div>
        <Link to="/" aria-label="Gate2Hostel home" className="flex flex-col items-center mb-5 rounded-xl">
          <div className="w-14 h-14 rounded-2xl bg-indigo-600 dark:bg-indigo-500 flex items-center justify-center text-white shadow-xl shadow-indigo-500/20 mb-3">
            <MdOutlineDeliveryDining className="text-3xl" />
          </div>
          <span className="text-3xl font-extrabold tracking-tight font-display text-slate-900 dark:text-white">
            Gate<span className="text-indigo-600 dark:text-indigo-400">2</span>Hostel
          </span>
          <p className="text-slate-500 dark:text-slate-400 text-sm mt-1">
            Campus delivery for VIT Vellore
          </p>
        </Link>
        
        {children}
      </main>
    </div>
  );
};

export default AuthLayout;
