import {
  MAX_RETENTIONS_CAPPED,
  MAX_RETENTIONS_TOTAL,
  MAX_RETENTIONS_UNCAPPED,
  RETENTION_CAPPED_SLABS,
  RETENTION_UNCAPPED_COST,
  calculateRetentionCost,
  canTeamBid,
  canTeamUseRtm,
  getMinPurseReserve,
  getNextBidAmount,
  roundCrores,
} from '../../shared/rules.js';
import type {
  HomePitch,
  Player,
  PlayerRole,
  RoomConfig,
  RoomState,
  TeamId,
  TeamState,
} from '../../shared/types.js';

interface BotPersonality {
  aggression: number; // multiplier on max bid
  marqueeBias: number; // bonus on high-rated marquee players
  loyaltyBias: number; // bonus on previousTeamId players
  homePitch: HomePitch;
  youthBias: number; // bonus on young / uncapped players
  preferredRetentions: number; // target 3..5 retentions
}

const BOT_PERSONALITIES: Record<TeamId, BotPersonality> = {
  CSK: {
    aggression: 0.96,
    marqueeBias: 1.04,
    loyaltyBias: 1.18,
    homePitch: 'spin',
    youthBias: 0.94,
    preferredRetentions: 4,
  },
  MI: {
    aggression: 1.04,
    marqueeBias: 1.1,
    loyaltyBias: 1.16,
    homePitch: 'pace',
    youthBias: 1.02,
    preferredRetentions: 4,
  },
  RCB: {
    aggression: 1.1,
    marqueeBias: 1.14,
    loyaltyBias: 1.08,
    homePitch: 'batting',
    youthBias: 1.0,
    preferredRetentions: 3,
  },
  KKR: {
    aggression: 1.01,
    marqueeBias: 1.05,
    loyaltyBias: 1.12,
    homePitch: 'balanced',
    youthBias: 1.04,
    preferredRetentions: 4,
  },
  SRH: {
    aggression: 1.06,
    marqueeBias: 1.08,
    loyaltyBias: 1.09,
    homePitch: 'batting',
    youthBias: 1.03,
    preferredRetentions: 4,
  },
  RR: {
    aggression: 0.97,
    marqueeBias: 1.02,
    loyaltyBias: 1.1,
    homePitch: 'balanced',
    youthBias: 1.08,
    preferredRetentions: 4,
  },
  DC: {
    aggression: 1.0,
    marqueeBias: 1.06,
    loyaltyBias: 1.05,
    homePitch: 'batting',
    youthBias: 1.05,
    preferredRetentions: 3,
  },
  PBKS: {
    aggression: 1.12,
    marqueeBias: 1.12,
    loyaltyBias: 1.0,
    homePitch: 'pace',
    youthBias: 1.02,
    preferredRetentions: 3,
  },
  GT: {
    aggression: 0.98,
    marqueeBias: 1.04,
    loyaltyBias: 1.1,
    homePitch: 'pace',
    youthBias: 1.03,
    preferredRetentions: 4,
  },
  LSG: {
    aggression: 1.02,
    marqueeBias: 1.06,
    loyaltyBias: 1.07,
    homePitch: 'spin',
    youthBias: 1.04,
    preferredRetentions: 4,
  },
};

const TARGET_ROLE_COUNTS: Record<PlayerRole, number> = {
  WK: 2,
  BAT: 5,
  AR: 5,
  BOWL: 6,
};

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function isSpinner(player: Player): boolean {
  if (player.set === 'SPINNERS') return true;
  const style = (player.bowlingStyle || '').toLowerCase();
  return (
    style.includes('spin') ||
    style.includes('orthodox') ||
    style.includes('wrist') ||
    style.includes('off') ||
    style.includes('leg')
  );
}

/**
 * Deterministic hash noise in [-1, 1] so bots don't wildly flip-flop
 * their valuation across ticks for the same player.
 */
function deterministicNoise(seedKey: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i += 1) {
    hash ^= seedKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const normalized = ((hash >>> 0) % 10000) / 10000;
  return normalized * 2 - 1;
}

