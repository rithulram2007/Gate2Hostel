import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { FiUser, FiMail, FiPhone, FiHome, FiAlertCircle } from 'react-icons/fi';
import AuthLayout from '../layouts/AuthLayout';

export const Register = () => {
  const { register } = useAuth();
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    hostel: 'MH', // Default Men's Hostel
    block: 'A',
    roomNumber: '',
    phone: ''
  });
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    // Check email domains
    if (!formData.email.trim().toLowerCase().endsWith('@vitstudent.ac.in')) {
      setError('Registration is restricted to @vitstudent.ac.in domains only.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await register(formData);
      setNotice(response.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Registration failed. Please check inputs.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md rounded-2xl border border-slate-200/50 dark:border-slate-800/50 p-4 sm:p-8 shadow-xl transition-all duration-300">
        <h1 className="text-2xl font-bold text-slate-800 dark:text-white mb-5">Create your account</h1>
        <p className="mb-5 text-sm text-slate-600 dark:text-slate-300">Use your VIT student email. We will send a link to verify your email and set your password.</p>

        {error && (
          <div role="alert" className="flex items-center gap-2 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 p-3 rounded-lg border border-red-200/50 dark:border-red-900/30 text-sm mb-5">
            <FiAlertCircle className="flex-shrink-0 text-base" />
            <span>{error}</span>
          </div>
        )}

        {notice && <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{notice}. Set your password from that link.</p>}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Name */}
          <div>
            <label htmlFor="register-name" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              Full Name
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 pointer-events-none">
                <FiUser />
              </span>
              <input
                type="text"
                id="register-name" name="name" autoComplete="name"
                required
                value={formData.name}
                onChange={handleChange}
                placeholder="Rahul Sharma"
                className="auth-field pl-10"
              />
            </div>
          </div>

          {/* Email */}
          <div>
            <label htmlFor="register-email" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              VIT student email
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 pointer-events-none">
                <FiMail />
              </span>
              <input
                type="email"
                id="register-email" name="email" autoComplete="email"
                required
                value={formData.email}
                onChange={handleChange}
                placeholder="rahul.sharma2023@vitstudent.ac.in"
                className="auth-field pl-10"
              />
            </div>
          </div>

          {/* Phone */}
          <div>
            <label htmlFor="register-phone" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              Phone Number
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 pointer-events-none">
                <FiPhone />
              </span>
              <input
                type="tel"
                id="register-phone" name="phone" autoComplete="tel"
                required
                value={formData.phone}
                onChange={handleChange}
                placeholder="9876543210"
                className="auth-field pl-10"
              />
            </div>
          </div>

          {/* Hostel Address Grid */}
          <div className="grid grid-cols-2 gap-3 [&>div:first-child]:col-span-2 sm:grid-cols-3 sm:[&>div:first-child]:col-span-1">
            <div>
              <label htmlFor="register-hostel" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Hostel
              </label>
              <select
                id="register-hostel" name="hostel"
                value={formData.hostel}
                onChange={handleChange}
                className="auth-field "
              >
                <option value="MH">Men's Hostel (MH)</option>
                <option value="LH">Ladies' Hostel (LH)</option>
              </select>
            </div>

            <div>
              <label htmlFor="register-block" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Block
              </label>
              <select
                id="register-block" name="block"
                value={formData.block}
                onChange={handleChange}
                className="auth-field "
              >
                {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L', 'M', 'N', 'P', 'Q', 'R', 'S', 'T'].map((blk) => (
                  <option key={blk} value={blk}>{blk} Block</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="register-roomNumber" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                Room number
              </label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-2.5 flex items-center text-slate-400 pointer-events-none">
                  <FiHome />
                </span>
                <input
                  type="text"
                  id="register-roomNumber" name="roomNumber"
                  required
                  value={formData.roomNumber}
                  onChange={handleChange}
                  placeholder="302"
                  className="auth-field pl-8"
                />
              </div>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/50 text-white rounded-xl font-semibold shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 hover:-translate-y-0.5 transition-all duration-200 text-xs flex items-center justify-center gap-2"
          >
            {submitting ? 'Creating Account...' : 'Sign Up'}
          </button>
        </form>

        <p className="text-center text-slate-500 dark:text-slate-400 text-xs mt-5">
          Already have an account?{' '}
          <Link to="/login" className="text-indigo-600 dark:text-indigo-400 hover:underline font-semibold">
            Sign In
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
};
export default Register;
