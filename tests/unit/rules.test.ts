import { describe, expect, it } from 'vitest';
import {
  MAX_RETENTIONS_CAPPED,
  MAX_RETENTIONS_TOTAL,
  MAX_RETENTIONS_UNCAPPED,
  RETENTION_CAPPED_SLABS,
  RETENTION_UNCAPPED_COST,
  calculateRetentionCost,
  canTeamBid,
  canTeamUseRtm,
  formatCrores,
  getMinPurseReserve,
  getNextBidAmount,
  roundCrores,
  selectBestPlayingXI,
} from '../../shared/rules.js';
import type { AcquiredPlayer, PlayerRole, RoomConfig, TeamState } from '../../shared/types.js';

function makeAcquiredPlayer(overrides: Partial<AcquiredPlayer> & { id: string; role: PlayerRole }): AcquiredPlayer {
  return {
    name: overrides.id,
    nationality: overrides.isOverseas ? 'Australia' : 'India',
    isOverseas: false,
    isCapped: true,
    battingStyle: 'Right-hand bat',
    bowlingStyle: overrides.role === 'BOWL' ? 'Right-arm fast' : 'None',
    set: 'BATTERS',
    basePriceCr: 2,
    previousTeamId: 'CSK',
    iplStats: {
      matches: 40,
      runs: overrides.role === 'BOWL' ? 50 : 1200,
      avg: overrides.role === 'BOWL' ? 8 : 34,
      strikeRate: overrides.role === 'BOWL' ? 95 : 142,
      wickets: overrides.role === 'BOWL' ? 48 : overrides.role === 'AR' ? 28 : 0,
      economy: overrides.role === 'BOWL' || overrides.role === 'AR' ? 7.6 : 0,
    },
    rating: 84,
    photoUrl: '',
    boughtPriceCr: 4,
    isRetained: false,
    isRtm: false,
    soldInSet: 'BATTERS',
    ...overrides,
  };
}

const baseConfig: Pick<RoomConfig, 'minSquadSize' | 'maxSquadSize' | 'maxOverseas'> = {
  minSquadSize: 18,
  maxSquadSize: 25,
  maxOverseas: 8,
};

function makeTeam(overrides: Partial<TeamState> = {}): TeamState {
  return {
    teamId: 'CSK',
    ownerName: 'Tester',
    isBot: false,
    connected: true,
    purseCr: 120,
    startingPurseCr: 120,
    rtmCardsLeft: 6,
    retentionsSubmitted: true,
    squad: [],
    overseasCount: 0,
    passedCurrent: false,
    ...overrides,
  };
}

describe('getNextBidAmount (IPL bid increment slabs)', () => {
  it('returns base price when no bid has been placed yet', () => {
    expect(getNextBidAmount(0.3, 0.3, false)).toBe(0.3);
    expect(getNextBidAmount(1.0, 0.75, false)).toBe(0.75);
    expect(getNextBidAmount(2.0, 2.0, false)).toBe(2.0);
  });

  it('increments by +0.05 Cr below 1.00 Cr', () => {
    expect(getNextBidAmount(0.3, 0.3, true)).toBe(0.35);
    expect(getNextBidAmount(0.75, 0.5, true)).toBe(0.8);
    expect(getNextBidAmount(0.95, 0.5, true)).toBe(1.0);
  });

  it('increments by +0.10 Cr from 1.00 Cr to 1.99 Cr', () => {
    expect(getNextBidAmount(1.0, 0.5, true)).toBe(1.1);
    expect(getNextBidAmount(1.5, 1.0, true)).toBe(1.6);
    expect(getNextBidAmount(1.9, 1.0, true)).toBe(2.0);
  });

  it('increments by +0.20 Cr from 2.00 Cr to 4.99 Cr', () => {
    expect(getNextBidAmount(2.0, 2.0, true)).toBe(2.2);
    expect(getNextBidAmount(3.4, 2.0, true)).toBe(3.6);
    expect(getNextBidAmount(4.8, 2.0, true)).toBe(5.0);
  });

  it('increments by +0.25 Cr at or above 5.00 Cr', () => {
    expect(getNextBidAmount(5.0, 2.0, true)).toBe(5.25);
    expect(getNextBidAmount(12.25, 2.0, true)).toBe(12.5);
    expect(getNextBidAmount(26.75, 2.0, true)).toBe(27.0);
  });

  it('avoids floating point drift across repeated increments', () => {
    let bid = 0.3;
    bid = getNextBidAmount(bid, 0.3, false);
    for (let i = 0; i < 40; i += 1) {
      bid = getNextBidAmount(bid, 0.3, true);
    }
    // 14 * 0.05 (0.3->1.0) + 10 * 0.10 (1.0->2.0) + 15 * 0.20 (2.0->5.0) + 1 * 0.25 = 5.25
    expect(bid).toBe(roundCrores(bid));
    expect(bid).toBe(5.25);
  });
});

