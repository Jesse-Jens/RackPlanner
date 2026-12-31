/**
 * Recognises notes that seem to contain a password or key. It warns, it does not block: a warning
 * too many is better than a password in a drawing that customers can open.
 */
const NAMED =
  /\b(pass(word|wd|phrase|code)?|pwd|wachtwoord(en)?|ww|pin(code)?|psk|wpa[23]?|secret|geheim|community|api[ -_]?key|token|sleutel|key)\b\s*(is|=|:|->)\s*\S{3,}/i;
const TOKENS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(ghp|gho|github_pat|glpat|xox[bap]|sk|pk)[-_][A-Za-z0-9_-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

export function looksLikeSecret(text: string): boolean {
  if (NAMED.test(text) || TOKENS.some((pattern) => pattern.test(text))) return true;
  // One long word with a mix of characters, as generated passwords have. Addresses and serials do not.
  return text.split(/\s+/).some((word) => {
    if (word.length < 12 || /^(https?:|[0-9A-Fa-f:.\-/]+$)/.test(word)) return false;
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9.,:;()/_-]/].filter((kind) => kind.test(word));
    return kinds.length === 4;
  });
}
