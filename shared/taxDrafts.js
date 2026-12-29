export const TAX_DRAFT_REFERENCE = '89/2026/TT-BTC';
export const TAX_DRAFT_EFFECTIVE = '2026-07-01';
export const taxDraftPeriods = {
  '01/GTGT': ['month', 'quarter'],
  '05/KK-TNCN': ['quarter'],
  '05/QTT-TNCN': ['year'],
  '03/TNDN': ['year'],
};
export const taxDraftHeaders = {
  taxpayerName: 'Tên người nộp thuế', address: 'Địa chỉ', commune: 'Xã/phường/đặc khu',
  province: 'Tỉnh/thành phố', authority: 'Cơ quan thuế tiếp nhận',
  phone: 'Điện thoại', email: 'Email', signer: 'Người đại diện',
  agent: 'Đại lý thuế', agentTaxCode: 'Mã số thuế đại lý', agentContract: 'Hợp đồng dịch vụ thuế',
  annexes: 'Phụ lục và chứng từ cần đối chiếu',
};

const sections = {
  '01/GTGT': [
    ['Mua vào', { 22:'Thuế còn được khấu trừ kỳ trước', 23:'Giá trị mua vào chưa thuế', '23a':'Giá trị hàng nhập khẩu',
      24:'Thuế GTGT mua vào', '24a':'Thuế GTGT hàng nhập khẩu', 25:'Thuế GTGT được khấu trừ kỳ này' }],
    ['Bán ra', { 26:'Doanh thu không chịu thuế', 29:'Doanh thu thuế suất 0%', 30:'Doanh thu thuế suất 5%', 31:'Thuế ở nhóm 5%',
      32:'Doanh thu nhóm thuế suất 10%', 33:'Thuế ở nhóm 10% sau đối chiếu', '32a':'Doanh thu không phải kê khai tính nộp thuế',
      '32b':'Khoản bán ra không tính vào giá tính thuế', '34a':'Doanh thu ngoài phạm vi thuế GTGT' }],
    ['Điều chỉnh và xử lý thuế', { 37:'Điều chỉnh giảm khấu trừ kỳ trước', 38:'Điều chỉnh tăng khấu trừ kỳ trước',
      '39a':'Thuế nhận bàn giao được khấu trừ', '40b':'Thuế dự án đầu tư được bù trừ', 42:'Thuế đề nghị hoàn' }],
    ['Tổng hợp', { 27:'Doanh thu chịu thuế', 28:'Thuế GTGT bán ra chịu thuế', 34:'Tổng doanh thu bán ra', 35:'Tổng thuế GTGT bán ra',
      36:'Thuế GTGT phát sinh', '40a':'Thuế phải nộp trước bù trừ dự án', 40:'Thuế còn phải nộp', 41:'Thuế chưa khấu trừ hết', 43:'Khấu trừ chuyển kỳ sau' }],
  ],
  '05/KK-TNCN': [
    ['Lao động và thu nhập', { 15:'Tổng số lao động', 16:'Cá nhân cư trú có hợp đồng', 18:'Cá nhân cư trú đã khấu trừ',
      19:'Cá nhân không cư trú đã khấu trừ', 21:'Thu nhập chịu thuế của người cư trú', 22:'Thu nhập chịu thuế của người không cư trú',
      23:'Thu nhập chịu thuế từ phí bảo hiểm thuộc chỉ tiêu [23]' }],
    ['Miễn thuế và khấu trừ', { 25:'Thu nhập miễn theo hợp đồng dầu khí', 26:'Thu nhập miễn từ nhiệm vụ khoa học và công nghệ',
      27:'Thu nhập miễn của chuyên gia hỗ trợ khởi nghiệp', 28:'Thu nhập miễn khác', 30:'Thu nhập chịu thuế thuộc diện khấu trừ của người cư trú',
      31:'Thu nhập chịu thuế thuộc diện khấu trừ của người không cư trú', 33:'Thu nhập tính thuế của người cư trú',
      34:'Thu nhập tính thuế của người không cư trú', 35:'Thuế phải khấu trừ', 36:'Tổng số thuế được miễn trong kỳ',
      37:'Thu nhập được miễn của nhân lực công nghiệp công nghệ số', 38:'Thuế được miễn của nhân lực công nghiệp công nghệ số',
      39:'Thu nhập được miễn của nhân lực công nghệ cao', 40:'Thuế được miễn của nhân lực công nghệ cao', 41:'Thuế được miễn khác',
      43:'Thuế đã khấu trừ của người cư trú', 44:'Thuế đã khấu trừ của người không cư trú', 45:'Thuế đã khấu trừ từ phí bảo hiểm thuộc chỉ tiêu [45]' }],
    ['Tổng hợp', { 17:'Tổng số cá nhân đã khấu trừ', 20:'Tổng thu nhập chịu thuế', 24:'Tổng thu nhập được miễn', 29:'Tổng thu nhập thuộc diện khấu trừ',
      32:'Tổng thu nhập tính thuế', 42:'Tổng số thuế đã khấu trừ' }],
  ],
  '05/QTT-TNCN': [
    ['Nghĩa vụ khấu trừ', { 15:'Tổng số lao động', 16:'Cá nhân cư trú có hợp đồng', 18:'Cá nhân cư trú đã khấu trừ', 19:'Cá nhân không cư trú đã khấu trừ',
      20:'Số cá nhân được miễn, giảm theo hiệp định', 21:'Số cá nhân được giảm trừ gia cảnh', 23:'Thu nhập chịu thuế của người cư trú',
      24:'Thu nhập chịu thuế của người không cư trú', 25:'Thu nhập từ phí bảo hiểm thuộc chỉ tiêu [25]', 27:'Thu nhập miễn theo hợp đồng dầu khí',
      28:'Thu nhập miễn từ nhiệm vụ khoa học và công nghệ', 29:'Thu nhập miễn của chuyên gia hỗ trợ khởi nghiệp',
      31:'Thu nhập thuộc diện khấu trừ của người cư trú', 32:'Thu nhập thuộc diện khấu trừ của người không cư trú',
      34:'Thuế đã khấu trừ của người cư trú', 35:'Thuế đã khấu trừ của người không cư trú', 36:'Thuế từ phí bảo hiểm thuộc chỉ tiêu [36]' }],
    ['Quyết toán thay theo ủy quyền', { 37:'Số cá nhân ủy quyền', 38:'Thuế đã khấu trừ', 39:'Thuế đã khấu trừ tại đơn vị trước khi điều chuyển',
      40:'Thuế phải nộp', 41:'Thuế được miễn theo mức còn phải nộp sau quyết toán', 42:'Thuế được miễn của nhân lực công nghệ số',
      43:'Thuế được miễn của nhân lực công nghệ cao' }],
    ['Tổng hợp', { 17:'Tổng số cá nhân đã khấu trừ', 22:'Tổng thu nhập chịu thuế', 26:'Tổng thu nhập được miễn',
      30:'Tổng thu nhập thuộc diện khấu trừ', 33:'Tổng số thuế đã khấu trừ', 44:'Thuế còn phải nộp', 45:'Thuế nộp thừa' }],
  ],
  '03/TNDN': [
    ['Kết quả kinh doanh và điều chỉnh', { A1:'Lợi nhuận kế toán trước thuế', B2:'Điều chỉnh tăng doanh thu',
      B3:'Chi phí của doanh thu điều chỉnh giảm', B4:'Chi phí không được trừ', B5:'Thuế thu nhập đã nộp ở nước ngoài',
      B6:'Điều chỉnh tăng do giao dịch liên kết', B7:'Điều chỉnh tăng khác', B9:'Doanh thu đã tính thuế năm trước',
      B10:'Chi phí của doanh thu điều chỉnh tăng', B11:'Chi phí lãi vay chuyển sang', B12:'Điều chỉnh giảm khác',
      B12a:'Chi được trừ bổ sung cho nghiên cứu và phát triển', B14:'Thu nhập chịu thuế từ sản xuất kinh doanh',
      B15:'Thu nhập chịu thuế từ chuyển nhượng bất động sản' }],
    ['Sản xuất kinh doanh', { C2:'Thu nhập miễn thuế', C3a:'Lỗ sản xuất kinh doanh chuyển trong kỳ',
      C3b:'Lỗ bất động sản được bù với lãi sản xuất kinh doanh', C5:'Trích quỹ khoa học công nghệ',
      C6:'Thu nhập tính thuế sau trích quỹ', C7:'Thu nhập áp dụng thuế suất phổ thông', C7a:'Thuế suất phổ thông',
      C8:'Thu nhập áp dụng thuế suất không ưu đãi khác', C8a:'Thuế suất không ưu đãi khác',
      C11:'Chênh lệch thuế do thuế suất ưu đãi', C12:'Thuế được miễn', C13:'Thuế được giảm',
      C14:'Thuế miễn giảm theo hiệp định', C15:'Thuế miễn giảm theo từng thời kỳ', C16:'Thuế nước ngoài được trừ' }],
    ['Bất động sản và số đã nộp', { D2a:'Lỗ bất động sản chuyển trong kỳ', D2b:'Lỗ sản xuất kinh doanh được bù với lãi bất động sản',
      D4:'Trích quỹ khoa học công nghệ của hoạt động bất động sản', D6:'Thuế chuyển nhượng bất động sản', D7:'Chênh lệch thuế ưu đãi nhà ở xã hội',
      E1:'Thuế của hoạt động sản xuất kinh doanh', E3:'Thuế chuyển nhượng bất động sản', E4:'Thuế hoạt động thu tiền theo tiến độ',
      E5:'Thuế phải nộp khác', E6:'Thuế từ xử lý quỹ khoa học công nghệ', G1:'Thuế sản xuất kinh doanh nộp thừa chuyển sang',
      G2:'Thuế sản xuất kinh doanh đã tạm nộp', G3:'Thuế bất động sản nộp thừa chuyển sang', G4:'Thuế bất động sản đã tạm nộp',
      G5:'Thuế đã tạm nộp của hoạt động thu tiền theo tiến độ' }],
    ['Tổng hợp', { B1:'Tổng điều chỉnh tăng', B8:'Tổng điều chỉnh giảm', B13:'Tổng thu nhập chịu thuế', C1:'Thu nhập chịu thuế từ sản xuất kinh doanh',
      C3:'Tổng chuyển và bù trừ lỗ', C4:'Thu nhập tính thuế sản xuất kinh doanh', C9:'Thuế tính theo thuế suất không ưu đãi',
      C10:'Tổng thuế được ưu đãi', C17:'Thuế phải nộp của sản xuất kinh doanh', D1:'Thu nhập chịu thuế từ bất động sản',
      D2:'Chuyển và bù trừ lỗ bất động sản', D3:'Thu nhập tính thuế bất động sản', D5:'Thu nhập tính thuế bất động sản sau trích quỹ',
      D8:'Thuế bất động sản còn phải nộp kỳ này', E:'Tổng thuế phải nộp quyết toán', E2:'Thuế chuyển nhượng bất động sản',
      G:'Tổng thuế đã tạm nộp', H1:'Chênh lệch tạm nộp sản xuất kinh doanh', H2:'Chênh lệch tạm nộp bất động sản',
      H3:'Chênh lệch tạm nộp thu tiền theo tiến độ', I:'Thuế còn phải nộp đến thời hạn quyết toán', I1:'Còn phải nộp từ sản xuất kinh doanh',
      I2:'Còn phải nộp từ bất động sản' }],
  ],
};

