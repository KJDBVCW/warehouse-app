import { useAuth } from './AuthContext.jsx';
import { MODULES } from '../modules/registry.jsx';

/** Kiểm tra quyền ở giao diện. Server vẫn kiểm tra lại mọi API. */
export function useCan() {
  const { user } = useAuth();
  const set = new Set(user?.permissions ?? []);
  const can = (functionCode, action = 'view') => !!user && (user.isAdmin || set.has(`${functionCode}:${action}`));
  const canViewModule = (moduleKey) => {
    const m = MODULES.find((x) => x.key === moduleKey);
    return !!m && (m.functions.some((code) => can(code, 'view')) || m.additionalAccess?.(can) === true);
  };
  return { can, canViewModule };
}
