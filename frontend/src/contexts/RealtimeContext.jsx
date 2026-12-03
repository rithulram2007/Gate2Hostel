import React, { createContext, useContext, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../hooks/useAuth';

const RealtimeContext = createContext(null);
const socketUrl = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '');

export function RealtimeProvider({ children }) {
  const { accessToken, refreshAccessToken } = useAuth();
  const [socket, setSocket] = useState(null);

  useEffect(() => {
    if (!accessToken) { setSocket(null); return; }
    const connection = io(socketUrl, { auth: { token: accessToken } });
    connection.once('connect_error', function refreshIfExpired(error) {
      if (!connection.active && error.message === 'Invalid or expired session') {
        refreshAccessToken().catch(() => {});
      } else if (connection.active) {
        connection.once('connect_error', refreshIfExpired);
      }
    });
    setSocket(connection);
    return () => connection.disconnect();
  }, [accessToken, refreshAccessToken]);

  return <RealtimeContext.Provider value={socket}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);
