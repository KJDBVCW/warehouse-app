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
    async login(username, password) {
      const user = await authApi.login(username, password);
      queryClient.setQueryData(['me'], user);
      return user;
    },
    async logout() {
      try {
        await authApi.logout();
      } finally {
        // Đặt người dùng = null TRƯỚC, rồi mới xóa các dữ liệu khác.
        // (queryClient.clear() xóa luôn truy vấn 'me' đang được theo dõi, khiến giao diện
        //  không nhận được trạng thái đã đăng xuất cho tới khi tải lại trang.)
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
