import React, { createContext, useState, useEffect, useCallback, useRef } from 'react';
import { api, axiosPrivate } from '../services/api';

const withSessionLock = (work) => navigator.locks?.request('gate2hostel-session', work) ?? work();

export const AuthContext = createContext({});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [accessToken, setAccessToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const tokenRef = useRef(null);
  const sessionVersion = useRef(0);
  const pendingRefresh = useRef(null);

  const updateAccessToken = useCallback((token) => {
    tokenRef.current = token;
    setAccessToken(token);
  }, []);

  const refreshAccessToken = useCallback(() => {
    const version = sessionVersion.current;
    if (pendingRefresh.current?.version === version) {
      return pendingRefresh.current.request;
    }

    const request = withSessionLock(() => api.post('/auth/refresh', {}, { withCredentials: true }))
      .then(({ data }) => {
        if (sessionVersion.current !== version) {
          throw new Error('Session changed while refreshing');
        }
        updateAccessToken(data.accessToken);
        return data.accessToken;
      })
      .catch((error) => {
        if (sessionVersion.current === version) {
          updateAccessToken(null);
          setUser(null);
        }
        throw error;
      })
      .finally(() => {
        if (pendingRefresh.current?.request === request) pendingRefresh.current = null;
      });
    pendingRefresh.current = { version, request };
    return request;
  }, [updateAccessToken]);

  useEffect(() => {
    const requestInterceptor = axiosPrivate.interceptors.request.use((config) => {
      if (!config.headers.Authorization && tokenRef.current) {
        config.headers.Authorization = `Bearer ${tokenRef.current}`;
      }
      config.sessionVersion = sessionVersion.current;
      return config;
    });

    const responseInterceptor = axiosPrivate.interceptors.response.use(undefined, async (error) => {
      const request = error.config;
      if (
        error.response?.status !== 401 ||
        !request ||
        request.retried ||
        request.sessionVersion !== sessionVersion.current
      ) {
        throw error;
      }

      request.retried = true;
      const currentToken = tokenRef.current;
      const token = currentToken && request.headers.Authorization !== `Bearer ${currentToken}`
        ? currentToken
        : await refreshAccessToken();
      if (request.sessionVersion !== sessionVersion.current) throw error;
      request.headers.Authorization = `Bearer ${token}`;
      return axiosPrivate(request);
    });

    return () => {
      axiosPrivate.interceptors.request.eject(requestInterceptor);
      axiosPrivate.interceptors.response.eject(responseInterceptor);
    };
  }, [refreshAccessToken]);

  useEffect(() => {
    let active = true;
    const version = sessionVersion.current;

    const initializeAuth = async () => {
      try {
        const token = await refreshAccessToken();
        const { data } = await api.get('/profile/me', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (active && sessionVersion.current === version) setUser(data.user);
      } catch {
        if (active && sessionVersion.current === version) updateAccessToken(null);
      } finally {
        if (active && sessionVersion.current === version) setLoading(false);
      }
    };

    initializeAuth();
    return () => { active = false; };
  }, [refreshAccessToken, updateAccessToken]);

  const startSession = async (path, credentials) => {
    const version = ++sessionVersion.current;
    setLoading(true);
    try {
      const { data } = await withSessionLock(() => api.post(path, credentials, { withCredentials: true }));
      if (sessionVersion.current === version) {
        updateAccessToken(data.accessToken);
        setUser(data.user);
      }
      return data;
    } finally {
      if (sessionVersion.current === version) setLoading(false);
    }
  };

  const logout = async () => {
    const version = ++sessionVersion.current;
    try {
      await withSessionLock(() => api.post('/auth/logout', {}, {
        withCredentials: true,
        ...(tokenRef.current && { headers: { Authorization: `Bearer ${tokenRef.current}` } })
      }));
      if (sessionVersion.current === version) {
        updateAccessToken(null);
        setUser(null);
      }
    } finally {
      if (sessionVersion.current === version) setLoading(false);
    }
  };

  const value = {
    user,
    accessToken,
    refreshAccessToken,
    loading,
    login: (email, password) => startSession('/auth/login', { email, password }),
    loginWithGoogle: (idToken) => startSession('/auth/google', { idToken }),
    register: async (userData) => (await api.post('/auth/register', userData)).data,
    logout,
    updateUserInfo: setUser
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
