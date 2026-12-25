/**
 * The one place the dashboard talks to its backend.
 *
 * Normally requests go to the NestJS API. When the app is built with
 * NEXT_PUBLIC_DEMO_MODE=true they are answered by an in-browser backend
 * instead (see ../demo). The variable is inlined at build time, so the demo
 * code is dropped from the regular bundle.
 */
export const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001').replace(/\/+$/, '');

const ACCESS_TOKEN = 'access_token';
const REFRESH_TOKEN = 'refresh_token';

/** Demo visitors are always signed in, so nothing is read from or written to storage. */
export const session = {
  isSignedIn: () => isDemoMode || !!localStorage.getItem(ACCESS_TOKEN),
  refreshToken: () => (isDemoMode ? null : localStorage.getItem(REFRESH_TOKEN)),
  save(tokens: { access_token: string; refresh_token: string }) {
    localStorage.setItem(ACCESS_TOKEN, tokens.access_token);
    localStorage.setItem(REFRESH_TOKEN, tokens.refresh_token);
  },
  clear() {
    if (isDemoMode) return;
    localStorage.removeItem(ACCESS_TOKEN);
    localStorage.removeItem(REFRESH_TOKEN);
  },
};

/** `fetch` for API routes. `path` is relative to /api/v1, e.g. "/orders?page=1". */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === 'true') {
    const { demoFetch } = await import('../demo');
    return demoFetch(path, init);
  }

  const headers = new Headers(init.headers);
  const token = localStorage.getItem(ACCESS_TOKEN);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  return fetch(`${API_BASE}/api/v1${path}`, { ...init, headers });
}
