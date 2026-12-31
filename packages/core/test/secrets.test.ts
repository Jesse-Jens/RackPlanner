import { describe, expect, it } from 'vitest';
import { looksLikeSecret } from '../src/index.ts';

describe('notes with a secret', () => {
  it.each([
    'wachtwoord: Zomer2026',
    'Password = hunter22',
    'wifi psk: abcdefgh1',
    'SNMP community is public',
    'admin / Xk9$mQ2v!pLw7',
    '-----BEGIN RSA PRIVATE KEY-----',
  ])('are recognised: %s', (text) => expect(looksLikeSecret(text)).toBe(true));

  it.each([
    '',
    'Wachtwoord staat in de kluis',
    'Sleutel van de kast ligt bij de receptie',
    'Serienummer CZ3201ABCD12, zie https://example.com/Handleiding_2026',
    'Fibre naar magazijn, 00:00:5E:00:53:01',
    'Deur klemt; bel vooraf (receptie 09:00-17:00)',
  ])('are left alone: %s', (text) => expect(looksLikeSecret(text)).toBe(false));
});
