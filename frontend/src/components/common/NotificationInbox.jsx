import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiBell } from 'react-icons/fi';
import { useRealtime } from '../../contexts/appContexts';
import { useAxiosPrivate } from '../../hooks/useAxiosPrivate';
import { useLiveQuery } from '../../hooks/useLiveQuery';

export default function NotificationInbox() {
  const socket = useRealtime();
  const api = useAxiosPrivate();
  const button = useRef(null);
  const panelId = useId();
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
    <div className="sm:relative" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        button.current?.focus();
      }
    }}>
      <button ref={button} type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} aria-label={`Notifications${data?.unreadCount ? `, ${data.unreadCount} unread` : ''}`}
        onClick={() => setOpen(!open)} className="flex min-h-9 items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 px-2.5 text-sm">
        <FiBell aria-hidden="true" />{data?.unreadCount > 0 && <span className="rounded-full bg-indigo-600 px-1.5 text-xs font-bold text-white">{data.unreadCount}</span>}
      </button>
      {open && (
        <section id={panelId} aria-label="Order notifications" className="absolute left-3 right-3 top-full z-10 mt-2 rounded-xl border border-slate-200 bg-white p-3 text-sm shadow-xl dark:border-slate-700 dark:bg-slate-900 sm:left-auto sm:right-0 sm:w-80">
          <div className="flex justify-between flex-wrap gap-2 items-center mb-2">
            <h2 className="font-bold">Notifications</h2>
            <button type="button" disabled={!data?.unreadCount || marking} onClick={markRead} className="rounded-lg px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950 disabled:opacity-50">Mark all as read</button>
          </div>
          {(failed || error) && <p role="alert">{error ? 'Could not mark notifications as read.' : 'Could not load notifications.'} <button type="button" onClick={error ? markRead : refresh} className="underline">Retry</button></p>}
          {loading && !data && <p role="status">Loading notifications...</p>}
          {data?.notifications.length === 0 && <p>No order notifications yet.</p>}
          <ul className="max-h-64 overflow-auto space-y-1">
            {data?.notifications.map((notice) => (
              <li key={notice._id} className={"rounded-lg border border-transparent px-3 py-2 " + (notice.isRead ? "bg-slate-50 dark:bg-slate-950" : "border-indigo-200 bg-indigo-50 dark:border-indigo-800 dark:bg-indigo-950/60")}>
                {notice.order ? <Link className="block rounded-sm hover:underline" onClick={() => setOpen(false)} to={"/order/" + notice.order}><strong>{notice.title}</strong><br />{notice.message}</Link>
                  : <><strong>{notice.title}</strong><br />{notice.message}</>}
                {!notice.isRead && <span className="mt-1 block text-xs font-semibold text-indigo-700 dark:text-indigo-300">Unread</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
