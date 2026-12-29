export const TAX_DECLARATION_PERMISSION = 'TAX_DECLARATION';

export const taxPeriods = { month: 'Tháng', quarter: 'Quý', year: 'Năm' };

export const taxForms = {
  '01/GTGT': {
    title: 'Tờ khai thuế GTGT theo phương pháp khấu trừ', periods: ['month', 'quarter'],
    fields: { taxableSales: 'Doanh số bán ra chịu thuế', outputVat: 'Thuế GTGT đầu ra', deductibleVat: 'Thuế GTGT đầu vào được khấu trừ' },
  },
  '05/KK-TNCN': {
    title: 'Tờ khai thuế thu nhập cá nhân', periods: ['month', 'quarter'],
    fields: { taxableIncome: 'Tổng thu nhập chịu thuế', withheldTax: 'Thuế thu nhập cá nhân đã khấu trừ' },
  },
  '05/QTT-TNCN': {
    title: 'Tờ khai quyết toán thuế thu nhập cá nhân', periods: ['year'],
    fields: { taxableIncome: 'Tổng thu nhập chịu thuế', withheldTax: 'Thuế đã khấu trừ', finalTax: 'Thuế theo quyết toán' },
  },
  '03/TNDN': {
    title: 'Tờ khai quyết toán thuế thu nhập doanh nghiệp', periods: ['year'],
    fields: { taxableIncome: 'Thu nhập tính thuế', provisionalTax: 'Thuế đã tạm nộp', finalTax: 'Thuế theo quyết toán' },
  },
};
