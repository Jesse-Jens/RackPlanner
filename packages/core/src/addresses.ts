/** "0000.5e00.5301", "00-00-5e-00-53-01" and similar become "00:00:5E:00:53:01". Null when it is not a MAC. */
export function normalizeMac(input: string): string | null {
  const hex = input.replace(/[\s:.-]/g, '').toUpperCase();
  return /^[0-9A-F]{12}$/.test(hex) ? (hex.match(/../g) ?? []).join(':') : null;
}
