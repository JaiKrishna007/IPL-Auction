import type {
  AcquiredPlayer,
  AuctionSet,
  Player,
  PlayerRole,
  PlayingXIResult,
  RoomConfig,
  TeamId,
  TeamState,
} from './types.js';

export const TEAM_IDS: TeamId[] = [
  'CSK',
  'MI',
  'RCB',
  'KKR',
  'SRH',
  'RR',
  'DC',
  'PBKS',
  'GT',
  'LSG',
];

export const AUCTION_SET_ORDER: AuctionSet[] = [
  'MARQUEE',
  'BATTERS',
  'ALL_ROUNDERS',
  'WICKETKEEPERS',
  'FAST_BOWLERS',
  'SPINNERS',
  'UNCAPPED',
];

export const SET_LABELS: Record<AuctionSet, string> = {
  MARQUEE: 'Marquee (M1)',
  BATTERS: 'Set 1 · Batters (BA1)',
  ALL_ROUNDERS: 'Set 2 · All-Rounders (AL1)',
  WICKETKEEPERS: 'Set 3 · Wicketkeepers (WK1)',
  FAST_BOWLERS: 'Set 4 · Fast Bowlers (FA1)',
  SPINNERS: 'Set 5 · Spinners (SP1)',
  UNCAPPED: 'Sets 6–10 · Uncapped',
};

export const RETENTION_CAPPED_SLABS = [18, 14, 11, 18, 14] as const;
export const RETENTION_UNCAPPED_COST = 4;
export const MAX_RETENTIONS_TOTAL = 6;
export const MAX_RETENTIONS_CAPPED = 5;
export const MAX_RETENTIONS_UNCAPPED = 2;
export const MIN_BID_FLOOR_CR = 0.3;

