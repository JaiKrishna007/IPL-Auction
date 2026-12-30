import { describe, expect, it } from 'vitest';
import {
  MAX_RETENTIONS_CAPPED,
  MAX_RETENTIONS_TOTAL,
  MAX_RETENTIONS_UNCAPPED,
  TEAM_IDS,
  calculateRetentionCost,
  getMinPurseReserve,
  roundCrores,
} from '../../shared/rules.js';
import type { Player, RoomConfig, RoomState, TeamId, TeamState } from '../../shared/types.js';
import { loadPlayers } from '../../server/dataLoader.js';
import {
  chooseBotRetentions,
  decideBotBid,
  decideBotRtmCounter,
  decideBotRtmDecision,
  decideBotRtmMatch,
  evaluatePlayerForBot,
  selectLotBotContenders,
} from '../../server/engine/BotAI.js';

function makeConfig(overrides: Partial<RoomConfig> = {}): RoomConfig {
  return {
    mode: 'solo',
    preset: 'mega',
    purseCr: 120,
    bidTimerSec: 12,
    enableRetentions: true,
    fillWithBots: true,
    minSquadSize: 18,
    maxSquadSize: 25,
    maxOverseas: 8,
    ...overrides,
  };
}

function makeTeam(teamId: TeamId, config: RoomConfig, overrides: Partial<TeamState> = {}): TeamState {
  return {
    teamId,
    ownerName: `${teamId} AI`,
    isBot: true,
    connected: true,
    purseCr: config.purseCr,
    startingPurseCr: config.purseCr,
    rtmCardsLeft: MAX_RETENTIONS_TOTAL,
    retentionsSubmitted: false,
    squad: [],
    overseasCount: 0,
    passedCurrent: false,
    ...overrides,
  };
}

function makeRoomState(team: TeamState, config: RoomConfig): RoomState {
  return {
    roomCode: 'BOTTST',
    createdAt: Date.now(),
    hostSessionId: 'host',
    config,
    phase: 'auction',
    teams: { [team.teamId]: team } as Record<TeamId, TeamState>,
    auction: null,
    unsoldPlayers: [],
    recentSales: [],
    log: [],
  };
}

const players = loadPlayers();

describe('BotAI.chooseBotRetentions', () => {
  it('selects valid IPL 2025 retentions leaving healthy purse and >=1 RTM for all 10 teams (Mega)', () => {
    const config = makeConfig({ preset: 'mega', purseCr: 120 });

    for (const teamId of TEAM_IDS) {
      const team = makeTeam(teamId, config);
      const eligible = players.filter((p) => p.previousTeamId === teamId);
      const chosen = chooseBotRetentions(team, eligible, config);

      expect(chosen.length).toBeGreaterThanOrEqual(1);
      expect(chosen.length).toBeLessThan(MAX_RETENTIONS_TOTAL); // leaves >= 1 RTM card
      expect(chosen.filter((p) => p.isCapped).length).toBeLessThanOrEqual(MAX_RETENTIONS_CAPPED);
      expect(chosen.filter((p) => !p.isCapped).length).toBeLessThanOrEqual(MAX_RETENTIONS_UNCAPPED);
      expect(chosen.every((p) => p.previousTeamId === teamId)).toBe(true);

      const uniqueIds = new Set(chosen.map((p) => p.id));
      expect(uniqueIds.size).toBe(chosen.length);

      const cost = calculateRetentionCost(chosen);
      expect(cost.valid).toBe(true);
      expect(cost.rtmCardsLeft).toBeGreaterThanOrEqual(1);
      expect(roundCrores(config.purseCr - cost.totalCostCr)).toBeGreaterThan(40);
    }
  });

  it('respects smaller Quick preset purse (100 Cr)', () => {
    const config = makeConfig({ preset: 'quick', purseCr: 100 });
    for (const teamId of TEAM_IDS) {
      const team = makeTeam(teamId, config);
      const eligible = players.filter((p) => p.previousTeamId === teamId);
      const chosen = chooseBotRetentions(team, eligible, config);
      const cost = calculateRetentionCost(chosen);
      expect(cost.valid).toBe(true);
      const minReserve = getMinPurseReserve(
        {
          squad: chosen.map((p) => ({
            ...p,
            boughtPriceCr: 0,
            isRetained: true,
            isRtm: false,
            soldInSet: 'RETENTION',
          })),
        },
        config,
      );
      expect(roundCrores(config.purseCr - cost.totalCostCr)).toBeGreaterThanOrEqual(minReserve);
    }
  });
});

