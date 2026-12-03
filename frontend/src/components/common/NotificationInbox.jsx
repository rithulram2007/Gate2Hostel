import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiBell } from 'react-icons/fi';
import { useRealtime } from '../../contexts/RealtimeContext';
import { useAxiosPrivate } from '../../hooks/useAxiosPrivate';
import { useLiveQuery } from '../../hooks/useLiveQuery';

export default function NotificationInbox() {
  const socket = useRealtime();
  const api = useAxiosPrivate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);
  const [marking, setMarking] = useState(false);
  const load = useCallback(async (signal) => (await api.get('/notifications', { signal })).data, [api]);
  const { data, loading, error: failed, refresh } = useLiveQuery(load);

  useEffect(() => {
    if (!socket) return;
    socket.on('notifications_changed', refresh);
    socket.on('realtime_ready', refresh);
    return () => {
      socket.off('notifications_changed', refresh);
      socket.off('realtime_ready', refresh);
    };
  }, [socket, refresh]);

  const markRead = async () => {
    setError(false);
    setMarking(true);
    try { await api.put('/notifications/read'); refresh(); }
    catch { setError(true); }
    finally { setMarking(false); }
  };

  return (
    <div className="relative">
      <button type="button" aria-expanded={open} aria-label={`Notifications${data?.unreadCount ? `, ${data.unreadCount} unread` : ''}`}
        onClick={() => setOpen(!open)} className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-2 text-xs">
        <FiBell />{data?.unreadCount > 0 && <span>{data.unreadCount}</span>}
      </button>
      {open && (
        <section aria-label="Order notifications" className="absolute right-0 mt-2 w-64 max-w-[80vw] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 shadow-lg text-xs">
          <div className="flex justify-between items-center mb-2">
            <h2 className="font-bold">Notifications</h2>
            <button type="button" disabled={!data?.unreadCount || marking} onClick={markRead} className="text-indigo-600 dark:text-indigo-400 disabled:opacity-50">Mark all as read</button>
          </div>
          {(failed || error) && <p role="alert">{error ? 'Could not mark notifications as read.' : 'Could not load notifications.'} <button type="button" onClick={error ? markRead : refresh} className="underline">Retry</button></p>}
          {loading && !data && <p>Loading notifications...</p>}
          {data?.notifications.length === 0 && <p>No order notifications yet.</p>}
          <ul className="max-h-64 overflow-auto space-y-1">
            {data?.notifications.map((notice) => (
              <li key={notice._id} className={`rounded-lg p-2 ${notice.isRead ? '' : 'bg-indigo-50 dark:bg-indigo-950'}`}>
                {notice.order ? <Link to={`/order/${notice.order}`}><strong>{notice.title}</strong><br />{notice.message}</Link>
                  : <><strong>{notice.title}</strong><br />{notice.message}</>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
