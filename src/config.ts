const rawServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? '';

export const SERVER_URL = rawServerUrl.trim().replace(/\/+$/, '');

// Use same-origin /api/* paths so Vercel proxies all REST endpoints cleanly to Render
// (via vercel.json rewrites), while Vite proxies locally in dev and Express serves directly in prod.
export function apiUrl(path: string): string {
  return path;
}

export function getSocketUrl(): string {
  return SERVER_URL || window.location.origin;
}
