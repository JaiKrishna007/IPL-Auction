const rawServerUrl = (import.meta.env.VITE_SERVER_URL as string | undefined) ?? '';

export const SERVER_URL = rawServerUrl.trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!SERVER_URL || !path.startsWith('/')) {
    return path;
  }
  return `${SERVER_URL}${path}`;
}

export function getSocketUrl(): string {
  return SERVER_URL || window.location.origin;
}