/**
 * Base market price curve (calibrated for ₹120 Cr Mega purse so stars
 * settle realistically in ₹10–20 Cr and mid-tier players in ₹1–6 Cr).
 */
function baseMarketValueCr(player: Player): number {
  const r = clamp(player.rating, 60, 99);
  let value: number;
  if (r >= 95) {
    value = 9.5 + (r - 95) * 1.6;
  } else if (r >= 90) {
    value = 5.5 + (r - 90) * 0.8;
  } else if (r >= 84) {
    value = 2.8 + (r - 84) * 0.45;
  } else if (r >= 77) {
    value = 1.0 + (r - 77) * 0.25;
  } else if (r >= 70) {
    value = 0.4 + (r - 70) * 0.09;
  } else {
    value = 0.3 + Math.max(0, r - 64) * 0.03;
  }

  // Modest role scarcity bump
  if (player.role === 'AR') value *= 1.06;
  else if (player.role === 'WK') value *= 1.04;

  // Uncapped players generally go cheaper than equivalent capped rating
  if (!player.isCapped) {
    value *= 0.72;
  }

  return Math.max(player.basePriceCr * 0.85, value);
}

function getSquadRoleCounts(team: TeamState): Record<PlayerRole, number> {
  const counts: Record<PlayerRole, number> = { BAT: 0, WK: 0, AR: 0, BOWL: 0 };
  for (const p of team.squad) {
    counts[p.role] += 1;
  }
  return counts;
}

/**
 * Choose 3–5 core high-value players for a bot franchise from its previousTeamId pool,
 * respecting max 6 total / max 5 capped / max 2 uncapped and leaving a healthy purse
 * so 1–3 RTM cards remain available.
 */
export function chooseBotRetentions(
  team: TeamState,
  eligiblePlayers: Player[],
  config: RoomConfig,
): Player[] {
  if (eligiblePlayers.length === 0) return [];

  const personality = BOT_PERSONALITIES[team.teamId];
  const targetCount = clamp(personality.preferredRetentions, 3, 5);
  const pool = eligiblePlayers.filter((p) => p.previousTeamId === team.teamId);
  if (pool.length === 0) return [];

  const scorePlayer = (p: Player): number => {
    const market = baseMarketValueCr(p);
    const slabCost = p.isCapped ? 14 : RETENTION_UNCAPPED_COST;
    const valueOverCost = market - slabCost * 0.75;
    const ageBonus = p.age ? (p.age <= 27 ? 2.2 : p.age >= 35 ? -2.0 : 0.4) : 0;
    const roleBonus = p.role === 'AR' || p.role === 'WK' ? 1.5 : 0;
    const noise = deterministicNoise(`${team.teamId}:ret:${p.id}`) * 1.4;
    return p.rating * 0.55 + valueOverCost * 1.35 + ageBonus + roleBonus + noise;
  };

  const rankedCapped = pool
    .filter((p) => p.isCapped)
    .sort((a, b) => scorePlayer(b) - scorePlayer(a));
  const rankedUncapped = pool
    .filter((p) => !p.isCapped)
    .sort((a, b) => scorePlayer(b) - scorePlayer(a));

  const selected: Player[] = [];
  const minPurseAfterRetention = Math.max(
    config.purseCr * 0.42,
    config.minSquadSize * 0.6,
  );

  // Pick up to 1-2 strong uncapped players first (great ₹4 Cr value)
  const maxUncappedToTake = Math.min(
    MAX_RETENTIONS_UNCAPPED,
    rankedUncapped.length,
    Math.random() < 0.55 ? 1 : 2,
  );
  const cappedGoal = Math.min(
    MAX_RETENTIONS_CAPPED,
    rankedCapped.length,
    Math.max(2, targetCount - maxUncappedToTake),
  );

  const tryAdd = (player: Player): boolean => {
    if (selected.length >= MAX_RETENTIONS_TOTAL) return false;
    const cappedNow = selected.filter((p) => p.isCapped).length;
    const uncappedNow = selected.filter((p) => !p.isCapped).length;
    if (player.isCapped && cappedNow >= MAX_RETENTIONS_CAPPED) return false;
    if (!player.isCapped && uncappedNow >= MAX_RETENTIONS_UNCAPPED) return false;

    const candidate = [...selected, player];
    const cost = calculateRetentionCost(candidate);
    if (!cost.valid) return false;

    const projectedPurse = roundCrores(team.startingPurseCr - cost.totalCostCr);
    const minReserve = getMinPurseReserve(
      { squad: candidate.map((p) => ({ ...p, boughtPriceCr: 0, isRetained: true, isRtm: false, soldInSet: 'RETENTION' })) },
      config,
    );
    if (projectedPurse < Math.max(minPurseAfterRetention, minReserve + 8)) {
      return false;
    }
    selected.push(player);
    return true;
  };

  // Add top capped stars worth their retention slab
  for (let i = 0; i < rankedCapped.length && selected.length < cappedGoal; i += 1) {
    const p = rankedCapped[i];
    const nextSlab = RETENTION_CAPPED_SLABS[selected.filter((x) => x.isCapped).length] ?? 14;
    if (p.rating < 77 && nextSlab >= 11) continue;
    tryAdd(p);
  }

  // Add top uncapped value steals (₹4 Cr)
  for (let i = 0; i < rankedUncapped.length && selected.filter((x) => !x.isCapped).length < maxUncappedToTake; i += 1) {
    const p = rankedUncapped[i];
    if (p.rating >= 69) {
      tryAdd(p);
    }
  }

  // Ensure at least 3 retentions if eligible & affordable so bots feel authentic
  if (selected.length < 3) {
    const remaining = [...rankedCapped, ...rankedUncapped].filter(
      (p) => !selected.some((s) => s.id === p.id),
    );
    for (const p of remaining) {
      if (selected.length >= 3) break;
      tryAdd(p);
    }
  }

  // Keep at least 1 RTM card available (never retain all 6 automatically)
  while (selected.length >= MAX_RETENTIONS_TOTAL) {
    selected.pop();
  }

  return selected;
}

