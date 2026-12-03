import React, { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { FiMail, FiAlertCircle } from 'react-icons/fi';
import PasswordInput from '../components/common/PasswordInput';
import AuthLayout from '../layouts/AuthLayout';

const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();
const googleEnabled = Boolean(googleClientId?.endsWith('.apps.googleusercontent.com') && !/^(?:your|mock)[_-]/i.test(googleClientId));

export const Login = () => {
  const { login, loginWithGoogle } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const from = location.state?.from?.pathname || '/dashboard';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!email.trim().toLowerCase().endsWith('@vitstudent.ac.in')) {
      setError('Only VIT student emails ending with @vitstudent.ac.in are allowed.');
      return;
    }

    setSubmitting(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Login failed. Please check credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  // Google OAuth verification handler
  const handleGoogleSuccess = async (credentialResponse) => {
    setError('');
    setSubmitting(true);
    try {
      await loginWithGoogle(credentialResponse.credential);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Google Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout>
      <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md rounded-2xl border border-slate-200/50 dark:border-slate-800/50 p-4 sm:p-8 shadow-xl transition-all duration-300">
        <h1 className="text-2xl font-bold text-slate-800 dark:text-white mb-6">Sign in</h1>

        {error && (
          <div role="alert" className="flex items-center gap-2 bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 p-3 rounded-lg border border-red-200/50 dark:border-red-900/30 text-sm mb-5">
            <FiAlertCircle className="flex-shrink-0 text-base" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-sm font-semibold text-slate-700 dark:text-slate-200 mb-2">
              VIT Student Email
            </label>
            <div className="relative">
              <span className="absolute inset-y-0 left-0 pl-3 flex items-center text-slate-400 pointer-events-none">
                <FiMail />
              </span>
              <input
                id="login-email"
                name="email"
                autoComplete="username"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name.number@vitstudent.ac.in"
                className="auth-field pl-10"
              />
            </div>
          </div>

          <PasswordInput id="login-password" autoComplete="current-password" required
            value={password} onChange={(e) => setPassword(e.target.value)} />

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-600/50 text-white rounded-xl font-semibold shadow-lg shadow-indigo-600/10 hover:shadow-indigo-600/20 hover:-translate-y-0.5 transition-all duration-200 text-sm flex items-center justify-center gap-2"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        {googleEnabled && <div className="relative flex items-center justify-center my-6">
          <div className="border-t border-slate-200 dark:border-slate-800 w-full"></div>
          <span className="absolute bg-white dark:bg-slate-900 px-3 text-xs text-slate-400 font-medium">
            OR
          </span>
        </div>}

        <div className="flex flex-col gap-3 justify-center items-center">
          {/* Google OAuth Login Wrapper */}
          {googleEnabled && <div className="w-full flex justify-center">
            <GoogleOAuthProvider clientId={googleClientId}>
              <GoogleLogin
                onSuccess={handleGoogleSuccess}
                onError={() => setError('Google Sign In was unsuccessful.')}
                useOneTap
                theme="filled_blue"
                shape="circle"
                width="240"
              />
            </GoogleOAuthProvider>
          </div>}

        </div>

        <div className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-sm text-indigo-700 dark:text-indigo-300 underline underline-offset-4">
          <Link to="/forgot-password">Forgot password?</Link>
          <Link to="/resend-verification">Resend verification link</Link>
        </div>

        <p className="text-center text-slate-500 dark:text-slate-400 text-xs mt-6">
          Don't have an account?{' '}
          <Link to="/register" className="text-indigo-600 dark:text-indigo-400 hover:underline font-semibold">
            Sign Up
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
};
export default Login;
