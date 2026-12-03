import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../services/api';
import PasswordInput from '../components/common/PasswordInput';
import AuthLayout from '../layouts/AuthLayout';

const pages = {
  '/verify-email': ['Verify campus email', 'Verify and set password', true],
  '/reset-password': ['Reset password', 'Set new password', true],
  '/forgot-password': ['Forgot password?', 'Send reset link', false],
  '/resend-verification': ['Verify campus email', 'Send verification link', false]
};

export default function AccountRecovery() {
  const { pathname, hash } = useLocation();
  const [title, action, useToken] = pages[pathname];
  const [value, setValue] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const body = useToken ? { token: hash.slice(1), password: value } : { email: value };
      const { data } = await api.post('/auth' + pathname, body);
      setNotice(data.message);
      setValue('');
    } catch (err) {
      setError(err.response?.data?.message || 'Request failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-8 shadow-xl">
        <h1 className="text-xl font-bold text-slate-800 dark:text-white mb-4">{title}</h1>
        {notice && <p role="status" className="mb-4 text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        {error && <p role="alert" className="mb-4 text-sm text-red-600 dark:text-red-300">{error}</p>}
        <form key={pathname} onSubmit={submit} className="space-y-3">
          {useToken ? (
            <PasswordInput key={pathname} id="recovery-value" label="New password" hint="Use at least 12 characters."
              autoComplete="new-password" minLength={12} required value={value}
              onChange={(event) => setValue(event.target.value)} />
          ) : (
            <div>
              <label htmlFor="recovery-value" className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">VIT student email</label>
              <input id="recovery-value" name="email" type="email" autoComplete="email" required
                value={value} onChange={(event) => setValue(event.target.value)} className="auth-field" />
            </div>
          )}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-indigo-600 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {busy ? "Sending request..." : action}
          </button>
        </form>
        {useToken && <Link to={pathname === "/verify-email" ? "/resend-verification" : "/forgot-password"} className="mt-4 block text-sm text-indigo-700 underline dark:text-indigo-300">Request a new link</Link>}
        <Link to="/login" className="mt-4 inline-block text-sm text-indigo-600 dark:text-indigo-400">Back to sign in</Link>
      </div>
    </AuthLayout>
  );
}