describe('BotAI.evaluatePlayerForBot & decideBotBid', () => {
  const starPlayer: Player = players.find((p) => p.set === 'MARQUEE' && !p.isOverseas) ?? players[0];
  const overseasPlayer: Player = players.find((p) => p.isOverseas && p.rating >= 88) ?? players[1];

  it('values star players higher than low-rated players and stays within disposable purse', () => {
    const config = makeConfig();
    const team = makeTeam('RCB', config, { purseCr: 90 });
    const room = makeRoomState(team, config);
    const lowPlayer = [...players].sort((a, b) => a.rating - b.rating)[0];

    const starVal = evaluatePlayerForBot(team, starPlayer, room, 0);
    const lowVal = evaluatePlayerForBot(team, lowPlayer, room, 0);
    expect(starVal).toBeGreaterThan(lowVal);

    const reserve = getMinPurseReserve(team, config);
    expect(starVal).toBeLessThanOrEqual(roundCrores(team.purseCr - reserve));
  });

  it('refuses overseas players when at max 8 overseas cap', () => {
    const config = makeConfig();
    const team = makeTeam('MI', config, { overseasCount: 8, purseCr: 80 });
    const room = makeRoomState(team, config);

    expect(evaluatePlayerForBot(team, overseasPlayer, room, 0)).toBe(0);
    expect(decideBotBid(team, overseasPlayer, overseasPlayer.basePriceCr, room)).toBe(false);
  });

  it('never bids when squad is full or purse violates reserve', () => {
    const config = makeConfig();
    const fullTeam = makeTeam('CSK', config, {
      purseCr: 50,
      squad: Array.from({ length: 25 }, (_, i) => ({
        ...starPlayer,
        id: `filled-${i}`,
        boughtPriceCr: 1,
        isRetained: false,
        isRtm: false,
        soldInSet: 'MARQUEE',
      })),
    });
    expect(decideBotBid(fullTeam, starPlayer, 2, makeRoomState(fullTeam, config))).toBe(false);

    const brokeTeam = makeTeam('SRH', config, { purseCr: 5.2, squad: [] }); // reserve 5.1 -> max bid 0.1
    expect(decideBotBid(brokeTeam, starPlayer, 0.3, makeRoomState(brokeTeam, config))).toBe(false);
  });

  it('caps bot valuations realistically and limits lot contenders to at most 3 bots', () => {
    const config = makeConfig({ purseCr: 120 });
    const teams = {} as Record<TeamId, TeamState>;
    for (const id of TEAM_IDS) {
      teams[id] = makeTeam(id, config, { purseCr: 85 });
    }
    const fullRoom: RoomState = {
      roomCode: 'CAP999',
      createdAt: Date.now(),
      hostSessionId: 'h',
      config,
      phase: 'auction',
      teams,
      auction: null,
      unsoldPlayers: [],
      recentSales: [],
      log: [],
    };

    // Even a marquee star stays <= ~₹25.2 Cr (21% of ₹120 Cr Mega purse)
    for (const id of TEAM_IDS) {
      const val = evaluatePlayerForBot(teams[id], starPlayer, fullRoom);
      expect(val).toBeLessThanOrEqual(roundCrores(config.purseCr * 0.21));
    }

    // Mid-tier player (~80 rating) stays realistic (<= ₹6 Cr)
    const midPlayer = players.find((p) => p.rating >= 78 && p.rating <= 82) ?? players[100];
    for (const id of TEAM_IDS) {
      const val = evaluatePlayerForBot(teams[id], midPlayer, fullRoom);
      expect(val).toBeLessThanOrEqual(6.0);
    }

    // Contenders capped at 2 for mid-tier, at most 3 for marquee (never all 9/10 bots)
    const marqueeContenders = selectLotBotContenders(starPlayer, fullRoom);
    expect(marqueeContenders.length).toBeGreaterThanOrEqual(1);
    expect(marqueeContenders.length).toBeLessThanOrEqual(3);

    // Across multiple marquee stars, different franchises compete (no identical tie-clipping)
    const marqueeStars = players.filter((p) => p.set === 'MARQUEE').slice(0, 8);
    const contenderCombos = new Set(
      marqueeStars.map((p) => selectLotBotContenders(p, fullRoom).join(',')),
    );
    expect(contenderCombos.size).toBeGreaterThanOrEqual(3);

    const midContenders = selectLotBotContenders(midPlayer, fullRoom);
    expect(midContenders.length).toBeLessThanOrEqual(2);
  });
});

describe('BotAI RTM helpers', () => {
  const starOverseas = players.find((p) => p.isOverseas && p.rating >= 90) ?? players[0];

  it('uses RTM on bargain price and declines when out of cards or overpriced', () => {
    const config = makeConfig();
    const team = makeTeam('MI', config, { purseCr: 90, rtmCardsLeft: 2 });
    const room = makeRoomState(team, config);

    expect(decideBotRtmDecision(team, starOverseas, 2.0, room)).toBe('use');
    expect(decideBotRtmDecision(team, starOverseas, 80.0, room)).toBe('decline');

    const noCards = makeTeam('MI', config, { purseCr: 90, rtmCardsLeft: 0 });
    expect(decideBotRtmDecision(noCards, starOverseas, 2.0, makeRoomState(noCards, config))).toBe('decline');
  });

  it('counter-bids >= current bid and respects purse affordability', () => {
    const config = makeConfig();
    const richTeam = makeTeam('RCB', config, { purseCr: 100 });
    const raised = decideBotRtmCounter(richTeam, starOverseas, 3.0, makeRoomState(richTeam, config));
    expect(raised).toBeGreaterThanOrEqual(3.0);
    expect(raised).toBeLessThanOrEqual(100);

    const tightTeam = makeTeam('RCB', config, { purseCr: 8.5, squad: [] });
    const held = decideBotRtmCounter(tightTeam, starOverseas, 3.0, makeRoomState(tightTeam, config));
    expect(held).toBe(3.0);
  });

  it('matches reasonable raised bids and walks away on excessive raises', () => {
    const config = makeConfig();
    const team = makeTeam('CSK', config, { purseCr: 90, rtmCardsLeft: 2 });
    const room = makeRoomState(team, config);

    expect(decideBotRtmMatch(team, starOverseas, 2.5, room)).toBe('match');
    expect(decideBotRtmMatch(team, starOverseas, 75.0, room)).toBe('walk_away');
  });
});
