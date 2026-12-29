import { masterDirectory, masterDirectoryPermission } from '../../../../shared/masterDirectory.js';

const entry = (kind) => [masterDirectory[kind].label, `/directory/${kind}`, masterDirectoryPermission];

export const directoryGroups = [
  { key: 'partners', title: 'Đối tượng', links: [
    ['Khách hàng', '/catalog/partners?role=customer', 'CAT_PARTNER'],
    ['Nhà cung cấp', '/catalog/partners?role=supplier', 'CAT_PARTNER'],
    entry('employees'), entry('partner-groups'),
  ] },
  { key: 'goods', title: 'Vật tư hàng hóa', links: [
    ['Vật tư hàng hóa', '/catalog/items', 'CAT_ITEM'],
    ['Kho', '/catalog/warehouses', 'CAT_WAREHOUSE'],
    ['Nhóm vật tư, hàng hóa, dịch vụ', '/catalog/items?view=groups', 'CAT_ITEM'],
    ['Đơn vị tính', '/catalog/units', 'CAT_UNIT'],
    ['Định mức sản xuất', '/catalog/boms', 'CAT_BOM'],
  ] },
  { key: 'accounts', title: 'Tài khoản', links: [
    entry('accounts'), entry('closing-accounts'), entry('default-accounts'),
  ] },
  { key: 'costs', title: 'Chi phí', links: [
    entry('cost-objects'), entry('cost-items'), entry('projects'), entry('project-types'),
  ] },
  { key: 'money', title: 'Ngân hàng', links: [
    entry('banks'), ['Tài khoản ngân hàng', '/bank?tab=accounts', 'BANK_REGISTER'],
  ] },
  { key: 'organization', title: 'Chi nhánh, phòng ban', links: [entry('organization-units')] },
  { key: 'equipment', title: 'Tài sản', links: [
    entry('tool-types'), entry('asset-types'),
    ['Sổ công cụ dụng cụ', '/tools?tab=register', 'TOOL_REGISTER'],
    ['Sổ tài sản cố định', '/assets?tab=register', 'ASSET_REGISTER'],
  ] },
  { key: 'tax', title: 'Thuế', links: [entry('excise-rates'), entry('resource-tax-rates')] },
  { key: 'other', title: 'Khác', links: [
    entry('payment-terms'), entry('cash-flow-items'), entry('statistic-codes'), entry('currencies'), entry('document-types'),
    ['Quỹ tiền mặt', '/cash?tab=accounts', 'CASH_REGISTER'],
  ] },
  { key: 'payroll', title: 'Tiền lương', links: [entry('attendance-symbols'), entry('income-tax-rates')] },
  { key: 'people', title: 'Người dùng và phân quyền', links: [
    ['Người dùng', '/admin/users', 'SYS_USER'],
    ['Vai trò và quyền', '/admin/roles', 'SYS_ROLE'],
    ['Cấu hình duyệt', '/admin/approval', 'SYS_APPROVAL_CONFIG'],
  ] },
];

export const directoryPermissions = [...new Set(directoryGroups.flatMap((group) => group.links.map(([, , permission]) => permission)))];