/**
 * Evaluate maximum realistic bid in crores for a bot team on a given player.
 */
export function evaluatePlayerForBot(
  team: TeamState,
  player: Player,
  roomState: RoomState,
  noiseOverride?: number,
): number {
  const personality = BOT_PERSONALITIES[team.teamId];
  const { config } = roomState;

  const purseScale = clamp(config.purseCr / 120, 0.5, 1.4);
  const baseValue = baseMarketValueCr(player) * purseScale;

  // Accumulate contextual multipliers into one modifier and clamp to prevent runaway compounding
  let modifier = personality.aggression;
  if (player.set === 'MARQUEE' || player.rating >= 90) {
    modifier *= personality.marqueeBias;
  }

  // Home pitch affinity
  if (personality.homePitch === 'spin' && isSpinner(player)) {
    modifier *= 1.1;
  } else if (personality.homePitch === 'pace' && player.role === 'BOWL' && !isSpinner(player)) {
    modifier *= 1.08;
  } else if (personality.homePitch === 'batting' && (player.role === 'BAT' || player.role === 'WK')) {
    modifier *= 1.06;
  }

  // Youth / uncapped preference
  if (!player.isCapped || (player.age && player.age <= 24)) {
    modifier *= personality.youthBias;
  }

  // Loyalty factor for former player
  if (player.previousTeamId === team.teamId) {
    modifier *= personality.loyaltyBias;
  }

  // Positional need factor
  const roleCounts = getSquadRoleCounts(team);
  const currentRoleCount = roleCounts[player.role];
  const targetRoleCount = TARGET_ROLE_COUNTS[player.role];
  if (player.role === 'WK' && currentRoleCount === 0) {
    modifier *= 1.18;
  } else if (currentRoleCount < targetRoleCount) {
    modifier *= 1 + (targetRoleCount - currentRoleCount) * 0.03;
  } else if (currentRoleCount >= targetRoleCount + 2) {
    modifier *= 0.62;
  } else {
    modifier *= 0.82;
  }

  // Overseas slot scarcity factor
  const overseasLeft = config.maxOverseas - team.overseasCount;
  if (player.isOverseas) {
    if (overseasLeft <= 0) return 0;
    if (overseasLeft <= 2 && player.rating < 86) {
      modifier *= 0.7;
    } else if (overseasLeft <= 2 && player.rating >= 90) {
      modifier *= 1.04;
    }
  }

  // Controlled variance so different bots value players differently
  const noise =
    noiseOverride !== undefined
      ? clamp(noiseOverride, -1, 1)
      : deterministicNoise(`${roomState.roomCode}:${player.id}:${team.teamId}`);
  modifier *= 1 + noise * 0.14;

  // If we already have a full min squad and player isn't elite, tighten sharply
  if (team.squad.length >= config.minSquadSize && player.rating < 84) {
    modifier *= 0.68;
  }

  modifier = clamp(modifier, 0.55, 1.38);
  const value = baseValue * modifier;

  // Budget & per-slot purse discipline
  const reserve = getMinPurseReserve(team, config);
  const disposable = Math.max(0, roundCrores(team.purseCr - reserve));
  const slotsToMin = Math.max(1, config.minSquadSize - team.squad.length);
  const avgPerSlot = disposable / slotsToMin;

  let maxSpendRatio: number;
  let slotMultiple: number;
  if (player.rating >= 93) {
    maxSpendRatio = 0.3;
    slotMultiple = 3.0;
  } else if (player.rating >= 88) {
    maxSpendRatio = 0.24;
    slotMultiple = 2.2;
  } else if (player.rating >= 82) {
    maxSpendRatio = 0.17;
    slotMultiple = 1.6;
  } else {
    maxSpendRatio = 0.11;
    slotMultiple = 1.15;
  }

  // Late-stage squad filling allows more flexibility per remaining slot
  if (slotsToMin <= 4) {
    maxSpendRatio = Math.min(0.55, maxSpendRatio + 0.14);
    slotMultiple += 0.8;
  }
  // If squad is still very empty and purse is low, tighten spend sharply
  if (slotsToMin >= 10 && disposable < config.purseCr * 0.35) {
    maxSpendRatio *= 0.65;
    slotMultiple *= 0.8;
  }

  const hardCeiling = config.purseCr * 0.21; // ~₹25.2 Cr on ₹120 Cr Mega / ₹21 Cr on ₹100 Cr Quick
  // Apply per-team personality & per-lot variance to the soft budget cap so
  // different franchises never clip to the exact same rupee ceiling.
  const capVariance = clamp(
    0.84 + 0.16 * personality.aggression + noise * 0.14,
    0.72,
    1.22,
  );
  const softBudgetCap =
    Math.min(disposable * maxSpendRatio, avgPerSlot * slotMultiple) * capVariance;
  const budgetCap = Math.min(softBudgetCap, hardCeiling);
  const effectiveCap =
    slotsToMin <= 2 ? Math.min(disposable, hardCeiling) : Math.max(player.basePriceCr, budgetCap);

  const finalVal = roundCrores(Math.min(value, effectiveCap, disposable));
  // Bots skip players they value below base price (unless needing cheap late fillers)
  if (finalVal < player.basePriceCr) {
    if (slotsToMin <= 3 && disposable >= player.basePriceCr) {
      return player.basePriceCr;
    }
    return 0;
  }

  return finalVal;
}

