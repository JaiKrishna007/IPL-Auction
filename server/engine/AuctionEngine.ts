import {
  AUCTION_SET_ORDER,
  MAX_RETENTIONS_TOTAL,
  calculateRetentionCost,
  canTeamBid,
  canTeamUseRtm,
  formatCrores,
  getMinPurseReserve,
  getNextBidAmount,
  roundCrores,
} from '../../shared/rules.js';
import type {
  AcquiredPlayer,
  ApiAck,
  AuctionSet,
  AuctionState,
  BidEntry,
  Player,
  RoomLogEntry,
  RoomPreset,
  RoomState,
  TeamId,
  TeamState,
} from '../../shared/types.js';
import {
  chooseBotRetentions,
  decideBotBid,
  decideBotRtmCounter,
  decideBotRtmDecision,
  decideBotRtmMatch,
  selectLotBotContenders,
} from './BotAI.js';
import { loadPlayers } from '../dataLoader.js';

export interface AuctionEngineCallbacks {
  onStateChange?: (state: RoomState) => void;
  onBidPlaced?: (payload: {
    entry: BidEntry;
    currentBidCr: number;
    nextBidCr: number;
    highestBidderTeamId: TeamId;
  }) => void;
  onHammer?: (payload: {
    type: 'sold' | 'unsold' | 'rtm';
    player: Player;
    teamId: TeamId | null;
    priceCr: number;
    isRtm?: boolean;
  }) => void;
  onError?: (message: string) => void;
}

export interface AuctionEngineOptions {
  room: RoomState;
  players?: Player[];
  callbacks?: AuctionEngineCallbacks;
  tickIntervalMs?: number;
  rtmTimerSec?: number;
  ceremonyMs?: number;
  botBidDelayRangeMs?: [number, number];
  botRtmDelayRangeMs?: [number, number];
  enableBotAutoActions?: boolean;
}

const QUICK_SET_CAPS: Record<AuctionSet, number> = {
  MARQUEE: 999, // include all MARQUEE players
  BATTERS: 9,
  WICKETKEEPERS: 7,
  ALL_ROUNDERS: 13,
  FAST_BOWLERS: 12,
  SPINNERS: 6,
  UNCAPPED: 7,
};

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function randomInRange(min: number, max: number): number {
  if (max <= min) return min;
  return Math.floor(min + Math.random() * (max - min));
}

export function buildAuctionPool(
  players: Player[],
  preset: RoomPreset,
  retainedIds: Set<string>,
): Player[] {
  const available = players.filter((p) => !retainedIds.has(p.id));
  const pool: Player[] = [];

  for (const set of AUCTION_SET_ORDER) {
    const inSet = available
      .filter((p) => p.set === set)
      .sort(
        (a, b) =>
          (a.auctionOrder ?? 9999) - (b.auctionOrder ?? 9999) ||
          b.rating - a.rating ||
          a.name.localeCompare(b.name),
      );
    if (preset === 'quick') {
      const cap = QUICK_SET_CAPS[set];
      // Preserve official BCCI set order deterministically (no shuffling)
      pool.push(...inSet.slice(0, cap));
    } else {
      pool.push(...inSet);
    }
  }

  return pool;
}

export class AuctionEngine {
  private readonly room: RoomState;
  private readonly allPlayers: Player[];
  private readonly callbacks: AuctionEngineCallbacks;
  private readonly tickIntervalMs: number;
  private readonly rtmTimerSec: number;
  private readonly ceremonyMs: number;
  private readonly botBidDelayRangeMs: [number, number];
  private readonly botRtmDelayRangeMs: [number, number];
  private readonly enableBotAutoActions: boolean;

  private tickHandle: NodeJS.Timeout | null = null;
  private botTimers: NodeJS.Timeout[] = [];
  private disposed = false;

  private queue: Player[] = [];
  private setTotals: Partial<Record<AuctionSet, number>> = {};
  private setProgress: Partial<Record<AuctionSet, number>> = {};
  private setOrderSeen: AuctionSet[] = [];
  private acceleratedDone = false;
  private lotBotContenders: TeamId[] = [];
  private lastChallengingBotId: TeamId | null = null;

  constructor(options: AuctionEngineOptions) {
    this.room = options.room;
    this.allPlayers = options.players ?? loadPlayers();
    this.callbacks = options.callbacks ?? {};
    this.tickIntervalMs = options.tickIntervalMs ?? 250;
    this.rtmTimerSec = options.rtmTimerSec ?? 10;
    this.ceremonyMs = options.ceremonyMs ?? 2200;
    this.botBidDelayRangeMs = options.botBidDelayRangeMs ?? [900, 2400];
    this.botRtmDelayRangeMs = options.botRtmDelayRangeMs ?? [1300, 2200];
    this.enableBotAutoActions = options.enableBotAutoActions ?? true;
  }

  public getState(): RoomState {
    return this.room;
  }

  public getParticipatingTeams(): TeamState[] {
    return Object.values(this.room.teams).filter((t): t is TeamState => Boolean(t));
  }

  public start(): void {
    if (this.disposed) return;

    this.ensureTickRunning();

    // Reset team starting state cleanly
    for (const team of this.getParticipatingTeams()) {
      team.startingPurseCr = this.room.config.purseCr;
      team.purseCr = this.room.config.purseCr;
      team.rtmCardsLeft = MAX_RETENTIONS_TOTAL;
      team.squad = [];
      team.overseasCount = 0;
      team.passedCurrent = false;
      team.retentionsSubmitted = false;
    }
    this.room.unsoldPlayers = [];
    this.room.recentSales = [];
    this.acceleratedDone = false;

    if (this.room.config.enableRetentions) {
      this.room.phase = 'retention';
      this.room.auction = null;
      this.room.retentionDeadlineAt = Date.now() + 90_000;
      this.addLog('phase', 'Pre-auction retention window opened.');

      // Bots auto-submit retentions immediately
      for (const team of this.getParticipatingTeams()) {
        if (team.isBot) {
          const eligible = this.allPlayers.filter((p) => p.previousTeamId === team.teamId);
          const chosen = chooseBotRetentions(team, eligible, this.room.config);
          this.applyRetentions(team, chosen);
        }
      }

      if (this.allTeamsSubmittedRetentions()) {
        this.beginAuction();
      } else {
        this.emitState();
      }
    } else {
      for (const team of this.getParticipatingTeams()) {
        team.retentionsSubmitted = true;
      }
      this.beginAuction();
    }
  }

