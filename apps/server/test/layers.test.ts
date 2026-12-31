import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Rules of docs/SPEC.md chapter 15 that can be seen in the source code. */

const root = resolve(import.meta.dirname, '../../..');
const files = (pattern: string) =>
  globSync(pattern, { cwd: root, exclude: ['**/node_modules/**'] }).map((name) => ({
    name,
    text: readFileSync(resolve(root, name), 'utf8'),
  }));
const having = (list: ReturnType<typeof files>, wanted: RegExp) =>
  list
    .filter(({ text }) => wanted.test(text))
    .map(({ name }) => name)
    .toSorted();

const SERVER = files('apps/server/src/**/*.ts');
const ALL = [...SERVER, ...files('apps/web/src/**/*.{ts,tsx}'), ...files('packages/*/src/**/*.ts')];

describe('the source code', () => {
  it('only reaches the data of customers through src/db', () => {
    expect(SERVER.length).toBeGreaterThan(30);
    const others = SERVER.filter(({ name }) => !name.startsWith('apps/server/src/db/'));
    const tables =
      /\bt\.(customers|drawings|drawingCopies|sites|rooms|racks|devices|ports|cables|endpoints|vlans|photos)\b/;
    // Whether a customer exists when an account is linked to it, and the made-up customers.
    expect(having(others, tables)).toEqual([
      'apps/server/src/auth/accounts.ts',
      'apps/server/src/demo/add.ts',
    ]);
  });

  it('makes no connections, except to fetch the keys of Cloudflare Access', () => {
    const connects =
      /createRemoteJWKSet\(|from 'node:(https?|net|tls|dgram|dns|http2)'|new (WebSocket|EventSource)\(|sendBeacon|\bfetch\(/;
    expect(having(ALL, connects)).toEqual([
      'apps/server/src/auth/access.ts',
      // To the server of the application itself.
      'apps/web/src/api.ts',
      'apps/web/src/customer/follow.ts',
    ]);
  });

  it('puts no text on a page as HTML, and runs no text as code', () => {
    expect(
      having(ALL, /dangerouslySetInnerHTML|\.(inner|outer)HTML|insertAdjacentHTML|\beval\(|new Function\(/),
    ).toEqual([]);
  });

  it('has no address of another site in a page', () => {
    const pages = files('apps/web/*.html').concat(files('apps/web/src/**/*.css'));
    expect(pages.length).toBeGreaterThan(2);
    expect(having(pages, /(src|href|url\()=?["'(]?(https?:)?\/\//)).toEqual([]);
  });
});