describe('calculateRetentionCost (IPL 2025 slabs)', () => {
  it('handles 0 retentions leaving 6 RTM cards', () => {
    const res = calculateRetentionCost([]);
    expect(res.valid).toBe(true);
    expect(res.totalCostCr).toBe(0);
    expect(res.rtmCardsLeft).toBe(MAX_RETENTIONS_TOTAL);
    expect(res.breakdown).toHaveLength(0);
  });

  it('applies [18, 14, 11, 18, 14] slabs for capped players', () => {
    const capped = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i + 1}`,
      name: `Capped ${i + 1}`,
      isCapped: true,
    }));
    const res = calculateRetentionCost(capped);
    expect(res.valid).toBe(true);
    expect(res.breakdown.map((b) => b.costCr)).toEqual([...RETENTION_CAPPED_SLABS]);
    expect(res.totalCostCr).toBe(75);
    expect(res.rtmCardsLeft).toBe(1);
  });

  it('applies ₹4 Cr each for up to 2 uncapped players', () => {
    const uncapped = [
      { id: 'u1', name: 'Uncapped 1', isCapped: false },
      { id: 'u2', name: 'Uncapped 2', isCapped: false },
    ];
    const res = calculateRetentionCost(uncapped);
    expect(res.valid).toBe(true);
    expect(res.breakdown.map((b) => b.costCr)).toEqual([RETENTION_UNCAPPED_COST, RETENTION_UNCAPPED_COST]);
    expect(res.totalCostCr).toBe(8);
    expect(res.rtmCardsLeft).toBe(4);
  });

  it('allows mixed max 4 capped + 2 uncapped = 6 total with 0 RTMs', () => {
    const mix = [
      { id: 'c1', name: 'C1', isCapped: true },
      { id: 'c2', name: 'C2', isCapped: true },
      { id: 'c3', name: 'C3', isCapped: true },
      { id: 'c4', name: 'C4', isCapped: true },
      { id: 'u1', name: 'U1', isCapped: false },
      { id: 'u2', name: 'U2', isCapped: false },
    ];
    const res = calculateRetentionCost(mix);
    expect(res.valid).toBe(true);
    // 18 + 14 + 11 + 18 + 4 + 4 = 69
    expect(res.totalCostCr).toBe(69);
    expect(res.rtmCardsLeft).toBe(0);
  });

  it('rejects more than 6 total, more than 5 capped, or more than 2 uncapped', () => {
    const seven = Array.from({ length: 7 }, (_, i) => ({
      id: `p${i}`,
      name: `P${i}`,
      isCapped: i < 5,
    }));
    expect(calculateRetentionCost(seven).valid).toBe(false);

    const sixCapped = Array.from({ length: MAX_RETENTIONS_CAPPED + 1 }, (_, i) => ({
      id: `c${i}`,
      name: `C${i}`,
      isCapped: true,
    }));
    expect(calculateRetentionCost(sixCapped).valid).toBe(false);

    const threeUncapped = Array.from({ length: MAX_RETENTIONS_UNCAPPED + 1 }, (_, i) => ({
      id: `u${i}`,
      name: `U${i}`,
      isCapped: false,
    }));
    expect(calculateRetentionCost(threeUncapped).valid).toBe(false);
  });
});

describe('canTeamBid & canTeamUseRtm', () => {
  it('computes minimum purse reserve correctly', () => {
    const emptyTeam = makeTeam({ squad: [] });
    // After buying 1 player, 17 slots remain * 0.3 = 5.1 Cr
    expect(getMinPurseReserve(emptyTeam, baseConfig)).toBe(5.1);

    const nearlyMin = makeTeam({
      squad: Array.from({ length: 17 }, (_, i) => makeAcquiredPlayer({ id: `p${i}`, role: 'BAT' })),
    });
    expect(getMinPurseReserve(nearlyMin, baseConfig)).toBe(0);
  });

  it('prevents self-outbidding', () => {
    const team = makeTeam({ teamId: 'MI' });
    const res = canTeamBid(team, { isOverseas: false }, 2.2, baseConfig, 'MI');
    expect(res.allowed).toBe(false);
    expect(res.reason).toMatch(/highest bidder/i);
  });

  it('enforces max 25 squad limit', () => {
    const fullSquad = Array.from({ length: 25 }, (_, i) => makeAcquiredPlayer({ id: `p${i}`, role: 'BAT' }));
    const team = makeTeam({ squad: fullSquad });
    expect(canTeamBid(team, { isOverseas: false }, 0.3, baseConfig, 'RCB').allowed).toBe(false);
    expect(canTeamUseRtm(team, { isOverseas: false }, 1.0, baseConfig).allowed).toBe(false);
  });

  it('enforces max 8 overseas limit only for overseas players', () => {
    const team = makeTeam({ overseasCount: 8 });
    expect(canTeamBid(team, { isOverseas: true }, 2.0, baseConfig, 'RCB').allowed).toBe(false);
    expect(canTeamBid(team, { isOverseas: false }, 2.0, baseConfig, 'RCB').allowed).toBe(true);
    expect(canTeamUseRtm(team, { isOverseas: true }, 2.0, baseConfig).allowed).toBe(false);
    expect(canTeamUseRtm(team, { isOverseas: false }, 2.0, baseConfig).allowed).toBe(true);
  });

  it('enforces purse reserve requirement', () => {
    const team = makeTeam({ purseCr: 6.0, squad: [] }); // reserve = 5.1, max single bid = 0.9
    expect(canTeamBid(team, { isOverseas: false }, 0.9, baseConfig, 'KKR').allowed).toBe(true);
    expect(canTeamBid(team, { isOverseas: false }, 0.95, baseConfig, 'KKR').allowed).toBe(false);
    expect(canTeamUseRtm(team, { isOverseas: false }, 0.95, baseConfig).allowed).toBe(false);
  });

  it('rejects RTM when no RTM cards remain', () => {
    const team = makeTeam({ rtmCardsLeft: 0, purseCr: 80 });
    const res = canTeamUseRtm(team, { isOverseas: false }, 5.0, baseConfig);
    expect(res.allowed).toBe(false);
    expect(res.reason).toMatch(/no rtm/i);
  });
});

describe('formatCrores', () => {
  it('formats zero, lakhs, and crores cleanly', () => {
    expect(formatCrores(0)).toBe('₹0');
    expect(formatCrores(-1)).toBe('₹0');
    expect(formatCrores(0.3)).toBe('₹30 L');
    expect(formatCrores(0.75)).toBe('₹75 L');
    expect(formatCrores(1)).toBe('₹1.00 Cr');
    expect(formatCrores(18.25)).toBe('₹18.25 Cr');
  });
});

describe('selectBestPlayingXI', () => {
  it('selects balanced XI with <= 4 overseas, WK preference, and scores in 0..100', () => {
    const squad: AcquiredPlayer[] = [
      makeAcquiredPlayer({ id: 'wk1', role: 'WK', rating: 88, isOverseas: false }),
      makeAcquiredPlayer({ id: 'bat1', role: 'BAT', rating: 92, isOverseas: false }),
      makeAcquiredPlayer({ id: 'bat2', role: 'BAT', rating: 90, isOverseas: true }),
      makeAcquiredPlayer({ id: 'bat3', role: 'BAT', rating: 86, isOverseas: false }),
      makeAcquiredPlayer({ id: 'bat4', role: 'BAT', rating: 89, isOverseas: true }),
      makeAcquiredPlayer({ id: 'ar1', role: 'AR', rating: 91, isOverseas: true }),
      makeAcquiredPlayer({ id: 'ar2', role: 'AR', rating: 85, isOverseas: false }),
      makeAcquiredPlayer({ id: 'ar3', role: 'AR', rating: 87, isOverseas: true }),
      makeAcquiredPlayer({ id: 'b1', role: 'BOWL', rating: 93, isOverseas: true, bowlingStyle: 'Right-arm fast' }),
      makeAcquiredPlayer({ id: 'b2', role: 'BOWL', rating: 88, isOverseas: false, bowlingStyle: 'Right-arm fast' }),
      makeAcquiredPlayer({ id: 'b3', role: 'BOWL', rating: 87, isOverseas: true, bowlingStyle: 'Leg spin' }),
      makeAcquiredPlayer({ id: 'b4', role: 'BOWL', rating: 82, isOverseas: false, bowlingStyle: 'Left-arm orthodox spin' }),
      makeAcquiredPlayer({ id: 'b5', role: 'BOWL', rating: 80, isOverseas: false, bowlingStyle: 'Right-arm medium' }),
    ];

    const result = selectBestPlayingXI(squad, 4);
    expect(result.xi).toHaveLength(11);
    expect(result.bench).toHaveLength(2);
    expect(result.overseasCount).toBeLessThanOrEqual(4);
    expect(result.xi.filter((p) => p.isOverseas)).toHaveLength(result.overseasCount);
    expect(result.roleCounts.WK).toBeGreaterThanOrEqual(1);
    expect(result.battingScore).toBeGreaterThanOrEqual(0);
    expect(result.battingScore).toBeLessThanOrEqual(100);
    expect(result.bowlingScore).toBeGreaterThanOrEqual(0);
    expect(result.bowlingScore).toBeLessThanOrEqual(100);
    expect(result.balanceScore).toBeGreaterThanOrEqual(0);
    expect(result.balanceScore).toBeLessThanOrEqual(100);
    expect(result.overallRating).toBeGreaterThanOrEqual(0);
    expect(result.overallRating).toBeLessThanOrEqual(100);
  });

  it('adds warnings when squad is under 11 or missing wicketkeeper', () => {
    const squad: AcquiredPlayer[] = [
      makeAcquiredPlayer({ id: 'bat1', role: 'BAT', rating: 80 }),
      makeAcquiredPlayer({ id: 'b1', role: 'BOWL', rating: 80 }),
    ];
    const result = selectBestPlayingXI(squad, 4);
    expect(result.xi).toHaveLength(2);
    expect(result.warnings.some((w) => w.includes('Only 2'))).toBe(true);
    expect(result.warnings.some((w) => w.toLowerCase().includes('wicketkeeper'))).toBe(true);
  });
});
