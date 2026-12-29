export const reportPath = (tab, report) => `/reports?${new URLSearchParams({ tab, ...(report ? { report } : {}) })}`;

export const canViewTradeReport = (can, permission) =>
  can(permission) && (can('INV_RECEIPT') || can('INV_ISSUE'));
