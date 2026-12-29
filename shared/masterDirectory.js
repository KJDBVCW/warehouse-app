export const masterDirectoryPermission = 'MASTER_DIRECTORY';

const text = (key, label) => ({ key, label, type: 'text' });
const number = (key, label, min = 0, max = 1e12) => ({ key, label, type: 'number', min, max });
const date = { key: 'effectiveDate', label: 'Ngày hiệu lực', type: 'date' };
const rate = number('rate', 'Thuế suất (%)', 0, 100);

export const masterDirectory = {
  employees: { label: 'Nhân viên', fields: [text('department', 'Phòng ban'), text('workEmail', 'Email công việc')] },
  'partner-groups': { label: 'Nhóm khách hàng, nhà cung cấp', fields: [text('partnerScope', 'Đối tượng áp dụng')] },
  accounts: { label: 'Hệ thống tài khoản', fields: [
    text('parentAccount', 'Mã tài khoản cấp trên'), text('accountGroup', 'Nhóm tài khoản'),
    text('normalSide', 'Tính chất dư'), text('trackingDimensions', 'Đối tượng cần theo dõi chi tiết'),
    text('accountingRegime', 'Chế độ kế toán áp dụng'), date,
  ] },
  'closing-accounts': { label: 'Tài khoản kết chuyển', fields: [
    text('fromAccount', 'Tài khoản nguồn'), text('toAccount', 'Tài khoản đích'),
    text('closingPurpose', 'Nghiệp vụ kết chuyển'), date,
  ] },
  'default-accounts': { label: 'Tài khoản ngầm định', fields: [
    text('debitAccount', 'Tài khoản Nợ'), text('creditAccount', 'Tài khoản Có'),
    text('operation', 'Nghiệp vụ áp dụng'), date,
  ] },
  'cost-objects': { label: 'Đối tượng tập hợp chi phí', fields: [text('objectType', 'Loại đối tượng')] },
  'cost-items': { label: 'Khoản mục chi phí', fields: [text('costGroup', 'Nhóm chi phí')] },
  projects: { label: 'Công trình', fields: [text('projectType', 'Loại công trình'), text('address', 'Địa điểm')] },
  'project-types': { label: 'Loại công trình', fields: [] },
  banks: { label: 'Ngân hàng', fields: [text('swift', 'Mã SWIFT/BIC'), text('shortName', 'Tên viết tắt')] },
  'organization-units': { label: 'Cơ cấu tổ chức', fields: [text('unitType', 'Loại đơn vị'), text('parentUnit', 'Mã đơn vị cấp trên')] },
  'tool-types': { label: 'Loại công cụ dụng cụ', fields: [number('allocationMonths', 'Số tháng phân bổ tham khảo', 1, 1200)] },
  'asset-types': { label: 'Loại tài sản cố định', fields: [number('usefulLifeMonths', 'Số tháng sử dụng tham khảo', 1, 1200)] },
  'excise-rates': { label: 'Biểu thuế tiêu thụ đặc biệt', fields: [rate, date] },
  'resource-tax-rates': { label: 'Biểu thuế tài nguyên', fields: [rate, date] },
  'payment-terms': { label: 'Điều khoản thanh toán', fields: [number('dueDays', 'Số ngày đến hạn', 0, 36500), text('condition', 'Điều kiện thanh toán')] },
  'cash-flow-items': { label: 'Mục thu/chi', fields: [text('direction', 'Loại thu/chi')] },
  'statistic-codes': { label: 'Mã thống kê', fields: [] },
  currencies: { label: 'Loại tiền', fields: [text('symbol', 'Ký hiệu tiền tệ')] },
  'document-types': { label: 'Loại chứng từ', fields: [text('prefix', 'Tiền tố số chứng từ'), text('module', 'Phân hệ')] },
  'attendance-symbols': { label: 'Ký hiệu chấm công', fields: [number('workdayFactor', 'Số công quy đổi', 0, 24)] },
  'income-tax-rates': { label: 'Biểu tính thuế thu nhập', fields: [number('lowerAmount', 'Từ mức thu nhập'), number('upperAmount', 'Đến mức thu nhập'), rate, date] },
};
