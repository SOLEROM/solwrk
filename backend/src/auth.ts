// The auth gate. A terminal endpoint is shell access, so even loopback connections must
// present the access token, a Host naming this machine, and (when they change state or
// open a WebSocket) an Origin equal to that Host.
//
// The token travels as a header, never as a cookie: cookies are shared by every port of
// 127.0.0.1, so any other local web app would receive one and could replay it. The browser
// keeps the token in localStorage, which is scoped to this exact origin, port included.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { configDir, ensureDir } from '../../shared/src/paths.js';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** This machine's own IPv4 addresses on its network interfaces (not loopback). */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}
/** WebSocket clients cannot set headers, so they offer the token as a subprotocol. */
export const WS_PROTOCOL = 'solwrk';
export const WS_AUTH_PREFIX = 'solwrk.auth.';

export function loadOrCreateToken(): string {
  const file = join(ensureDir(configDir()), 'token');
  if (existsSync(file)) {
    const token = readFileSync(file, 'utf8').trim();
    if (/^[A-Za-z0-9_-]{32,}$/.test(token)) {
      chmodSync(file, 0o600);
      return token;
    }
  }
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, token + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

const same = (a: string, b: string): boolean =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

export type TokenCheck = 'ok' | 'missing' | 'bad' | 'rate-limited';

export class Auth {
  private failures: number[] = [];

  private lanNames: Set<string>;

  /**
   * `lan` is null for a loopback-only server. For a server bound to the network it lists
   * extra host names to accept besides this machine's own addresses and host name.
   */
  constructor(private readonly token: string, private readonly extraOrigins: string[] = [], lan: string[] | null = null) {
    this.lan = lan !== null;
    this.lanNames = new Set();
    this.setAllowedHosts(lan ?? []);
  }

  /** Replace the extra host names. They count only on a server bound to the network. */
  setAllowedHosts(extra: string[]): void {
    const own = hostname().toLowerCase();
    this.lanNames = new Set([own, `${own}.local`, ...extra.map((h) => h.toLowerCase())]);
  }
  private readonly lan: boolean;

  /**
   * Host must name this machine: this is what stops DNS rebinding. On a network bind the
   * machine's current addresses are read on each check, so a new DHCP lease keeps working.
   */
  hostOk(req: IncomingMessage): boolean {
    const name = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    if (LOCAL_HOSTS.has(name)) return true;
    return this.lan && (this.lanNames.has(name) || lanAddresses().includes(name));
  }

  /** An Origin, when present, must be this very server (same host and port). */
  originOk(req: IncomingMessage, required: boolean): boolean {
    const origin = req.headers.origin;
    if (origin === undefined) return !required;
    return origin === `http://${req.headers.host}` || this.extraOrigins.includes(origin);
  }

  /** The token a request presents: `Authorization: Bearer …`, or a WebSocket subprotocol. */
  private presented(req: IncomingMessage): string | null {
    const header = req.headers.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim();
    const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim());
    const auth = offered.find((p) => p.startsWith(WS_AUTH_PREFIX));
    return auth ? auth.slice(WS_AUTH_PREFIX.length) : null;
  }

  /** Check the presented token. Wrong tokens are rate limited; absent ones are not counted. */
  check(req: IncomingMessage): TokenCheck {
    const candidate = this.presented(req);
    if (candidate === null) return 'missing';
    const now = Date.now();
    this.failures = this.failures.filter((t) => now - t < 60_000);
    if (this.failures.length >= 10) return 'rate-limited';
    if (same(candidate, this.token)) return 'ok';
    this.failures.push(now);
    return 'bad';
  }
}
