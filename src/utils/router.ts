import type { RoomMode, RoomPhase } from '../../shared/types';

export type LandingEntryMode = 'solo' | 'friends' | 'join';

const ROOM_PATH_RE = /^\/room\/([a-zA-Z0-9]{4,8})(?:\/(?:lobby|retentions|auction|summary))?\/?$/i;
const JOIN_PATH_RE = /^\/join\/([a-zA-Z0-9]{4,8})\/?$/i;

export function parseInitialRoute(
  pathname: string,
  search: string,
): { entryMode: LandingEntryMode; roomCode: string } {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';

  const roomMatch = cleanPath.match(ROOM_PATH_RE);
  if (roomMatch) {
    return { entryMode: 'join', roomCode: roomMatch[1].toUpperCase() };
  }

  const joinMatch = cleanPath.match(JOIN_PATH_RE);
  if (joinMatch) {
    return { entryMode: 'join', roomCode: joinMatch[1].toUpperCase() };
  }

  const params = new URLSearchParams(search || '');
  const queryRoom = (params.get('room') || '').trim().toUpperCase();
  if (queryRoom && /^[A-Z0-9]{4,8}$/.test(queryRoom)) {
    return { entryMode: 'join', roomCode: queryRoom };
  }

  if (cleanPath.toLowerCase() === '/friends') {
    return { entryMode: 'friends', roomCode: '' };
  }

  if (cleanPath.toLowerCase() === '/join') {
    return { entryMode: 'join', roomCode: '' };
  }

  return { entryMode: 'solo', roomCode: '' };
}

export function buildRoomPath(mode: RoomMode, roomCode: string, phase: RoomPhase): string {
  const phaseSegment = phase === 'retention' ? 'retentions' : phase;
  if (mode === 'solo') {
    return `/solo/${phaseSegment}`;
  }
  const cleanCode = roomCode.trim().toUpperCase();
  return `/room/${cleanCode}/${phaseSegment}`;
}

export function buildLandingPath(entryMode: LandingEntryMode, roomCode?: string): string {
  if (entryMode === 'friends') return '/friends';
  if (entryMode === 'join') {
    const trimmed = (roomCode || '').trim().toUpperCase();
    return /^[A-Z0-9]{4,8}$/.test(trimmed) && trimmed.length === 6 ? `/room/${trimmed}` : '/join';
  }
  return '/';
}

export function syncBrowserPath(targetPath: string, push = false): void {
  if (typeof window === 'undefined') return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === targetPath) return;
  if (push) {
    window.history.pushState(null, '', targetPath);
  } else {
    window.history.replaceState(null, '', targetPath);
  }
}
