import { describe, expect, it } from 'vitest';
import { AUCTION_SET_ORDER, TEAM_IDS } from '../../shared/rules.js';
import { loadPlayers, loadTeams } from '../../server/dataLoader.js';

const teams = loadTeams();
const players = loadPlayers();

describe('data/teams.json integrity', () => {
  it('contains all 10 IPL franchises with valid hex colors and logo URLs', () => {
    expect(teams).toHaveLength(10);
    const ids = new Set(teams.map((t) => t.id));
    for (const id of TEAM_IDS) {
      expect(ids.has(id)).toBe(true);
    }

    const hexRegex = /^#[0-9a-fA-F]{6}$/;
    for (const team of teams) {
      expect(team.name.length).toBeGreaterThan(2);
      expect(team.shortName.length).toBeGreaterThanOrEqual(2);
      expect(hexRegex.test(team.primaryColor)).toBe(true);
      expect(hexRegex.test(team.secondaryColor)).toBe(true);
      expect(hexRegex.test(team.accentColor)).toBe(true);
      expect(team.logoUrl.startsWith('https://')).toBe(true);
      expect(['balanced', 'pace', 'spin', 'batting']).toContain(team.homePitch);
    }
  });
});

describe('data/players.json integrity', () => {
  it('contains >= 150 unique real players covering all 7 auction sets', () => {
    expect(players.length).toBeGreaterThanOrEqual(150);
    const uniqueIds = new Set(players.map((p) => p.id));
    expect(uniqueIds.size).toBe(players.length);

    for (const set of AUCTION_SET_ORDER) {
      const count = players.filter((p) => p.set === set).length;
      expect(count, `Set ${set} should have players`).toBeGreaterThan(0);
    }
  });

  it('gives every franchise >= 6 previousTeamId players for retentions & RTM', () => {
    for (const teamId of TEAM_IDS) {
      const count = players.filter((p) => p.previousTeamId === teamId).length;
      expect(count, `Team ${teamId} previousTeamId count`).toBeGreaterThanOrEqual(6);
    }
  });

  it('has valid ratings, base prices, stats, roles, and photoUrl formats', () => {
    const validRoles = new Set(['BAT', 'BOWL', 'AR', 'WK']);
    const validSets = new Set(AUCTION_SET_ORDER);
    const validTeams = new Set<string>(TEAM_IDS);

    for (const p of players) {
      expect(p.id.length).toBeGreaterThan(0);
      expect(p.name.length).toBeGreaterThan(1);
      expect(validRoles.has(p.role)).toBe(true);
      expect(validSets.has(p.set)).toBe(true);
      expect(p.rating).toBeGreaterThanOrEqual(50);
      expect(p.rating).toBeLessThanOrEqual(99);
      expect(p.basePriceCr).toBeGreaterThanOrEqual(0.2);
      expect(p.basePriceCr).toBeLessThanOrEqual(2.5);
      if (p.previousTeamId !== null) {
        expect(validTeams.has(p.previousTeamId)).toBe(true);
      }

      // Stats sanity
      expect(p.iplStats.matches).toBeGreaterThanOrEqual(0);
      expect(p.iplStats.runs).toBeGreaterThanOrEqual(0);
      expect(p.iplStats.wickets).toBeGreaterThanOrEqual(0);
      expect(p.iplStats.strikeRate).toBeGreaterThanOrEqual(0);
      expect(p.iplStats.economy).toBeGreaterThanOrEqual(0);

      // Photo URL is either empty (stylized fallback) or valid HTTPS URL
      if (p.photoUrl !== '') {
        expect(p.photoUrl.startsWith('https://')).toBe(true);
      }
    }
  });
});
