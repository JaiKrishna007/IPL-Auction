import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../../server/index.js';

describe('Dedicated REST API endpoints', () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl = '';

  beforeAll(async () => {
    server = createServer();
    await new Promise<void>((resolve) => {
      server.httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await server.close();
  });

  it('GET /api/health returns service status and dataset counts', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.status).toBe('ok');
    expect(body.teamsCount).toBe(10);
    expect(body.playersCount).toBe(180);
    expect(typeof body.uptimeSec).toBe('number');
  });

  it('GET /api/teams returns all 10 franchises with proxy logo URLs and CORS header', async () => {
    const res = await fetch(`${baseUrl}/api/teams`, {
      headers: { Origin: 'https://ipl-auction-mu-ten.vercel.app' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    const teams = await res.json();
    expect(teams).toHaveLength(10);
    for (const t of teams) {
      expect(t.logoUrl).toBe(`/api/team-logo/${t.id}`);
    }
  });

  it('GET /api/teams/:teamId returns single franchise with eligibleRetentionCount and 404 on invalid', async () => {
    const okRes = await fetch(`${baseUrl}/api/teams/CSK`);
    expect(okRes.status).toBe(200);
    const csk = await okRes.json();
    expect(csk.id).toBe('CSK');
    expect(csk.logoUrl).toBe('/api/team-logo/CSK');
    expect(csk.eligibleRetentionCount).toBeGreaterThanOrEqual(6);

    const badRes = await fetch(`${baseUrl}/api/teams/INVALID`);
    expect(badRes.status).toBe(404);
  });

  it('GET /api/teams/:teamId/retentions returns sorted retention pool and 2026 slabs', async () => {
    const res = await fetch(`${baseUrl}/api/teams/csk/retentions`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.team.id).toBe('CSK');
    expect(body.players.length).toBeGreaterThanOrEqual(6);
    expect(body.players.every((p: { previousTeamId: string }) => p.previousTeamId === 'CSK')).toBe(true);
    expect(body.players.some((p: { name: string }) => p.name === 'Sanju Samson')).toBe(true);
    expect(body.slabs.capped).toEqual([18, 14, 11, 18, 14]);
    expect(body.slabs.uncapped).toBe(4);
    expect(body.slabs.maxTotal).toBe(6);

    // Sorted capped-first
    const firstUncappedIdx = body.players.findIndex((p: { isCapped: boolean }) => !p.isCapped);
    if (firstUncappedIdx > 0) {
      expect(body.players.slice(0, firstUncappedIdx).every((p: { isCapped: boolean }) => p.isCapped)).toBe(true);
    }

    const badRes = await fetch(`${baseUrl}/api/teams/NOPE/retentions`);
    expect(badRes.status).toBe(404);
  });

  it('GET /api/team-logo/:teamId returns 404 for unknown team and valid status/CORP for CSK', async () => {
    const badRes = await fetch(`${baseUrl}/api/team-logo/INVALID`);
    expect(badRes.status).toBe(404);

    const res = await fetch(`${baseUrl}/api/team-logo/CSK`);
    expect([200, 502]).toContain(res.status);
    if (res.status === 200) {
      expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
      expect(res.headers.get('content-type')).toMatch(/^image\//);
    }
  });

  it('GET /api/players supports full list and query filters', async () => {
    const allRes = await fetch(`${baseUrl}/api/players`);
    expect(allRes.status).toBe(200);
    const all = await allRes.json();
    expect(all).toHaveLength(180);

    const marquee = await (await fetch(`${baseUrl}/api/players?set=MARQUEE`)).json();
    expect(marquee.length).toBeGreaterThan(10);
    expect(marquee.every((p: { set: string }) => p.set === 'MARQUEE')).toBe(true);

    const cskWk = await (await fetch(`${baseUrl}/api/players?role=WK&team=CSK`)).json();
    expect(cskWk.length).toBeGreaterThan(0);
    expect(cskWk.every((p: { role: string; previousTeamId: string }) => p.role === 'WK' && p.previousTeamId === 'CSK')).toBe(true);

    const overseas = await (await fetch(`${baseUrl}/api/players?overseas=true`)).json();
    expect(overseas.length).toBeGreaterThan(0);
    expect(overseas.every((p: { isOverseas: boolean }) => p.isOverseas === true)).toBe(true);

    const search = await (await fetch(`${baseUrl}/api/players?search=samson`)).json();
    expect(search.some((p: { name: string }) => p.name === 'Sanju Samson')).toBe(true);
  });

  it('GET /api/players/:playerId returns player details and 404 on unknown', async () => {
    const first = server.players[0];
    const okRes = await fetch(`${baseUrl}/api/players/${encodeURIComponent(first.id)}`);
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.id).toBe(first.id);
    expect(body.name).toBe(first.name);

    const badRes = await fetch(`${baseUrl}/api/players/does-not-exist`);
    expect(badRes.status).toBe(404);
  });

  it('GET /api/sets returns all 7 sets summing to 180 players', async () => {
    const res = await fetch(`${baseUrl}/api/sets`);
    expect(res.status).toBe(200);
    const sets = await res.json();
    expect(sets).toHaveLength(7);
    const total = sets.reduce((sum: number, s: { count: number }) => sum + s.count, 0);
    expect(total).toBe(180);
  });

  it('GET /api/rules returns official IPL 2026 slabs, bounds, and presets', async () => {
    const res = await fetch(`${baseUrl}/api/rules`);
    expect(res.status).toBe(200);
    const rules = await res.json();
    expect(rules.season).toBe(2026);
    expect(rules.bidSlabs).toHaveLength(4);
    expect(rules.retentionSlabs.capped).toEqual([18, 14, 11, 18, 14]);
    expect(rules.squadRules.maxOverseas).toBe(8);
    expect(rules.presets.mega.purseCr).toBe(120);
    expect(rules.presets.quick.purseCr).toBe(100);
  });

  it('GET /api/rooms/:roomCode validates unknown, Friends joinable, and Solo non-joinable rooms', async () => {
    const missing = await fetch(`${baseUrl}/api/rooms/ZZZZZZ`);
    expect(missing.status).toBe(404);

    const friends = server.roomManager.createRoom('api-test-host-1', {
      ownerName: 'Host',
      teamId: 'MI',
      sessionId: 'api-sess-1',
      config: { mode: 'friends', preset: 'mega', enableRetentions: true },
    });
    expect(friends.ok).toBe(true);
    const fRes = await fetch(`${baseUrl}/api/rooms/${friends.data!.roomCode}`);
    expect(fRes.status).toBe(200);
    const fBody = await fRes.json();
    expect(fBody.joinable).toBe(true);
    expect(fBody.mode).toBe('friends');
    expect(fBody.takenTeams).toEqual(['MI']);

    const solo = server.roomManager.createRoom('api-test-solo-1', {
      ownerName: 'Solo',
      teamId: 'CSK',
      sessionId: 'api-sess-2',
      config: { mode: 'solo', preset: 'quick', enableRetentions: false },
    });
    expect(solo.ok).toBe(true);
    const sRes = await fetch(`${baseUrl}/api/rooms/${solo.data!.roomCode}`);
    expect(sRes.status).toBe(200);
    const sBody = await sRes.json();
    expect(sBody.joinable).toBe(false);
    expect(sBody.mode).toBe('solo');
  });
});