  public submitRetentions(teamId: TeamId, playerIds: string[]): ApiAck {
    if (this.room.phase !== 'retention') {
      return { ok: false, error: 'Retention phase is not active.' };
    }
    const team = this.room.teams[teamId];
    if (!team) {
      return { ok: false, error: 'Team is not participating in this room.' };
    }
    if (team.retentionsSubmitted) {
      return { ok: false, error: 'Retentions already submitted for this team.' };
    }

    const uniqueIds = Array.from(new Set(playerIds));
    const selected: Player[] = [];
    for (const id of uniqueIds) {
      const player = this.allPlayers.find((p) => p.id === id);
      if (!player) {
        return { ok: false, error: `Player not found: ${id}.` };
      }
      if (player.previousTeamId !== teamId) {
        return { ok: false, error: `${player.name} did not previously play for ${teamId}.` };
      }
      selected.push(player);
    }

    const cost = calculateRetentionCost(selected);
    if (!cost.valid) {
      return { ok: false, error: cost.error ?? 'Invalid retention selection.' };
    }

    const projectedPurse = roundCrores(team.startingPurseCr - cost.totalCostCr);
    const minReserve = getMinPurseReserve(
      {
        squad: selected.map((p) => ({
          ...p,
          boughtPriceCr: 0,
          isRetained: true,
          isRtm: false,
          soldInSet: 'RETENTION',
        })),
      },
      this.room.config,
    );
    if (projectedPurse < minReserve) {
      return {
        ok: false,
        error: `Retentions cost ${formatCrores(cost.totalCostCr)}, which leaves less than the minimum squad reserve (${formatCrores(minReserve)}).`,
      };
    }

    this.applyRetentions(team, selected);

    if (this.allTeamsSubmittedRetentions()) {
      this.beginAuction();
    } else {
      this.emitState();
    }
    return { ok: true };
  }

  public lockAllRetentions(): ApiAck {
    if (this.room.phase !== 'retention') {
      return { ok: false, error: 'Retention phase is not active.' };
    }
    for (const team of this.getParticipatingTeams()) {
      if (!team.retentionsSubmitted) {
        if (team.isBot) {
          const eligible = this.allPlayers.filter((p) => p.previousTeamId === team.teamId);
          this.applyRetentions(team, chooseBotRetentions(team, eligible, this.room.config));
        } else {
          this.applyRetentions(team, []);
        }
      }
    }
    this.beginAuction();
    return { ok: true };
  }

