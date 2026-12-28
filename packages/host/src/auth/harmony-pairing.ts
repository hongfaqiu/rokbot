import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../util/http.js';

const PAIRING_TTL = 2 * 60_000;
const MAX_CODE_FAILURES = 5;

export class HarmonyPairing {
  private pending?: {
    userId: string;
    code: string;
    ticket: string;
    expiresAtMs: number;
    failures: number;
  };

  issue(userId: string, origin: string) {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const ticket = 'H-' + randomBytes(24).toString('hex').toUpperCase();
    const expiresAtMs = Date.now() + PAIRING_TTL;
    this.pending = { userId, code, ticket, expiresAtMs, failures: 0 };
    const pairUri = 'rokbot-local://pair?' + new URLSearchParams({ server: origin, key: ticket });
    return { pairingKey: code, pairUri, expiresAtMs };
  }

  redeem(key: string): string {
    const pending = this.pending;
    const invalid = () => new HttpError(401, 'HarmonyOS pairing code is invalid or expired');
    if (!pending || pending.expiresAtMs <= Date.now()) {
      this.pending = undefined;
      throw invalid();
    }
    if (/^\d{6}$/.test(key)) {
      if (pending.failures >= MAX_CODE_FAILURES) throw invalid();
      if (!timingSafeEqual(Buffer.from(key), Buffer.from(pending.code))) {
        pending.failures += 1;
        throw invalid();
      }
    } else if (!/^H-[0-9A-F]{48}$/.test(key) || !timingSafeEqual(Buffer.from(key), Buffer.from(pending.ticket))) {
      throw invalid();
    }
    this.pending = undefined;
    return pending.userId;
  }
}
