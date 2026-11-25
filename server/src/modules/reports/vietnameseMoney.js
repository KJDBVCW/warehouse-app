/**
 * Đọc số tiền nguyên đồng sang chữ tiếng Việt theo chuẩn chứng từ kế toán (01-VT, 02-VT).
 */

const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const SCALES = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

function readThreeDigits(n, showLeadingZeroHundred) {
  const hundreds = Math.floor(n / 100);
  const tens = Math.floor((n % 100) / 10);
  const ones = n % 10;
  const parts = [];

  if (hundreds > 0 || showLeadingZeroHundred) {
    parts.push(`${DIGITS[hundreds]} trăm`);
  }

  if (tens > 1) {
    parts.push(`${DIGITS[tens]} mươi`);
    if (ones === 1) parts.push('mốt');
    else if (ones === 4) parts.push('tư');
    else if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(DIGITS[ones]);
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(DIGITS[ones]);
  } else {
    if (ones > 0) {
      if (hundreds > 0 || showLeadingZeroHundred) parts.push('lẻ');
      parts.push(DIGITS[ones]);
    }
  }

  return parts.join(' ');
}

export function numberToVietnameseMoney(amount) {
  const num = Math.round(Number(amount) || 0);
  if (num === 0) return 'Không đồng';
  const negative = num < 0;
  let rem = Math.abs(num);

  const groups = [];
  while (rem > 0) {
    groups.push(rem % 1000);
    rem = Math.floor(rem / 1000);
  }

  const words = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const isLeadingGroup = i === groups.length - 1;
    const text = readThreeDigits(g, !isLeadingGroup);
    const scale = SCALES[i] ?? '';
    words.push(scale ? `${text} ${scale}` : text);
  }

  const joined = `${negative ? 'âm ' : ''}${words.join(' ')} đồng`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}