  public placeBid(
    teamId: TeamId,
    expectedPlayerId?: string,
    expectedAmountCr?: number,
  ): ApiAck {
    const auction = this.room.auction;
    if (this.room.phase !== 'auction' || !auction || !auction.currentPlayer) {
      return { ok: false, error: 'No active player on the block.' };
    }
    if (auction.subPhase !== 'bidding') {
      return { ok: false, error: 'Bidding is not currently open.' };
    }
    if (auction.paused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    const team = this.room.teams[teamId];
    if (!team) {
      return { ok: false, error: 'Team is not participating in this room.' };
    }
    if (expectedPlayerId && expectedPlayerId !== auction.currentPlayer.id) {
      return { ok: false, error: 'Player has already changed.' };
    }
    if (
      expectedAmountCr !== undefined &&
      Math.abs(roundCrores(expectedAmountCr) - auction.nextBidCr) > 0.001
    ) {
      return { ok: false, error: `Bid moved to ${formatCrores(auction.nextBidCr)}.` };
    }

    const bidAmount = auction.nextBidCr;
    const check = canTeamBid(
      team,
      auction.currentPlayer,
      bidAmount,
      this.room.config,
      auction.highestBidderTeamId,
    );
    if (!check.allowed) {
      return { ok: false, error: check.reason ?? 'Bid not allowed.' };
    }

    this.clearBotTimers();

    // Update auction bid state
    auction.currentBidCr = bidAmount;
    auction.hasBid = true;
    auction.highestBidderTeamId = teamId;
    auction.nextBidCr = getNextBidAmount(bidAmount, auction.currentPlayer.basePriceCr, true);
    auction.hammerText = undefined;

    // If this team previously passed, un-pass them
    if (team.passedCurrent) {
      team.passedCurrent = false;
      auction.passedTeamIds = auction.passedTeamIds.filter((id) => id !== teamId);
    }

    const entry: BidEntry = {
      id: uid('bid'),
      teamId,
      ownerName: team.ownerName,
      amountCr: bidAmount,
      timestamp: Date.now(),
      type: 'bid',
    };
    auction.bidLog = [entry, ...auction.bidLog].slice(0, 40);

    // Check if any other eligible team can still challenge
    if (this.getOtherEligibleBidders(teamId).length === 0) {
      auction.timerEndsAt = Date.now() + Math.min(1800, auction.timerDurationSec * 1000);
      auction.hammerText = 'Going twice';
    } else {
      auction.timerEndsAt = Date.now() + auction.timerDurationSec * 1000;
    }

    this.callbacks.onBidPlaced?.({
      entry,
      currentBidCr: auction.currentBidCr,
      nextBidCr: auction.nextBidCr,
      highestBidderTeamId: teamId,
    });
    this.emitState();
    this.scheduleBotBids();
    return { ok: true };
  }

  public passPlayer(teamId: TeamId): ApiAck {
    const auction = this.room.auction;
    if (this.room.phase !== 'auction' || !auction || !auction.currentPlayer) {
      return { ok: false, error: 'No active player on the block.' };
    }
    if (auction.subPhase !== 'bidding') {
      return { ok: false, error: 'Cannot pass during this stage.' };
    }
    if (auction.paused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    const team = this.room.teams[teamId];
    if (!team) {
      return { ok: false, error: 'Team is not participating in this room.' };
    }
    if (auction.highestBidderTeamId === teamId) {
      return { ok: false, error: 'Highest bidder cannot pass.' };
    }
    if (team.passedCurrent) {
      return { ok: true };
    }

    team.passedCurrent = true;
    if (!auction.passedTeamIds.includes(teamId)) {
      auction.passedTeamIds.push(teamId);
    }

    auction.bidLog = [
      {
        id: uid('pass'),
        teamId,
        ownerName: team.ownerName,
        amountCr: auction.currentBidCr,
        timestamp: Date.now(),
        type: 'pass' as const,
        message: 'Passed',
      },
      ...auction.bidLog,
    ].slice(0, 40);

    // If all other eligible teams have passed, accelerate gavel
    const remaining = this.getOtherEligibleBidders(auction.highestBidderTeamId);
    if (remaining.length === 0) {
      const capMs = auction.hasBid ? 1800 : 1400;
      const targetEnd = Date.now() + capMs;
      if (auction.timerEndsAt > targetEnd) {
        auction.timerEndsAt = targetEnd;
        if (auction.hasBid) {
          auction.hammerText = 'Going twice';
        }
      }
    }

    this.emitState();
    return { ok: true };
  }

  public submitRtmDecision(teamId: TeamId, useRtm: boolean): ApiAck {
    const auction = this.room.auction;
    if (
      this.room.phase !== 'auction' ||
      !auction ||
      !auction.currentPlayer ||
      auction.subPhase !== 'rtm_decision' ||
      !auction.rtm
    ) {
      return { ok: false, error: 'RTM decision is not active.' };
    }
    if (auction.paused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    if (auction.rtm.eligibleTeamId !== teamId) {
      return { ok: false, error: 'Only the eligible franchise can decide on RTM.' };
    }

    const rtmTeam = this.room.teams[teamId];
    if (!rtmTeam) {
      return { ok: false, error: 'Team is not participating.' };
    }

    this.clearBotTimers();

    if (!useRtm) {
      auction.bidLog = [
        {
          id: uid('rtm'),
          teamId,
          ownerName: rtmTeam.ownerName,
          amountCr: auction.rtm.originalBidCr,
          timestamp: Date.now(),
          type: 'rtm_decline' as const,
          message: 'Declined RTM',
        },
        ...auction.bidLog,
      ].slice(0, 40);
      this.addLog('rtm', `${teamId} declined RTM for ${auction.currentPlayer.name}.`, teamId);
      this.finalizeSale(auction.rtm.highestBidderTeamId, auction.rtm.originalBidCr, false);
      return { ok: true };
    }

    const check = canTeamUseRtm(
      rtmTeam,
      auction.currentPlayer,
      auction.rtm.originalBidCr,
      this.room.config,
    );
    if (!check.allowed) {
      return { ok: false, error: check.reason ?? 'Cannot invoke RTM.' };
    }

    auction.bidLog = [
      {
        id: uid('rtm'),
        teamId,
        ownerName: rtmTeam.ownerName,
        amountCr: auction.rtm.originalBidCr,
        timestamp: Date.now(),
        type: 'rtm_invoke' as const,
        message: 'Invoked RTM card',
      },
      ...auction.bidLog,
    ].slice(0, 40);
    this.addLog(
      'rtm',
      `${teamId} invoked RTM on ${auction.currentPlayer.name}! ${auction.rtm.highestBidderTeamId} gets one final counter bid.`,
      teamId,
    );

    auction.rtm.stage = 'counter';
    auction.subPhase = 'rtm_counter';
    auction.timerDurationSec = this.rtmTimerSec;
    auction.timerEndsAt = Date.now() + this.rtmTimerSec * 1000;
    auction.hammerText = `${auction.rtm.highestBidderTeamId} final counter`;

    this.emitState();
    this.scheduleBotRtmAction();
    return { ok: true };
  }

  public submitRtmCounter(teamId: TeamId, counterBidCr: number): ApiAck {
    const auction = this.room.auction;
    if (
      this.room.phase !== 'auction' ||
      !auction ||
      !auction.currentPlayer ||
      auction.subPhase !== 'rtm_counter' ||
      !auction.rtm
    ) {
      return { ok: false, error: 'RTM counter stage is not active.' };
    }
    if (auction.paused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    if (auction.rtm.highestBidderTeamId !== teamId) {
      return { ok: false, error: 'Only the winning bidder can submit the final counter bid.' };
    }

    const winningTeam = this.room.teams[teamId];
    if (!winningTeam) {
      return { ok: false, error: 'Team is not participating.' };
    }

    const normalized = roundCrores(counterBidCr);
    if (Number.isNaN(normalized) || normalized < auction.rtm.originalBidCr) {
      return {
        ok: false,
        error: `Counter bid must be at least ${formatCrores(auction.rtm.originalBidCr)}.`,
      };
    }

    if (normalized > auction.rtm.originalBidCr) {
      const check = canTeamBid(winningTeam, auction.currentPlayer, normalized, this.room.config, null);
      if (!check.allowed) {
        return { ok: false, error: check.reason ?? 'Insufficient purse for counter bid.' };
      }
    }

    this.clearBotTimers();

    const raised = normalized > auction.rtm.originalBidCr;
    auction.rtm.counterBidCr = normalized;
    auction.rtm.stage = 'match';
    auction.currentBidCr = normalized;
    auction.subPhase = 'rtm_match';
    auction.timerDurationSec = this.rtmTimerSec;
    auction.timerEndsAt = Date.now() + this.rtmTimerSec * 1000;
    auction.hammerText = raised
      ? `${teamId} raised to ${formatCrores(normalized)}`
      : `${teamId} held at ${formatCrores(normalized)}`;

    auction.bidLog = [
      {
        id: uid('rtm-ctr'),
        teamId,
        ownerName: winningTeam.ownerName,
        amountCr: normalized,
        timestamp: Date.now(),
        type: 'rtm_counter' as const,
        message: raised ? `Raised to ${formatCrores(normalized)}` : 'Held current bid',
      },
      ...auction.bidLog,
    ].slice(0, 40);

    this.addLog(
      'rtm',
      raised
        ? `${teamId} countered at ${formatCrores(normalized)} for ${auction.currentPlayer.name}.`
        : `${teamId} kept bid at ${formatCrores(normalized)} for ${auction.currentPlayer.name}.`,
      teamId,
    );

    this.emitState();
    this.scheduleBotRtmAction();
    return { ok: true };
  }

  public submitRtmMatch(teamId: TeamId, match: boolean): ApiAck {
    const auction = this.room.auction;
    if (
      this.room.phase !== 'auction' ||
      !auction ||
      !auction.currentPlayer ||
      auction.subPhase !== 'rtm_match' ||
      !auction.rtm
    ) {
      return { ok: false, error: 'RTM match stage is not active.' };
    }
    if (auction.paused) {
      return { ok: false, error: 'Auction is paused.' };
    }
    if (auction.rtm.eligibleTeamId !== teamId) {
      return { ok: false, error: 'Only the RTM franchise can match or walk away.' };
    }

    const rtmTeam = this.room.teams[teamId];
    if (!rtmTeam) {
      return { ok: false, error: 'Team is not participating.' };
    }

    const finalPrice = roundCrores(auction.rtm.counterBidCr ?? auction.rtm.originalBidCr);

    this.clearBotTimers();

    if (match) {
      const check = canTeamUseRtm(rtmTeam, auction.currentPlayer, finalPrice, this.room.config);
      if (!check.allowed) {
        return { ok: false, error: check.reason ?? 'Cannot match at this price.' };
      }
      rtmTeam.rtmCardsLeft = Math.max(0, rtmTeam.rtmCardsLeft - 1);
      auction.bidLog = [
        {
          id: uid('rtm-match'),
          teamId,
          ownerName: rtmTeam.ownerName,
          amountCr: finalPrice,
          timestamp: Date.now(),
          type: 'rtm_match' as const,
          message: `Matched ${formatCrores(finalPrice)} with RTM`,
        },
        ...auction.bidLog,
      ].slice(0, 40);
      this.addLog(
        'rtm',
        `${teamId} matched ${formatCrores(finalPrice)} and retained ${auction.currentPlayer.name} via RTM!`,
        teamId,
      );
      this.finalizeSale(teamId, finalPrice, true);
      return { ok: true };
    }

    auction.bidLog = [
      {
        id: uid('rtm-walk'),
        teamId,
        ownerName: rtmTeam.ownerName,
        amountCr: finalPrice,
        timestamp: Date.now(),
        type: 'rtm_decline' as const,
        message: 'Walked away from RTM',
      },
      ...auction.bidLog,
    ].slice(0, 40);
    this.addLog(
      'rtm',
      `${teamId} walked away from RTM for ${auction.currentPlayer.name}.`,
      teamId,
    );
    this.finalizeSale(auction.rtm.highestBidderTeamId, finalPrice, false);
    return { ok: true };
  }

  public pause(): ApiAck {
    const auction = this.room.auction;
    if (this.room.phase !== 'auction' || !auction) {
      return { ok: false, error: 'Auction is not running.' };
    }
    if (auction.paused) return { ok: true };

    this.clearBotTimers();
    auction.paused = true;
    auction.remainingPauseMs = Math.max(0, auction.timerEndsAt - Date.now());
    this.addLog('system', 'Auction paused by host.');
    this.emitState();
    return { ok: true };
  }

  public resume(): ApiAck {
    const auction = this.room.auction;
    if (this.room.phase !== 'auction' || !auction) {
      return { ok: false, error: 'Auction is not running.' };
    }
    if (!auction.paused) return { ok: true };

    auction.paused = false;
    const remain = auction.remainingPauseMs ?? auction.timerDurationSec * 1000;
    auction.timerEndsAt = Date.now() + Math.max(1000, remain);
    auction.remainingPauseMs = undefined;
    this.addLog('system', 'Auction resumed.');
    this.emitState();

    if (auction.subPhase === 'bidding') {
      this.scheduleBotBids();
    } else if (
      auction.subPhase === 'rtm_decision' ||
      auction.subPhase === 'rtm_counter' ||
      auction.subPhase === 'rtm_match'
    ) {
      this.scheduleBotRtmAction();
    }
    return { ok: true };
  }

  public skipPlayer(): ApiAck {
    const auction = this.room.auction;
    if (this.room.phase !== 'auction' || !auction) {
      return { ok: false, error: 'Auction is not running.' };
    }

    this.clearBotTimers();

    if (
      auction.currentPlayer &&
      (auction.subPhase === 'bidding' ||
        auction.subPhase === 'rtm_decision' ||
        auction.subPhase === 'rtm_counter' ||
        auction.subPhase === 'rtm_match')
    ) {
      const skipped = auction.currentPlayer;
      if (!this.room.unsoldPlayers.some((p) => p.id === skipped.id)) {
        this.room.unsoldPlayers.push(skipped);
      }
      auction.unsoldCount += 1;
      this.addLog('unsold', `${skipped.name} skipped to unsold pool.`);
    }

    this.advanceToNextPlayer();
    return { ok: true };
  }

  public startAccelerated(): ApiAck {
    if (this.room.phase !== 'auction') {
      return { ok: false, error: 'Auction is not running.' };
    }
    this.clearBotTimers();

    const auction = this.room.auction;
    // Preserve any active bidding/RTM player in the unsold pool instead of dropping them
    if (
      auction?.currentPlayer &&
      (auction.subPhase === 'bidding' ||
        auction.subPhase === 'rtm_decision' ||
        auction.subPhase === 'rtm_counter' ||
        auction.subPhase === 'rtm_match')
    ) {
      const active = auction.currentPlayer;
      if (!this.room.unsoldPlayers.some((p) => p.id === active.id)) {
        this.room.unsoldPlayers.push(active);
        auction.unsoldCount += 1;
      }
    }

    if (this.room.unsoldPlayers.length === 0) {
      if (this.queue.length === 0) {
        this.endAuction();
        return { ok: true };
      }
      return { ok: false, error: 'No unsold players available for accelerated round yet.' };
    }

    this.acceleratedDone = true;
    const unsoldBatch = [...this.room.unsoldPlayers].sort(
      (a, b) =>
        (a.auctionOrder ?? 9999) - (b.auctionOrder ?? 9999) ||
        b.rating - a.rating ||
        a.name.localeCompare(b.name),
    );
    this.room.unsoldPlayers = [];
    this.queue = unsoldBatch;
    this.resetSetTrackingForQueue(unsoldBatch);

    if (auction) {
      auction.isAccelerated = true;
      auction.unsoldPoolCount = 0;
    }

    this.addLog('phase', `Accelerated round started with ${unsoldBatch.length} unsold players.`);
    this.advanceToNextPlayer();
    return { ok: true };
  }

  public endAuction(): ApiAck {
    this.clearBotTimers();
    this.stopTick();
    this.room.phase = 'summary';
    this.room.auction = null;
    this.addLog('phase', 'Auction concluded. Final squads & Best XI ready.');
    this.emitState();
    return { ok: true };
  }

  public tick(now: number = Date.now()): void {
    if (this.disposed) return;

    if (this.room.phase === 'retention') {
      if (this.room.retentionDeadlineAt && now >= this.room.retentionDeadlineAt) {
        this.lockAllRetentions();
      }
      return;
    }

    if (this.room.phase !== 'auction' || !this.room.auction) return;
    const auction = this.room.auction;
    if (auction.paused) return;

    const remainingMs = auction.timerEndsAt - now;

    if (auction.subPhase === 'bidding') {
      if (auction.hasBid) {
        const nextText =
          remainingMs <= 1500
            ? 'Going twice'
            : remainingMs <= 3000
              ? 'Going once'
              : undefined;
        if (nextText && auction.hammerText !== nextText && remainingMs > 0) {
          auction.hammerText = nextText;
          this.emitState();
        }
      }
      if (remainingMs <= 0) {
        this.resolveBiddingEnd();
      }
      return;
    }

    if (auction.subPhase === 'rtm_decision' && remainingMs <= 0) {
      if (auction.rtm) {
        this.submitRtmDecision(auction.rtm.eligibleTeamId, false);
      }
      return;
    }

    if (auction.subPhase === 'rtm_counter' && remainingMs <= 0) {
      if (auction.rtm) {
        this.submitRtmCounter(auction.rtm.highestBidderTeamId, auction.rtm.originalBidCr);
      }
      return;
    }

    if (auction.subPhase === 'rtm_match' && remainingMs <= 0) {
      if (auction.rtm) {
        this.submitRtmMatch(auction.rtm.eligibleTeamId, false);
      }
      return;
    }

    if (
      (auction.subPhase === 'sold_ceremony' || auction.subPhase === 'unsold_ceremony') &&
      remainingMs <= 0
    ) {
      this.advanceToNextPlayer();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearBotTimers();
    this.stopTick();
  }

  private applyRetentions(team: TeamState, players: Player[]): void {
    const cost = calculateRetentionCost(players);
    const costById = new Map(cost.breakdown.map((b) => [b.playerId, b.costCr]));

    const retained: AcquiredPlayer[] = players.map((p) => ({
      ...p,
      boughtPriceCr: costById.get(p.id) ?? 0,
      isRetained: true,
      isRtm: false,
      soldInSet: 'RETENTION',
    }));

    team.squad = retained;
    team.overseasCount = retained.filter((p) => p.isOverseas).length;
    team.purseCr = roundCrores(team.startingPurseCr - cost.totalCostCr);
    team.rtmCardsLeft = cost.rtmCardsLeft;
    team.retentionsSubmitted = true;

    this.addLog(
      'retention',
      retained.length > 0
        ? `${team.teamId} retained ${retained.length} player${retained.length > 1 ? 's' : ''} (${formatCrores(cost.totalCostCr)}) — ${team.rtmCardsLeft} RTM left.`
        : `${team.teamId} retained 0 players — ${team.rtmCardsLeft} RTM cards available.`,
      team.teamId,
    );
  }

  private allTeamsSubmittedRetentions(): boolean {
    return this.getParticipatingTeams().every((t) => t.retentionsSubmitted);
  }

  private beginAuction(): void {
    const retainedIds = new Set<string>();
    for (const team of this.getParticipatingTeams()) {
      for (const p of team.squad) {
        retainedIds.add(p.id);
      }
    }

    this.queue = buildAuctionPool(this.allPlayers, this.room.config.preset, retainedIds);
    this.setTotals = {};
    this.setProgress = {};
    this.setOrderSeen = [];
    for (const p of this.queue) {
      this.setTotals[p.set] = (this.setTotals[p.set] ?? 0) + 1;
      if (!this.setOrderSeen.includes(p.set)) {
        this.setOrderSeen.push(p.set);
      }
    }

    this.room.phase = 'auction';
    this.room.retentionDeadlineAt = undefined;
    this.room.auction = {
      currentPlayer: null,
      currentSet: null,
      setIndex: 0,
      playerIndexInSet: 0,
      totalPlayersInSet: 0,
      currentBidCr: 0,
      highestBidderTeamId: null,
      hasBid: false,
      nextBidCr: 0,
      subPhase: 'bidding',
      timerEndsAt: 0,
      timerDurationSec: this.room.config.bidTimerSec,
      paused: false,
      bidLog: [],
      passedTeamIds: [],
      soldCount: 0,
      unsoldCount: 0,
      isAccelerated: false,
      queueRemaining: this.queue.length,
      upcomingPlayerIds: this.queue.map((p) => p.id),
      unsoldPoolCount: 0,
    };

    this.addLog('phase', `Auction underway! ${this.queue.length} players in the pool.`);
    this.advanceToNextPlayer();
  }

  private resetSetTrackingForQueue(queue: Player[]): void {
    this.setTotals = {};
    this.setProgress = {};
    this.setOrderSeen = [];
    for (const p of queue) {
      this.setTotals[p.set] = (this.setTotals[p.set] ?? 0) + 1;
      if (!this.setOrderSeen.includes(p.set)) {
        this.setOrderSeen.push(p.set);
      }
    }
  }

  private advanceToNextPlayer(): void {
    this.clearBotTimers();
    const auction = this.room.auction;
    if (!auction) return;

    const next = this.queue.shift();
    if (!next) {
      if (!this.acceleratedDone && this.room.unsoldPlayers.length > 0) {
        this.acceleratedDone = true;
        this.queue = [...this.room.unsoldPlayers].sort(
          (a, b) =>
            (a.auctionOrder ?? 9999) - (b.auctionOrder ?? 9999) ||
            b.rating - a.rating ||
            a.name.localeCompare(b.name),
        );
        this.room.unsoldPlayers = [];
        this.resetSetTrackingForQueue(this.queue);
        auction.isAccelerated = true;
        this.addLog(
          'phase',
          `Accelerated round begins with ${this.queue.length} unsold players.`,
        );
        this.advanceToNextPlayer();
        return;
      }
      this.endAuction();
      return;
    }

    for (const team of this.getParticipatingTeams()) {
      team.passedCurrent = false;
    }

    this.setProgress[next.set] = (this.setProgress[next.set] ?? 0) + 1;
    const setIdx = Math.max(0, this.setOrderSeen.indexOf(next.set));
    const timerSec = auction.isAccelerated
      ? Math.max(5, Math.min(this.room.config.bidTimerSec, 8))
      : this.room.config.bidTimerSec;

    auction.currentPlayer = next;
    auction.currentSet = next.set;
    auction.setIndex = setIdx;
    auction.playerIndexInSet = this.setProgress[next.set] ?? 1;
    auction.totalPlayersInSet = this.setTotals[next.set] ?? 1;
    auction.currentBidCr = next.basePriceCr;
    auction.highestBidderTeamId = null;
    auction.hasBid = false;
    auction.nextBidCr = getNextBidAmount(next.basePriceCr, next.basePriceCr, false);
    auction.subPhase = 'bidding';
    auction.timerDurationSec = timerSec;
    auction.timerEndsAt = Date.now() + timerSec * 1000;
    auction.bidLog = [];
    auction.passedTeamIds = [];
    auction.rtm = undefined;
    auction.hammerText = undefined;
    auction.queueRemaining = this.queue.length;
    auction.upcomingPlayerIds = this.queue.map((p) => p.id);
    auction.unsoldPoolCount = this.room.unsoldPlayers.length;

    // Pick ordered 2–3 interested bot rivals: [primaryA, primaryB, optionalLateSwooperC]
    this.lotBotContenders = selectLotBotContenders(next, this.room);
    this.lastChallengingBotId = null;

    this.emitState();
    this.scheduleBotBids();
  }

  private resolveBiddingEnd(): void {
    const auction = this.room.auction;
    if (!auction || !auction.currentPlayer) return;

    this.clearBotTimers();
    const player = auction.currentPlayer;

    if (!auction.hasBid || !auction.highestBidderTeamId) {
      if (!this.room.unsoldPlayers.some((p) => p.id === player.id)) {
        this.room.unsoldPlayers.push(player);
      }
      auction.unsoldCount += 1;
      auction.subPhase = 'unsold_ceremony';
      auction.hammerText = 'UNSOLD';
      auction.timerEndsAt = Date.now() + this.ceremonyMs;
      auction.unsoldPoolCount = this.room.unsoldPlayers.length;
      auction.bidLog = [
        {
          id: uid('unsold'),
          teamId: this.getParticipatingTeams()[0]?.teamId ?? 'CSK',
          ownerName: 'Auctioneer',
          amountCr: player.basePriceCr,
          timestamp: Date.now(),
          type: 'unsold' as const,
          message: 'Unsold',
        },
        ...auction.bidLog,
      ].slice(0, 40);

      this.addLog('unsold', `${player.name} went UNSOLD (${formatCrores(player.basePriceCr)}).`);
      this.callbacks.onHammer?.({
        type: 'unsold',
        player,
        teamId: null,
        priceCr: player.basePriceCr,
        isRtm: false,
      });
      this.emitState();
      return;
    }

    const winnerId = auction.highestBidderTeamId;
    const prevTeamId = player.previousTeamId;

    // Check authentic IPL 2025 RTM eligibility
    if (prevTeamId && prevTeamId !== winnerId) {
      const prevTeam = this.room.teams[prevTeamId];
      if (
        prevTeam &&
        canTeamUseRtm(prevTeam, player, auction.currentBidCr, this.room.config).allowed
      ) {
        auction.rtm = {
          eligibleTeamId: prevTeamId,
          highestBidderTeamId: winnerId,
          originalBidCr: auction.currentBidCr,
          stage: 'decision',
        };
        auction.subPhase = 'rtm_decision';
        auction.timerDurationSec = this.rtmTimerSec;
        auction.timerEndsAt = Date.now() + this.rtmTimerSec * 1000;
        auction.hammerText = `RTM option: ${prevTeamId}`;
        this.addLog(
          'rtm',
          `${prevTeamId} has an RTM option on ${player.name} at ${formatCrores(auction.currentBidCr)}.`,
          prevTeamId,
        );
        this.emitState();
        this.scheduleBotRtmAction();
        return;
      }
    }

    this.finalizeSale(winnerId, auction.currentBidCr, false);
  }

  private finalizeSale(teamId: TeamId, priceCr: number, isRtm: boolean): void {
    const auction = this.room.auction;
    if (!auction || !auction.currentPlayer) return;

    const team = this.room.teams[teamId];
    const player = auction.currentPlayer;
    if (!team) {
      this.advanceToNextPlayer();
      return;
    }

    const acquired: AcquiredPlayer = {
      ...player,
      boughtPriceCr: roundCrores(priceCr),
      isRetained: false,
      isRtm,
      soldInSet: player.set,
    };

    team.squad.push(acquired);
    if (player.isOverseas) {
      team.overseasCount += 1;
    }
    team.purseCr = roundCrores(Math.max(0, team.purseCr - acquired.boughtPriceCr));

    auction.soldCount += 1;
    auction.highestBidderTeamId = teamId;
    auction.currentBidCr = acquired.boughtPriceCr;
    auction.subPhase = 'sold_ceremony';
    auction.hammerText = isRtm
      ? `RTM TO ${teamId}`
      : `SOLD TO ${teamId}`;
    auction.timerEndsAt = Date.now() + this.ceremonyMs;
    auction.rtm = undefined;

    this.room.recentSales = [acquired, ...this.room.recentSales].slice(0, 20);

    auction.bidLog = [
      {
        id: uid('sold'),
        teamId,
        ownerName: team.ownerName,
        amountCr: acquired.boughtPriceCr,
        timestamp: Date.now(),
        type: 'sold' as const,
        message: isRtm ? `RTM to ${teamId}` : `Sold to ${teamId}`,
      },
      ...auction.bidLog,
    ].slice(0, 40);

    this.addLog(
      'sold',
      `${player.name} ${isRtm ? 'retained via RTM by' : 'SOLD to'} ${teamId} for ${formatCrores(acquired.boughtPriceCr)}.`,
      teamId,
    );

    this.callbacks.onHammer?.({
      type: isRtm ? 'rtm' : 'sold',
      player,
      teamId,
      priceCr: acquired.boughtPriceCr,
      isRtm,
    });
    this.emitState();
  }

  private getOtherEligibleBidders(excludeTeamId: TeamId | null): TeamState[] {
    const auction = this.room.auction;
    if (!auction || !auction.currentPlayer) return [];

    return this.getParticipatingTeams().filter((team) => {
      if (excludeTeamId && team.teamId === excludeTeamId) return false;
      if (!team.isBot && !team.connected) return false;
      if (team.passedCurrent) return false;
      return canTeamBid(
        team,
        auction.currentPlayer!,
        auction.nextBidCr,
        this.room.config,
        excludeTeamId,
      ).allowed;
    });
  }

  private scheduleBotBids(): void {
    if (!this.enableBotAutoActions || this.disposed) return;
    const auction = this.room.auction;
    if (!auction || !auction.currentPlayer || auction.paused || auction.subPhase !== 'bidding') {
      return;
    }

    const primaryPair = this.lotBotContenders.slice(0, 2);
    const lateSwooperId = this.lotBotContenders[2];

    const eligiblePrimary = primaryPair
      .map((id) => this.room.teams[id])
      .filter(
        (team): team is TeamState =>
          Boolean(team) &&
          team.isBot &&
          !team.passedCurrent &&
          team.teamId !== auction.highestBidderTeamId &&
          decideBotBid(team, auction.currentPlayer!, auction.nextBidCr, this.room),
      );

    // True 2-team duel: keep the primary pair fighting until one drops out,
    // only bringing in the 3rd "late swooper" once fewer than 1 primary challenger remains.
    let interestedBots = eligiblePrimary;
    if (interestedBots.length === 0 && lateSwooperId) {
      const swooper = this.room.teams[lateSwooperId];
      if (
        swooper &&
        swooper.isBot &&
        !swooper.passedCurrent &&
        swooper.teamId !== auction.highestBidderTeamId &&
        decideBotBid(swooper, auction.currentPlayer, auction.nextBidCr, this.room)
      ) {
        interestedBots = [swooper];
      }
    }

    if (interestedBots.length === 0) {
      // Auto-fold & accelerate gavel when no bots and no other connected humans can/want to bid
      if (auction.hasBid && auction.highestBidderTeamId) {
        const otherActiveHumans = this.getParticipatingTeams().filter(
          (team) =>
            !team.isBot &&
            team.connected &&
            !team.passedCurrent &&
            team.teamId !== auction.highestBidderTeamId &&
            canTeamBid(
              team,
              auction.currentPlayer!,
              auction.nextBidCr,
              this.room.config,
              auction.highestBidderTeamId,
            ).allowed,
        );
        if (otherActiveHumans.length === 0) {
          const capEnd = Date.now() + 2000;
          if (auction.timerEndsAt > capEnd) {
            auction.timerEndsAt = capEnd;
            auction.hammerText = 'Going once';
            this.emitState();
          }
        }
      }
      return;
    }

    // Prefer continuing the head-to-head duel with the active rival
    const chosenBot =
      (this.lastChallengingBotId
        ? interestedBots.find((t) => t.teamId === this.lastChallengingBotId)
        : undefined) ?? interestedBots[0];
    this.lastChallengingBotId = chosenBot.teamId;

    // Pacing: brisk bot-vs-bot duel if all connected humans passed/cannot bid;
    // otherwise stakes-aware pacing (brisk below ₹3 Cr, tenser above ₹10 Cr).
    const [minMs, maxMs] = this.botBidDelayRangeMs;
    const anyHumanStillActive = this.getParticipatingTeams().some(
      (team) =>
        !team.isBot &&
        team.connected &&
        !team.passedCurrent &&
        canTeamBid(
          team,
          auction.currentPlayer!,
          auction.nextBidCr,
          this.room.config,
          auction.highestBidderTeamId,
        ).allowed,
    );

    let delay: number;
    if (!anyHumanStillActive) {
      const fastMin = Math.min(minMs, 550);
      const fastMax = Math.min(maxMs, Math.max(fastMin + 80, 900));
      delay = randomInRange(fastMin, fastMax);
    } else {
      const span = Math.max(0, maxMs - minMs);
      const stakeFactor =
        auction.currentBidCr >= 10 ? 0.72 : auction.currentBidCr >= 5 ? 0.45 : 0.1;
      const delayMin = Math.round(minMs + span * stakeFactor * 0.6);
      const delayMax = Math.round(Math.min(maxMs, delayMin + Math.max(250, span * 0.45)));
      delay = randomInRange(delayMin, delayMax);
    }
    const playerId = auction.currentPlayer.id;
    const expectedBid = auction.nextBidCr;

    const timer = setTimeout(() => {
      if (this.disposed) return;
      if (
        this.room.phase !== 'auction' ||
        !this.room.auction ||
        this.room.auction.paused ||
        this.room.auction.subPhase !== 'bidding' ||
        this.room.auction.currentPlayer?.id !== playerId ||
        Math.abs(this.room.auction.nextBidCr - expectedBid) > 0.001
      ) {
        return;
      }
      this.placeBid(chosenBot.teamId, playerId, expectedBid);
    }, delay);

    this.botTimers.push(timer);
  }

  private scheduleBotRtmAction(): void {
    if (!this.enableBotAutoActions || this.disposed) return;
    const auction = this.room.auction;
    if (!auction || !auction.currentPlayer || !auction.rtm || auction.paused) return;

    const [minMs, maxMs] = this.botRtmDelayRangeMs;
    const delay = randomInRange(minMs, maxMs);
    const player = auction.currentPlayer;

    if (auction.subPhase === 'rtm_decision') {
      const rtmTeam = this.room.teams[auction.rtm.eligibleTeamId];
      if (!rtmTeam || !rtmTeam.isBot) return;
      const originalBid = auction.rtm.originalBidCr;
      const timer = setTimeout(() => {
        if (this.disposed || this.room.auction?.subPhase !== 'rtm_decision' || this.room.auction?.paused) {
          return;
        }
        const decision = decideBotRtmDecision(rtmTeam, player, originalBid, this.room);
        this.submitRtmDecision(rtmTeam.teamId, decision === 'use');
      }, delay);
      this.botTimers.push(timer);
      return;
    }

    if (auction.subPhase === 'rtm_counter') {
      const winTeam = this.room.teams[auction.rtm.highestBidderTeamId];
      if (!winTeam || !winTeam.isBot) return;
      const originalBid = auction.rtm.originalBidCr;
      const timer = setTimeout(() => {
        if (this.disposed || this.room.auction?.subPhase !== 'rtm_counter' || this.room.auction?.paused) {
          return;
        }
        const counterBid = decideBotRtmCounter(winTeam, player, originalBid, this.room);
        this.submitRtmCounter(winTeam.teamId, counterBid);
      }, delay);
      this.botTimers.push(timer);
      return;
    }

    if (auction.subPhase === 'rtm_match') {
      const rtmTeam = this.room.teams[auction.rtm.eligibleTeamId];
      if (!rtmTeam || !rtmTeam.isBot) return;
      const raisedBid = auction.rtm.counterBidCr ?? auction.rtm.originalBidCr;
      const timer = setTimeout(() => {
        if (this.disposed || this.room.auction?.subPhase !== 'rtm_match' || this.room.auction?.paused) {
          return;
        }
        const decision = decideBotRtmMatch(rtmTeam, player, raisedBid, this.room);
        this.submitRtmMatch(rtmTeam.teamId, decision === 'match');
      }, delay);
      this.botTimers.push(timer);
    }
  }

  private clearBotTimers(): void {
    for (const timer of this.botTimers) {
      clearTimeout(timer);
    }
    this.botTimers = [];
  }

  private ensureTickRunning(): void {
    if (this.tickHandle) return;
    this.tickHandle = setInterval(() => {
      this.tick();
    }, this.tickIntervalMs);
    this.tickHandle.unref?.();
  }

  private stopTick(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
  }

  private addLog(
    type: RoomLogEntry['type'],
    text: string,
    teamId?: TeamId,
  ): void {
    const entry: RoomLogEntry = {
      id: uid('log'),
      timestamp: Date.now(),
      type,
      text,
      teamId,
    };
    this.room.log = [entry, ...this.room.log].slice(0, 80);
  }

  private emitState(): void {
    this.callbacks.onStateChange?.(this.room);
  }
}
