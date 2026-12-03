import { useEffect, useRef, useState } from 'react';
import { useAxiosPrivate } from './useAxiosPrivate';
import { useRealtime } from '../contexts/RealtimeContext';

const chronological = (left, right) => left.createdAt.localeCompare(right.createdAt) || left._id.localeCompare(right._id);

export function useOrderChat(orderId, assignment, writable) {
  const api = useAxiosPrivate();
  const socket = useRealtime();
  const [state, setState] = useState({});
  const [connected, setConnected] = useState(false);
  const [typing, setTyping] = useState(null);
  const actions = useRef({});
  const saved = useRef(null);
  const scopeKey = assignment ? `${orderId}:${assignment}` : null;

  useEffect(() => {
    if (!scopeKey) { saved.current = null; return; }
    const abort = new AbortController();
    const previous = saved.current?.scopeKey === scopeKey ? saved.current : {};
    let { messages = [], oldest = null, synced = null, hasOlder = false, initialized = false } = previous;
    let fetching = false;
    let needsSync = false;
    let fetchingOlder = false;
    let timer;
    let typingTimer;
    let error;
    const publish = () => {
      if (!abort.signal.aborted) {
        saved.current = { scopeKey, messages, oldest, synced, hasOlder, initialized };
        setState({ scopeKey, messages, hasOlder, loading: !initialized && !error, fetchingOlder, error });
      }
    };
    const merge = (rows) => {
      const merged = new Map(messages.map((message) => [message._id, message]));
      for (const message of rows) merged.set(message._id, message);
      messages = [...merged.values()].sort(chronological);
      publish();
    };
    const get = async (params) => (await api.get(`/chat/${orderId}`, { params, signal: abort.signal })).data;
    const sync = async () => {
      if (fetching) { needsSync = true; return; }
      if (abort.signal.aborted) return;
      fetching = true;
      error = null;
      try {
        let again;
        do {
          const data = await get(synced ? { after: synced } : {});
          if (abort.signal.aborted || data.assignment !== assignment) return;
          if (!synced) {
            hasOlder = data.hasMore;
            oldest = data.messages[0]?._id;
          }
          again = Boolean(synced && data.hasMore);
          synced = data.messages.at(-1)?._id || synced;
          initialized = true;
          merge(data.messages);
        } while (again);
      } catch (failure) {
        if (synced && failure.response?.status === 409) {
          synced = null;
          needsSync = true;
        } else {
          error = failure.response?.data?.message || 'Could not load chat.';
        }
      } finally {
        fetching = false;
        publish();
        if (needsSync && !abort.signal.aborted) { needsSync = false; queueSync(); }
      }
    };
    const queueSync = () => {
      clearTimeout(timer);
      timer = setTimeout(sync, 80);
    };
    const older = async () => {
      if (!oldest || !hasOlder || fetchingOlder) return;
      fetchingOlder = true;
      error = null;
      publish();
      try {
        const data = await get({ before: oldest });
        if (abort.signal.aborted || data.assignment !== assignment) return;
        oldest = data.messages[0]?._id || oldest;
        hasOlder = data.hasMore;
        merge(data.messages);
      } catch (failure) {
        error = failure.response?.data?.message || 'Could not load older messages.';
      } finally { fetchingOlder = false; publish(); }
    };
    const onMessage = (message) => {
      if (String(message.order) === orderId && message.assignment === assignment) merge([message]);
    };
    const join = () => {
      queueSync();
      if (!writable || !socket?.connected) return;
      socket.timeout(3500).emit('join_room', orderId, (failure, result) => {
        if (abort.signal.aborted) return;
        setConnected(!failure && Boolean(result?.success));
        if (result?.success) queueSync();
      });
    };
    const stopTyping = () => { clearTimeout(typingTimer); setTyping(null); };
    const onTyping = ({ orderId: id, assignment: version, userName }) => {
      if (id !== orderId || version !== assignment) return;
      clearTimeout(typingTimer);
      setTyping(userName);
      typingTimer = setTimeout(stopTyping, 2200);
    };
    const onStoppedTyping = ({ orderId: id, assignment: version }) => {
      if (id === orderId && version === assignment) stopTyping();
    };
    const onDisconnect = () => { setConnected(false); stopTyping(); };
    const handlers = { realtime_ready: join, disconnect: onDisconnect, new_message: onMessage, user_typing: onTyping, user_stopped_typing: onStoppedTyping };
    for (const [event, handler] of Object.entries(handlers)) socket?.on(event, handler);
    actions.current = { older, refresh: join, add: onMessage };
    queueSync();
    if (socket?.connected) join();
    return () => {
      abort.abort();
      actions.current = {};
      clearTimeout(timer);
      clearTimeout(typingTimer);
      if (socket?.connected) socket.emit('leave_room', orderId);
      for (const [event, handler] of Object.entries(handlers)) socket?.off(event, handler);
      setConnected(false);
      setTyping(null);
    };
  }, [api, socket, orderId, assignment, scopeKey, writable]);

  const current = state.scopeKey === scopeKey ? state : {};
  return { ...current, messages: current.messages || [], loading: Boolean(scopeKey) && (current.loading ?? true),
    connected, typing, loadOlder: () => actions.current.older?.(), refresh: () => actions.current.refresh?.(),
    addMessage: (message) => actions.current.add?.(message) };
}
