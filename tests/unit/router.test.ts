import { describe, expect, it } from 'vitest';
import { buildLandingPath, buildRoomPath, parseInitialRoute } from '../../src/utils/router.js';

describe('URL router helpers', () => {
  it('parses /room/:code and phase deep links cleanly', () => {
    expect(parseInitialRoute('/room/abc123', '')).toEqual({
      entryMode: 'join',
      roomCode: 'ABC123',
    });
    expect(parseInitialRoute('/room/xyz789/lobby', '')).toEqual({
      entryMode: 'join',
      roomCode: 'XYZ789',
    });
    expect(parseInitialRoute('/room/xyz789/retentions', '')).toEqual({
      entryMode: 'join',
      roomCode: 'XYZ789',
    });
    expect(parseInitialRoute('/room/xyz789/auction/', '')).toEqual({
      entryMode: 'join',
      roomCode: 'XYZ789',
    });
    expect(parseInitialRoute('/room/xyz789/summary', '')).toEqual({
      entryMode: 'join',
      roomCode: 'XYZ789',
    });
  });

  it('parses /join/:code, legacy ?room=, /friends, /join, and default /', () => {
    expect(parseInitialRoute('/join/qwe456', '')).toEqual({
      entryMode: 'join',
      roomCode: 'QWE456',
    });
    expect(parseInitialRoute('/', '?room=mnp321')).toEqual({
      entryMode: 'join',
      roomCode: 'MNP321',
    });
    expect(parseInitialRoute('/friends', '')).toEqual({
      entryMode: 'friends',
      roomCode: '',
    });
    expect(parseInitialRoute('/join', '')).toEqual({
      entryMode: 'join',
      roomCode: '',
    });
    expect(parseInitialRoute('/', '')).toEqual({
      entryMode: 'solo',
      roomCode: '',
    });
    expect(parseInitialRoute('/solo/auction', '')).toEqual({
      entryMode: 'solo',
      roomCode: '',
    });
  });

  it('builds room paths without codes for solo mode and with /room/:code for friends mode', () => {
    expect(buildRoomPath('solo', 'ABC123', 'lobby')).toBe('/solo/lobby');
    expect(buildRoomPath('solo', 'ABC123', 'retention')).toBe('/solo/retentions');
    expect(buildRoomPath('solo', 'ABC123', 'auction')).toBe('/solo/auction');
    expect(buildRoomPath('solo', 'ABC123', 'summary')).toBe('/solo/summary');

    expect(buildRoomPath('friends', 'abc123', 'lobby')).toBe('/room/ABC123/lobby');
    expect(buildRoomPath('friends', 'abc123', 'retention')).toBe('/room/ABC123/retentions');
    expect(buildRoomPath('friends', 'abc123', 'auction')).toBe('/room/ABC123/auction');
    expect(buildRoomPath('friends', 'abc123', 'summary')).toBe('/room/ABC123/summary');
  });

  it('builds landing paths cleanly', () => {
    expect(buildLandingPath('solo')).toBe('/');
    expect(buildLandingPath('friends')).toBe('/friends');
    expect(buildLandingPath('join', '')).toBe('/join');
    expect(buildLandingPath('join', 'AB')).toBe('/join');
    expect(buildLandingPath('join', 'abc123')).toBe('/room/ABC123');
  });
});
