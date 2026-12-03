import { createContext, useContext } from 'react';

export const AuthContext = createContext({});
export const ThemeContext = createContext(undefined);
export const RealtimeContext = createContext(null);

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) throw new Error('useTheme must be used within a ThemeProvider');
  return context;
}

export const useRealtime = () => useContext(RealtimeContext);
