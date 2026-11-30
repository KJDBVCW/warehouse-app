export function cleanUsername(value) {
  return value.trim().replace(/\p{Zs}+/gu, ' ').normalize('NFC');
}

export function normalizeUsername(value) {
  return cleanUsername(value).toLowerCase().normalize('NFC');
}

export function usernameWithoutAccents(value) {
  return cleanUsername(value).normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/Đ/g, 'D').replace(/đ/g, 'd');
}
