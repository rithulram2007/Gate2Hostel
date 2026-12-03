import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';

export function PageLoading({ message }) {
  return (
    <div role="status" className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
      <div aria-hidden="true" className="size-10 rounded-full border-4 border-indigo-200 border-t-indigo-600 motion-safe:animate-spin dark:border-indigo-950 dark:border-t-indigo-400" />
      <p className="mt-4 text-sm font-medium">{message}</p>
    </div>
  );
}

export const ProtectedRoute = ({ children, allowedRoles }) => {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <PageLoading message="Checking your session…" />;
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }

  return children;
};
export default ProtectedRoute;
