import { createContext, useContext } from 'react';

interface AuthContextType {
  isAuthenticated: boolean;
  user: { name: string; role: 'staff' | 'manager' | 'admin'; id: string; email: string } | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  loading: boolean;
}

// Keep the context identity separate from the provider component so its
// consumers still see the same context after a provider Fast Refresh.
export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
