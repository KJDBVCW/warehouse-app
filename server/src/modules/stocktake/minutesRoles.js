import { hasPermission, isAdmin } from '../../core/permissions/index.js';

export function mayCheckMinutes(actor) {
  return !isAdmin(actor) && actor.roles?.some((role) => role.code === 'WH_ACCOUNTANT')
    && hasPermission(actor, 'STOCKTAKE', 'approve') && hasPermission(actor, 'COSTING', 'view');
}

export function mayApproveMinutes(actor) {
  return !isAdmin(actor) && actor.roles?.some((role) => role.code === 'BOD')
    && hasPermission(actor, 'STOCKTAKE', 'approve') && hasPermission(actor, 'COSTING', 'view');
}