export function draftSections(code) {
  return sections[code].map(([title, fields], index, all) => ({
    title, calculated: index === all.length - 1,
    fields: Object.entries(fields).map(([key, label]) => ({
      key, label, unit: /^(C7a|C8a)$/.test(key) ? '%' :
        code.includes('TNCN') && (Number(key) <= 19 || (code === '05/QTT-TNCN' && ['20', '21', '37'].includes(key))) ? 'người' : 'đ',
    })),
  }));
}

export function sumDraft(code, input) {
  const v = (key) => input[key] ?? 0;
  const sum = (...keys) => keys.reduce((total, key) => total + v(key), 0);
  if (code === '01/GTGT') {
    const sales = sum('29', '30', '32', '32a');
    const output = sum('31', '33');
    const current = output - v('25');
    const net = current - v('22') + v('37') - v('38') - v('39a');
    const due = Math.max(net, 0);
    const credit = Math.max(-net, 0);
    return { 27: sales, 28: output, 34: sales + sum('26', '34a'), 35: output, 36: current, '40a': due,
      40: due - v('40b'), 41: credit, 43: credit - v('42') };
  }
  if (code === '05/KK-TNCN') return { 17: sum('18', '19'), 20: sum('21', '22'), 24: sum('25', '26', '27', '28'),
    29: sum('30', '31'), 32: sum('33', '34'), 42: sum('43', '44') };
  if (code === '05/QTT-TNCN') {
    const net = v('40') - sum('38', '41', '42', '43');
    return { 17: sum('18', '19'), 22: sum('23', '24'), 26: sum('27', '28', '29'), 30: sum('31', '32'),
      33: sum('34', '35'), 44: Math.max(0, net), 45: Math.max(0, -net) };
  }
  const B1 = sum('B2', 'B3', 'B4', 'B5', 'B6', 'B7');
  const B8 = sum('B9', 'B10', 'B11', 'B12');
  const C3 = sum('C3a', 'C3b');
  const C9 = Math.round((v('C7') * v('C7a') + v('C8') * v('C8a')) / 100);
  const C10 = sum('C11', 'C12', 'C13');
  const D2 = sum('D2a', 'D2b');
  const D3 = v('B15') - D2;
  const E2 = sum('E3', 'E4');
  const E = sum('E1', 'E5') + E2;
  const G = sum('G1', 'G2', 'G3', 'G4', 'G5');
  return { B1, B8, B13: v('A1') + B1 - B8, C1: v('B14'), C3, C4: v('B14') - v('C2') - C3, C9, C10,
    C17: C9 - C10 - sum('C14', 'C15', 'C16'), D1: v('B15'), D2, D3, D5: D3 - v('D4'), D8: v('D6') - v('D7'),
    E, E2, G, H1: sum('E1', 'E5') - v('G2'), H2: v('E3') - v('G4'), H3: v('E4') - v('G5'),
    I: E - G, I1: sum('E1', 'E5') - sum('G1', 'G2'), I2: E2 - sum('G3', 'G4', 'G5') };
}