/**
 * Select at most 2–3 ordered bot contenders for a lot (`[primaryA, primaryB, optionalLateC]`),
 * ranked by a composite interest score so different franchises compete on different players
 * instead of the same 2–3 teams winning ties every lot.
 */
export function selectLotBotContenders(player: Player, roomState: RoomState): TeamId[] {
  const scored: { teamId: TeamId; maxBid: number; interestScore: number }[] = [];

  for (const team of Object.values(roomState.teams)) {
    if (!team || !team.isBot) continue;
    const canEnter = canTeamBid(team, player, player.basePriceCr, roomState.config, null);
    if (!canEnter.allowed) continue;

    const maxBid = evaluatePlayerForBot(team, player, roomState);
    if (maxBid >= player.basePriceCr) {
      const affinityNoise = deterministicNoise(
        `interest:${roomState.roomCode}:${player.id}:${team.teamId}`,
      );
      const loyaltyBoost = player.previousTeamId === team.teamId ? 1.18 : 1.0;
      const interestScore = maxBid * (0.85 + 0.3 * (affinityNoise * 0.5 + 0.5)) * loyaltyBoost;
      scored.push({ teamId: team.teamId, maxBid, interestScore });
    }
  }

  scored.sort((a, b) => b.interestScore - a.interestScore || b.maxBid - a.maxBid);
  if (scored.length === 0) return [];

  // Allow occasional low-demand lots (0 or 1 contender) for realistic base-price buys & unsold lots
  const demandRoll =
    deterministicNoise(`demand:${roomState.roomCode}:${player.id}`) * 0.5 + 0.5;
  const isHighDemand = player.set === 'MARQUEE' || player.rating >= 89;
  if (!isHighDemand && player.rating < 76 && demandRoll < 0.25) {
    return [];
  }
  if (!isHighDemand && player.rating < 82 && demandRoll < 0.35) {
    return scored.slice(0, 1).map((entry) => entry.teamId);
  }

  // Normal lots get 2 primary rivals; high-demand marquee lots add a 3rd late swooper
  const maxContenders =
    isHighDemand && scored.length >= 3 && scored[2].maxBid >= player.basePriceCr * 1.6
      ? 3
      : Math.min(2, scored.length);

  return scored.slice(0, maxContenders).map((entry) => entry.teamId);
}