export function roundCrores(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function getNextBidAmount(
  currentBidCr: number,
  basePriceCr: number,
  hasBid: boolean,
): number {
  if (!hasBid) {
    return roundCrores(basePriceCr);
  }
  const current = roundCrores(currentBidCr);
  if (current < 1.0) {
    return roundCrores(current + 0.05);
  }
  if (current < 2.0) {
    return roundCrores(current + 0.1);
  }
  if (current < 5.0) {
    return roundCrores(current + 0.2);
  }
  return roundCrores(current + 0.25);
}

export interface RetentionBreakdownItem {
  playerId: string;
  name: string;
  isCapped: boolean;
  costCr: number;
  slabLabel: string;
}

export interface RetentionCostResult {
  valid: boolean;
  totalCostCr: number;
  rtmCardsLeft: number;
  breakdown: RetentionBreakdownItem[];
  error?: string;
}

export function calculateRetentionCost(
  retainedPlayers: Pick<Player, 'id' | 'name' | 'isCapped'>[],
): RetentionCostResult {
  if (retainedPlayers.length > MAX_RETENTIONS_TOTAL) {
    return {
      valid: false,
      totalCostCr: 0,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      breakdown: [],
      error: `Cannot retain more than ${MAX_RETENTIONS_TOTAL} players.`,
    };
  }

  const capped = retainedPlayers.filter((p) => p.isCapped);
  const uncapped = retainedPlayers.filter((p) => !p.isCapped);

  if (capped.length > MAX_RETENTIONS_CAPPED) {
    return {
      valid: false,
      totalCostCr: 0,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      breakdown: [],
      error: `Cannot retain more than ${MAX_RETENTIONS_CAPPED} capped players.`,
    };
  }

  if (uncapped.length > MAX_RETENTIONS_UNCAPPED) {
    return {
      valid: false,
      totalCostCr: 0,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      breakdown: [],
      error: `Cannot retain more than ${MAX_RETENTIONS_UNCAPPED} uncapped players.`,
    };
  }

  const breakdown: RetentionBreakdownItem[] = [];
  let total = 0;

  capped.forEach((player, idx) => {
    const cost = RETENTION_CAPPED_SLABS[idx] ?? 14;
    total = roundCrores(total + cost);
    breakdown.push({
      playerId: player.id,
      name: player.name,
      isCapped: true,
      costCr: cost,
      slabLabel: `Capped #${idx + 1}`,
    });
  });

  uncapped.forEach((player, idx) => {
    const cost = RETENTION_UNCAPPED_COST;
    total = roundCrores(total + cost);
    breakdown.push({
      playerId: player.id,
      name: player.name,
      isCapped: false,
      costCr: cost,
      slabLabel: `Uncapped #${idx + 1}`,
    });
  });

  return {
    valid: true,
    totalCostCr: roundCrores(total),
    rtmCardsLeft: Math.max(0, MAX_RETENTIONS_TOTAL - retainedPlayers.length),
    breakdown,
  };
}

export function getMinPurseReserve(
  team: Pick<TeamState, 'squad'>,
  config: Pick<RoomConfig, 'minSquadSize'>,
): number {
  const remainingSlotsAfterThis = Math.max(
    0,
    config.minSquadSize - (team.squad.length + 1),
  );
  return roundCrores(remainingSlotsAfterThis * MIN_BID_FLOOR_CR);
}

export interface EligibilityResult {
  allowed: boolean;
  reason?: string;
}

export function canTeamBid(
  team: Pick<TeamState, 'teamId' | 'purseCr' | 'squad' | 'overseasCount'>,
  player: Pick<Player, 'isOverseas'>,
  nextBidCr: number,
  config: Pick<RoomConfig, 'minSquadSize' | 'maxSquadSize' | 'maxOverseas'>,
  currentHighestBidderTeamId?: TeamId | null,
): EligibilityResult {
  if (currentHighestBidderTeamId && team.teamId === currentHighestBidderTeamId) {
    return { allowed: false, reason: 'Already the highest bidder.' };
  }
  if (team.squad.length >= config.maxSquadSize) {
    return { allowed: false, reason: `Squad is full (${config.maxSquadSize}/${config.maxSquadSize}).` };
  }
  if (player.isOverseas && team.overseasCount >= config.maxOverseas) {
    return { allowed: false, reason: `Overseas limit reached (${config.maxOverseas}/${config.maxOverseas}).` };
  }
  const reserve = getMinPurseReserve(team, config);
  const required = roundCrores(nextBidCr + reserve);
  if (roundCrores(team.purseCr) < required) {
    return {
      allowed: false,
      reason:
        reserve > 0
          ? `Insufficient purse (need ${formatCrores(required)} incl. ${formatCrores(reserve)} reserve).`
          : `Insufficient purse (need ${formatCrores(nextBidCr)}).`,
    };
  }
  return { allowed: true };
}

export function canTeamUseRtm(
  team: Pick<TeamState, 'purseCr' | 'squad' | 'overseasCount' | 'rtmCardsLeft'>,
  player: Pick<Player, 'isOverseas'>,
  currentBidCr: number,
  config: Pick<RoomConfig, 'minSquadSize' | 'maxSquadSize' | 'maxOverseas'>,
): EligibilityResult {
  if (team.rtmCardsLeft <= 0) {
    return { allowed: false, reason: 'No RTM cards remaining.' };
  }
  if (team.squad.length >= config.maxSquadSize) {
    return { allowed: false, reason: `Squad is full (${config.maxSquadSize}/${config.maxSquadSize}).` };
  }
  if (player.isOverseas && team.overseasCount >= config.maxOverseas) {
    return { allowed: false, reason: `Overseas limit reached (${config.maxOverseas}/${config.maxOverseas}).` };
  }
  const reserve = getMinPurseReserve(team, config);
  const required = roundCrores(currentBidCr + reserve);
  if (roundCrores(team.purseCr) < required) {
    return {
      allowed: false,
      reason:
        reserve > 0
          ? `Insufficient purse for RTM (need ${formatCrores(required)} incl. reserve).`
          : `Insufficient purse for RTM (need ${formatCrores(currentBidCr)}).`,
    };
  }
  return { allowed: true };
}

export function formatCrores(cr: number): string {
  const val = roundCrores(cr);
  if (val <= 0) {
    return '₹0';
  }
  if (val < 1) {
    const lakhs = Math.round(val * 100);
    return `₹${lakhs} L`;
  }
  return `₹${val.toFixed(2)} Cr`;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isPureSpinner(p: Player): boolean {
  const s = (p.bowlingStyle || '').toLowerCase();
  return s.includes('spin') || s.includes('orthodox') || s.includes('wrist') || s.includes('off') || s.includes('leg');
}

function battingContribution(p: AcquiredPlayer): number {
  const roleWeight = p.role === 'BAT' ? 1.0 : p.role === 'WK' ? 0.95 : p.role === 'AR' ? 0.8 : 0.25;
  const srBonus = clamp((p.iplStats.strikeRate - 110) * 0.2, 0, 12);
  const avgBonus = clamp((p.iplStats.avg - 15) * 0.25, 0, 10);
  return p.rating * roleWeight + srBonus + avgBonus;
}

function bowlingContribution(p: AcquiredPlayer): number {
  const roleWeight = p.role === 'BOWL' ? 1.0 : p.role === 'AR' ? 0.78 : 0.08;
  const wktBonus = clamp(p.iplStats.wickets * 0.08, 0, 10);
  const econBonus = p.iplStats.economy > 0 ? clamp((9.2 - p.iplStats.economy) * 4, -5, 10) : 0;
  return p.rating * roleWeight + wktBonus + econBonus;
}

export function selectBestPlayingXI(squad: AcquiredPlayer[], maxOverseas = 4): PlayingXIResult {
  const sorted = [...squad].sort((a, b) => b.rating - a.rating);
  const selected: AcquiredPlayer[] = [];
  const selectedIds = new Set<string>();
  let overseas = 0;

  const canAdd = (p: AcquiredPlayer): boolean => {
    if (selected.length >= 11 || selectedIds.has(p.id)) return false;
    if (p.isOverseas && overseas >= maxOverseas) return false;
    return true;
  };

  const add = (p: AcquiredPlayer): boolean => {
    if (!canAdd(p)) return false;
    selected.push(p);
    selectedIds.add(p.id);
    if (p.isOverseas) overseas += 1;
    return true;
  };

  const pickBest = (predicate: (p: AcquiredPlayer) => boolean, count: number) => {
    let added = 0;
    for (const p of sorted) {
      if (added >= count) break;
      if (predicate(p) && add(p)) {
        added += 1;
      }
    }
  };

  // Phase 1: Role skeleton for a balanced IPL XI
  pickBest((p) => p.role === 'WK', 1);
  pickBest((p) => p.role === 'BAT', 3);
  pickBest((p) => p.role === 'AR', 2);
  pickBest((p) => p.role === 'BOWL' && !isPureSpinner(p), 2);
  pickBest((p) => p.role === 'BOWL' && isPureSpinner(p), 1);

  // Phase 2: Ensure at least 4 dedicated bowling options if possible
  const currentBowlers = () => selected.filter((p) => p.role === 'BOWL').length;
  if (currentBowlers() < 3) {
    pickBest((p) => p.role === 'BOWL', 3 - currentBowlers());
  }

  // Phase 3: Fill remaining spots up to 11 by highest rating respecting overseas cap
  for (const p of sorted) {
    if (selected.length >= 11) break;
    add(p);
  }

  // Order XI logically: WK/BAT -> AR -> BOWL
  const roleOrder: Record<PlayerRole, number> = {
    BAT: 1,
    WK: 2,
    AR: 3,
    BOWL: 4,
  };
  selected.sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || b.rating - a.rating);

  const bench = sorted.filter((p) => !selectedIds.has(p.id));

  const roleCounts: Record<PlayerRole, number> = { BAT: 0, WK: 0, AR: 0, BOWL: 0 };
  for (const p of selected) {
    roleCounts[p.role] += 1;
  }

  const warnings: string[] = [];
  if (selected.length < 11) warnings.push(`Only ${selected.length} eligible players available for XI.`);
  if (roleCounts.WK === 0) warnings.push('No wicketkeeper in squad.');
  if (roleCounts.BOWL + roleCounts.AR < 5) warnings.push('Light on bowling options (< 5 bowlers/all-rounders).');
  if (roleCounts.BAT + roleCounts.WK < 4) warnings.push('Thin batting core (< 4 specialist batters/WK).');

  // Batting score (0-100) from top 7 batting contributors
  const topBat = [...selected]
    .map(battingContribution)
    .sort((a, b) => b - a)
    .slice(0, 7);
  const battingRaw = topBat.length > 0 ? topBat.reduce((s, v) => s + v, 0) / 7 : 0;
  const battingScore = Math.round(clamp(battingRaw * 1.02, 0, 100));

  // Bowling score (0-100) from top 5 bowling contributors
  const topBowl = [...selected]
    .map(bowlingContribution)
    .sort((a, b) => b - a)
    .slice(0, 5);
  const bowlingRaw = topBowl.length > 0 ? topBowl.reduce((s, v) => s + v, 0) / 5 : 0;
  const bowlingScore = Math.round(clamp(bowlingRaw * 1.05, 0, 100));

  // Balance score (0-100)
  let balance = 100;
  if (selected.length < 11) balance -= (11 - selected.length) * 10;
  if (roleCounts.WK === 0) balance -= 22;
  if (roleCounts.BAT + roleCounts.WK < 4) balance -= 15;
  if (roleCounts.BAT + roleCounts.WK > 7) balance -= 10;
  if (roleCounts.AR < 1) balance -= 12;
  if (roleCounts.AR >= 2 && roleCounts.AR <= 3) balance += 5;
  if (roleCounts.BOWL < 3) balance -= 15;
  if (roleCounts.BOWL + roleCounts.AR < 5) balance -= 18;
  const hasPace = selected.some((p) => (p.role === 'BOWL' || p.role === 'AR') && !isPureSpinner(p));
  const hasSpin = selected.some((p) => (p.role === 'BOWL' || p.role === 'AR') && isPureSpinner(p));
  if (!hasPace) balance -= 10;
  if (!hasSpin) balance -= 8;
  const balanceScore = Math.round(clamp(balance, 0, 100));

  const avgXiRating =
    selected.length > 0
      ? selected.reduce((s, p) => s + p.rating, 0) / selected.length
      : 0;
  const overallRating = Math.round(
    clamp(avgXiRating * 0.4 + battingScore * 0.22 + bowlingScore * 0.22 + balanceScore * 0.16, 0, 100),
  );

  return {
    xi: selected,
    bench,
    overseasCount: overseas,
    battingScore,
    bowlingScore,
    balanceScore,
    overallRating,
    roleCounts,
    warnings,
  };
}
