/**
 * Client environment.
 *
 * `NEXT_PUBLIC_*` values are inlined at build time, so they must be referenced
 * as complete literals — `process.env[key]` would not be replaced by the
 * bundler and would silently be `undefined` in the browser.
 */

const rawApiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';
const rawSocketUrl = process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://localhost:4000';

const stripTrailingSlash = (value: string): string => value.replace(/\/+$/, '');

export const env = {
  apiUrl: stripTrailingSlash(rawApiUrl),
  socketUrl: stripTrailingSlash(rawSocketUrl),
  /** Socket.IO namespace hosting the board — must match the gateway. */
  socketNamespace: '/board',
  isProduction: process.env.NODE_ENV === 'production',
} as const;
