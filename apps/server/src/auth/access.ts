import type { Entrance } from '@rackplanner/schema';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';
import type { AccessConfig } from '../config.ts';

export const ACCESS_HEADER = 'cf-access-jwt-assertion';

/**
 * Checks the token that Cloudflare Access adds to every request: signature, issuer, audience of this
 * entrance and validity. Other headers, such as the one with the email address, are never read.
 */
export class AccessVerifier {
  readonly #issuer: string;
  readonly #audience: AccessConfig['audience'];
  readonly #keys: JWTVerifyGetKey;

  constructor(config: AccessConfig, keys?: JWTVerifyGetKey) {
    this.#issuer = `https://${config.teamDomain}`;
    this.#audience = config.audience;
    this.#keys = keys ?? createRemoteJWKSet(new URL(`${this.#issuer}/cdn-cgi/access/certs`));
  }

  /** Email address of the person, or null when the token is missing or not valid in any way. */
  async verify(token: unknown, entrance: Entrance): Promise<string | null> {
    if (typeof token !== 'string' || token === '') return null;
    try {
      const { payload } = await jwtVerify(token, this.#keys, {
        issuer: this.#issuer,
        audience: this.#audience[entrance],
        algorithms: ['RS256', 'ES256'],
        requiredClaims: ['exp', 'iat', 'email'],
      });
      return typeof payload.email === 'string' && payload.email !== '' ? payload.email : null;
    } catch {
      return null;
    }
  }
}
