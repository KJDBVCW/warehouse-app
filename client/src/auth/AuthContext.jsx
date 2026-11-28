import { createContext, useContext } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authApi } from '../api/auth.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await authApi.me();
      } catch (err) {
        if (err.status === 401) return null;
        throw err;
      }
    },
    staleTime: Infinity,
  });

  const value = {
    user: meQuery.data ?? null,
    loading: meQuery.isLoading,
    setUser(nextUser) {
      queryClient.setQueryData(['me'], nextUser);
    },
    async login(username, password) {
      const user = await authApi.login(username, password);
      queryClient.setQueryData(['me'], user);
      return user;
    },
    async logout() {
      try {
        await authApi.logout();
      } finally {
        queryClient.setQueryData(['me'], null);
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      }
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
