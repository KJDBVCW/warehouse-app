export function approvalSummary(config) {
  const levels = config?.mode === 'level1' ? [1] : config?.mode === 'level2' ? [2] : [1, 2];
  return levels.map((level) => `Cấp ${level}: ${config?.[`level${level}`]?.roleName ?? 'Chưa chốt cấp duyệt'}`).join(' · ');
}
