export function cleanUsername(value) {
  return value.trim().replace(/\p{Zs}+/gu, ' ').normalize('NFC');
}

export function normalizeUsername(value) {
  return cleanUsername(value).toLowerCase().normalize('NFC');
}