export function decideBotBid(
  team: TeamState,
  player: Player,
  nextBidCr: number,
  roomState: RoomState,
): boolean {
  const eligibility = canTeamBid(
    team,
    player,
    nextBidCr,
    roomState.config,
    roomState.auction?.highestBidderTeamId,
  );
  if (!eligibility.allowed) return false;

  const maxBidCr = evaluatePlayerForBot(team, player, roomState);
  if (maxBidCr <= 0) return false;

  // Hard ceiling check
  if (nextBidCr <= maxBidCr) {
    // Occasional early drop-off when right at ceiling (keeps bidding realistic)
    if (nextBidCr > maxBidCr * 0.9 && Math.random() < 0.22) {
      return false;
    }
    return true;
  }

  return false;
}

export function decideBotRtmDecision(
  team: TeamState,
  player: Player,
  currentBidCr: number,
  roomState: RoomState,
): 'use' | 'decline' {
  const check = canTeamUseRtm(team, player, currentBidCr, roomState.config);
  if (!check.allowed) return 'decline';

  const baseMax = evaluatePlayerForBot(team, player, roomState);
  const rtmCeiling = roundCrores(baseMax * 1.15);

  // Only invoke RTM if current price is genuinely below our willingness to pay
  // with room in case the winning bidder raises once
  if (currentBidCr <= rtmCeiling * 0.96) {
    return 'use';
  }
  return 'decline';
}

export function decideBotRtmCounter(
  team: TeamState,
  player: Player,
  currentBidCr: number,
  roomState: RoomState,
): number {
  const current = roundCrores(currentBidCr);
  const maxBidCr = evaluatePlayerForBot(team, player, roomState);
  if (maxBidCr <= current) {
    return current;
  }

  // Raise by 1 to 3 valid slab increments depending on headroom
  let candidate = current;
  const targetSteps = maxBidCr >= current * 1.25 ? 3 : maxBidCr >= current * 1.12 ? 2 : 1;
  for (let i = 0; i < targetSteps; i += 1) {
    const stepNext = getNextBidAmount(candidate, player.basePriceCr, true);
    if (stepNext > maxBidCr) break;
    const canAfford = canTeamBid(team, player, stepNext, roomState.config, null);
    if (!canAfford.allowed) break;
    candidate = stepNext;
  }

  return roundCrores(candidate);
}

export function decideBotRtmMatch(
  team: TeamState,
  player: Player,
  raisedBidCr: number,
  roomState: RoomState,
): 'match' | 'walk_away' {
  const check = canTeamUseRtm(team, player, raisedBidCr, roomState.config);
  if (!check.allowed) return 'walk_away';

  const baseMax = evaluatePlayerForBot(team, player, roomState);
  const rtmCeiling = roundCrores(baseMax * 1.18);

  return raisedBidCr <= rtmCeiling ? 'match' : 'walk_away';
}
