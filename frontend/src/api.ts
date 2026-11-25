// REST calls and the access token. Every response is the `{ ok, data, error }` envelope.
//
// The token is kept in localStorage, which the browser scopes to this exact origin (host
// and port), and is sent as a header. It is never a cookie.
import type { Envelope } from '../../shared/src/protocol.js';

const KEY = 'solwrk.token';
let onSignedOut: () => void = () => undefined;

/** Take the token from the sign-in link (`/?token=…`), store it, and clean the address bar. */
export function adoptTokenFromUrl(): void {
  const url = new URL(window.location.href);
  const token = url.searchParams.get('token');
  if (!token) return;
  setToken(token);
  url.searchParams.delete('token');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export const getToken = (): string | null => window.localStorage.getItem(KEY);
export const setToken = (token: string): void => window.localStorage.setItem(KEY, token.trim());
export const whenSignedOut = (fn: () => void): void => void (onSignedOut = fn);

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${getToken() ?? ''}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { method, headers, credentials: 'omit', body: body === undefined ? undefined : JSON.stringify(body) });
  let env: Envelope<T>;
  try {
    env = (await res.json()) as Envelope<T>;
  } catch {
    throw new Error(`the backend answered ${res.status} without a body`);
  }
  if (res.status === 401) {
    window.localStorage.removeItem(KEY);
    onSignedOut();
  }
  if (!env.ok) throw new Error(env.error ?? `request failed (${res.status})`);
  return env.data as T;
}

export const api = {
  get: <T>(path: string): Promise<T> => request<T>('GET', path),
  post: <T>(path: string, body: unknown): Promise<T> => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown): Promise<T> => request<T>('PUT', path, body),
};

/** A WebSocket to this backend. Browsers cannot set headers here, so the token is offered
 *  as a subprotocol; the server always answers with the plain `solwrk` one. */
export function openSocket(path: string): WebSocket {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return new WebSocket(`${scheme}://${window.location.host}${path}`, ['solwrk', `solwrk.auth.${getToken() ?? ''}`]);
}
