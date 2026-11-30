export function normalizeUsername(value) {
  return value.trim().toLowerCase().normalize('NFC');
}
