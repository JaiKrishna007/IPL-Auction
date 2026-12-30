import { afterEach, describe, expect, it } from 'vitest';
import { MAX_RETENTIONS_TOTAL, formatCrores, getNextBidAmount, roundCrores } from '../../shared/rules.js';
import type { Player, RoomConfig, RoomState, TeamId, TeamState } from '../../shared/types.js';
import { loadPlayers } from '../../server/dataLoader.js';
import { AuctionEngine, buildAuctionPool } from '../../server/engine/AuctionEngine.js';
import { RoomManager, sanitizeRoomState } from '../../server/engine/RoomManager.js';

const allPlayers = loadPlayers();

function makePlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: 'test-p1',
    name: 'Test Superstar',
    nationality: 'India',
    isOverseas: false,
    isCapped: true,
    role: 'BAT',
    battingStyle: 'Right-hand bat',
    bowlingStyle: 'None',
    set: 'MARQUEE',
    basePriceCr: 2.0,
    previousTeamId: 'CSK',
    iplStats: { matches: 100, runs: 3200, avg: 38, strikeRate: 145, wickets: 0, economy: 0 },
    rating: 94,
    photoUrl: '',
    ...overrides,
  };
}

function makeRoom(teamIds: TeamId[], configOverrides: Partial<RoomConfig> = {}): RoomState {
  const config: RoomConfig = {
    mode: teamIds.length === 10 ? 'solo' : 'friends',
    preset: 'quick',
    purseCr: 120,
    bidTimerSec: 10,
    enableRetentions: false,
    fillWithBots: teamIds.length === 10,
    minSquadSize: 18,
    maxSquadSize: 25,
    maxOverseas: 8,
    ...configOverrides,
  };

  const teams = {} as Record<TeamId, TeamState>;
  teamIds.forEach((teamId, idx) => {
    teams[teamId] = {
      teamId,
      ownerName: idx === 0 ? 'Host' : `Player ${idx}`,
      isBot: false,
      connected: true,
      sessionId: `sess-${teamId}`,
      isHost: idx === 0,
      purseCr: config.purseCr,
      startingPurseCr: config.purseCr,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      retentionsSubmitted: false,
      squad: [],
      overseasCount: 0,
      passedCurrent: false,
    };
  });

  return {
    roomCode: 'TST123',
    createdAt: Date.now(),
    hostSessionId: `sess-${teamIds[0]}`,
    config,
    phase: 'lobby',
    teams,
    auction: null,
    unsoldPlayers: [],
    recentSales: [],
    log: [],
  };
}

describe('buildAuctionPool', () => {
  it('excludes retained players, keeps all MARQUEE players in quick preset, and preserves exact official auctionOrder deterministically', () => {
    const retainedIds = new Set(allPlayers.filter((p) => p.previousTeamId === 'CSK').slice(0, 3).map((p) => p.id));
    const quickPoolA = buildAuctionPool(allPlayers, 'quick', retainedIds);
    const quickPoolB = buildAuctionPool(allPlayers, 'quick', retainedIds);
    expect(quickPoolA.map((p) => p.id)).toEqual(quickPoolB.map((p) => p.id));

    const megaPoolA = buildAuctionPool(allPlayers, 'mega', new Set());
    const megaPoolB = buildAuctionPool(allPlayers, 'mega', new Set());
    expect(megaPoolA.map((p) => p.id)).toEqual(megaPoolB.map((p) => p.id));
    for (let i = 1; i < megaPoolA.length; i += 1) {
      expect(megaPoolA[i].auctionOrder!).toBeGreaterThan(megaPoolA[i - 1].auctionOrder!);
    }
    expect(quickPoolA.some((p) => retainedIds.has(p.id))).toBe(false);
    const marqueeInAll = allPlayers.filter((p) => p.set === 'MARQUEE' && !retainedIds.has(p.id));
    const marqueeInQuick = quickPoolA.filter((p) => p.set === 'MARQUEE');
    expect(marqueeInQuick).toHaveLength(marqueeInAll.length);
  });
});

describe('AuctionEngine state transitions', () => {
  const engines: AuctionEngine[] = [];
  afterEach(() => {
    while (engines.length > 0) {
      engines.pop()?.dispose();
    }
  });

  it('handles bidding, slab progression, SOLD assignment, and purse deduction', () => {
    const p1 = makePlayer({ id: 'p-sold', previousTeamId: null, basePriceCr: 2.0 });
    const room = makeRoom(['MI', 'RCB']);
    const hammerEvents: Array<{ type: string; teamId: TeamId | null; priceCr: number }> = [];

    const engine = new AuctionEngine({
      room,
      players: [p1],
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
      ceremonyMs: 500,
      callbacks: {
        onHammer: (ev) => hammerEvents.push({ type: ev.type, teamId: ev.teamId, priceCr: ev.priceCr }),
      },
    });
    engines.push(engine);
    engine.start();

    expect(room.phase).toBe('auction');
    expect(room.auction?.currentPlayer?.id).toBe('p-sold');
    expect(room.auction?.nextBidCr).toBe(2.0);

    expect(engine.placeBid('MI', 'p-sold', 2.0).ok).toBe(true);
    expect(room.auction?.highestBidderTeamId).toBe('MI');
    expect(room.auction?.currentBidCr).toBe(2.0);
    expect(room.auction?.nextBidCr).toBe(getNextBidAmount(2.0, 2.0, true));

    // Self-outbid blocked
    expect(engine.placeBid('MI').ok).toBe(false);

    // Wrong expected amount blocked
    expect(engine.placeBid('RCB', 'p-sold', 2.0).ok).toBe(false);

    expect(engine.placeBid('RCB', 'p-sold', 2.2).ok).toBe(true);
    expect(room.auction?.highestBidderTeamId).toBe('RCB');
    expect(room.auction?.currentBidCr).toBe(2.2);

    // Advance timer past expiration -> SOLD ceremony
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.auction?.subPhase).toBe('sold_ceremony');
    expect(room.teams.RCB.squad).toHaveLength(1);
    expect(room.teams.RCB.purseCr).toBe(roundCrores(120 - 2.2));
    expect(hammerEvents[0]).toEqual({ type: 'sold', teamId: 'RCB', priceCr: 2.2 });

    // Advance past ceremony with empty queue -> summary
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.phase).toBe('summary');
  });

  it('tracks UNSOLD players and runs accelerated round before summary', () => {
    const p1 = makePlayer({ id: 'p-unsold', previousTeamId: null, basePriceCr: 1.5 });
    const room = makeRoom(['MI', 'RCB']);
    const engine = new AuctionEngine({
      room,
      players: [p1],
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
      ceremonyMs: 200,
    });
    engines.push(engine);
    engine.start();

    // No bids -> UNSOLD
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.auction?.subPhase).toBe('unsold_ceremony');
    expect(room.unsoldPlayers).toHaveLength(1);
    expect(room.auction?.unsoldCount).toBe(1);

    // Past ceremony -> automatically enters accelerated round
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.phase).toBe('auction');
    expect(room.auction?.isAccelerated).toBe(true);
    expect(room.auction?.currentPlayer?.id).toBe('p-unsold');

    // Goes unsold again -> summary
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.auction?.subPhase).toBe('unsold_ceremony');
    engine.tick(room.auction!.timerEndsAt + 10);
    expect(room.phase).toBe('summary');
  });

  it('executes full 3-step IPL 2025 RTM flow (decision -> counter -> match -> SOLD isRtm)', () => {
    const p1 = makePlayer({ id: 'p-rtm', name: 'MS Dhoni Test', previousTeamId: 'CSK', basePriceCr: 2.0 });
    const room = makeRoom(['CSK', 'MI']);
    const hammerEvents: Array<{ type: string; teamId: TeamId | null; priceCr: number; isRtm?: boolean }> = [];

    const engine = new AuctionEngine({
      room,
      players: [p1],
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
      rtmTimerSec: 10,
      ceremonyMs: 400,
      callbacks: {
        onHammer: (ev) =>
          hammerEvents.push({ type: ev.type, teamId: ev.teamId, priceCr: ev.priceCr, isRtm: ev.isRtm }),
      },
    });
    engines.push(engine);
    engine.start();

    // MI wins initial bidding at 2.0 Cr (CSK has 6 RTM cards)
    expect(engine.placeBid('MI', 'p-rtm', 2.0).ok).toBe(true);
    engine.tick(room.auction!.timerEndsAt + 10);

    // Step 1: rtm_decision
    expect(room.auction?.subPhase).toBe('rtm_decision');
    expect(room.auction?.rtm?.eligibleTeamId).toBe('CSK');
    expect(room.auction?.rtm?.highestBidderTeamId).toBe('MI');
    // Only CSK may decide
    expect(engine.submitRtmDecision('MI', true).ok).toBe(false);
    expect(engine.submitRtmDecision('CSK', true).ok).toBe(true);

    // Step 2: rtm_counter
    expect(room.auction?.subPhase).toBe('rtm_counter');
    expect(engine.submitRtmCounter('CSK', 5.0).ok).toBe(false);
    expect(engine.submitRtmCounter('MI', 1.5).ok).toBe(false);
    expect(engine.submitRtmCounter('MI', 6.5).ok).toBe(true);

    // Step 3: rtm_match
    expect(room.auction?.subPhase).toBe('rtm_match');
    expect(room.auction?.currentBidCr).toBe(6.5);
    expect(engine.submitRtmMatch('MI', true).ok).toBe(false);
    expect(engine.submitRtmMatch('CSK', true).ok).toBe(true);

    // Finalized via RTM
    expect(room.auction?.subPhase).toBe('sold_ceremony');
    expect(room.teams.CSK.rtmCardsLeft).toBe(MAX_RETENTIONS_TOTAL - 1);
    expect(room.teams.CSK.purseCr).toBe(roundCrores(120 - 6.5));
    expect(room.teams.CSK.squad).toHaveLength(1);
    expect(room.teams.CSK.squad[0].isRtm).toBe(true);
    expect(room.teams.CSK.squad[0].boughtPriceCr).toBe(6.5);
    expect(room.auction?.hammerText).toBe('RTM TO CSK');
    expect(hammerEvents[0]).toEqual({ type: 'rtm', teamId: 'CSK', priceCr: 6.5, isRtm: true });
    expect(formatCrores(room.teams.CSK.squad[0].boughtPriceCr)).toBe('₹6.50 Cr');
  });

  it('supports retention phase with slab deduction and lockAllRetentions', () => {
    const cskPlayers = allPlayers.filter((p) => p.previousTeamId === 'CSK' && p.isCapped).slice(0, 2);
    const room = makeRoom(['CSK', 'MI'], { enableRetentions: true });
    const engine = new AuctionEngine({
      room,
      players: allPlayers,
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
    });
    engines.push(engine);
    engine.start();

    expect(room.phase).toBe('retention');
    expect(engine.submitRetentions('CSK', cskPlayers.map((p) => p.id)).ok).toBe(true);
    expect(room.teams.CSK.squad).toHaveLength(2);
    // 18 + 14 = 32 Cr deducted
    expect(room.teams.CSK.purseCr).toBe(roundCrores(120 - 32));
    expect(room.teams.CSK.rtmCardsLeft).toBe(4);
    expect(room.phase).toBe('retention'); // waiting for MI

    expect(engine.lockAllRetentions().ok).toBe(true);
    expect(room.phase).toBe('auction');
    expect(room.teams.MI.retentionsSubmitted).toBe(true);
    expect(room.teams.MI.squad).toHaveLength(0);
    expect(room.teams.MI.rtmCardsLeft).toBe(6);

    // upcomingPlayerIds matches queueRemaining, excludes current & retained players
    const firstAuction = room.auction!;
    const initialRemaining = firstAuction.queueRemaining;
    const firstPlayerId = firstAuction.currentPlayer!.id;
    expect(firstAuction.upcomingPlayerIds).toHaveLength(initialRemaining);
    expect(firstAuction.upcomingPlayerIds).not.toContain(firstPlayerId);
    for (const retained of cskPlayers) {
      expect(firstAuction.upcomingPlayerIds).not.toContain(retained.id);
    }
    const expectedNextId = firstAuction.upcomingPlayerIds[0];
    engine.skipPlayer();
    expect(room.auction!.currentPlayer!.id).toBe(expectedNextId);
    expect(room.auction!.upcomingPlayerIds).toHaveLength(initialRemaining - 1);
    expect(room.auction!.upcomingPlayerIds).not.toContain(expectedNextId);
  });
});

describe('RoomManager (Solo, Friends, Host checks, Rejoin & Sanitize)', () => {
  const managers: RoomManager[] = [];
  const createManager = () => {
    const rm = new RoomManager(
      {
        onStateChange: () => {},
        onBidPlaced: () => {},
        onHammer: () => {},
        onError: () => {},
      },
      allPlayers,
    );
    managers.push(rm);
    return rm;
  };

  afterEach(() => {
    while (managers.length > 0) {
      managers.pop()?.dispose();
    }
  });

  it('fills Solo room with 9 AI bots on start (10 teams total)', () => {
    const rm = createManager();
    const created = rm.createRoom('sock-1', {
      ownerName: 'SoloPlayer',
      teamId: 'CSK',
      sessionId: 'sess-solo',
      config: { mode: 'solo', preset: 'quick', enableRetentions: false },
    });
    expect(created.ok).toBe(true);
    expect(created.data!.room.config.fillWithBots).toBe(true);
    expect(rm.startRoom('sock-1').ok).toBe(true);

    const managed = rm.getManagedRoom(created.data!.roomCode)!;
    const teams = Object.values(managed.state.teams);
    expect(teams).toHaveLength(10);
    expect(teams.filter((t) => !t.isBot)).toHaveLength(1);
    expect(teams.filter((t) => t.isBot)).toHaveLength(9);
  });

  it('defaults Friends mode to fillWithBots=false, rejects 1 human start, starts with 2 humans & 0 bots', () => {
    const rm = createManager();
    const created = rm.createRoom('sock-host', {
      ownerName: 'Host',
      teamId: 'MI',
      sessionId: 'sess-host',
      config: { mode: 'friends', preset: 'quick', enableRetentions: false },
    });
    expect(created.ok).toBe(true);
    const code = created.data!.roomCode;
    expect(created.data!.room.config.fillWithBots).toBe(false);

    // Rejects 1 human start
    const failStart = rm.startRoom('sock-host');
    expect(failStart.ok).toBe(false);

    // Friend joins
    const joined = rm.joinRoom('sock-friend', {
      roomCode: code,
      ownerName: 'Friend',
      teamId: 'RCB',
      sessionId: 'sess-friend',
    });
    expect(joined.ok).toBe(true);

    // Non-host cannot update config or start
    expect(rm.updateConfig('sock-friend', { bidTimerSec: 15 }).ok).toBe(false);
    expect(rm.startRoom('sock-friend').ok).toBe(false);

    // Host starts -> strictly 2 teams, 0 bots
    expect(rm.startRoom('sock-host').ok).toBe(true);
    const managed = rm.getManagedRoom(code)!;
    const teams = Object.values(managed.state.teams);
    expect(teams).toHaveLength(2);
    expect(teams.every((t) => !t.isBot)).toBe(true);
    expect(teams.map((t) => t.teamId).sort()).toEqual(['MI', 'RCB']);
  });

  it('allows Friends mode with fillWithBots=true to start with 1 human + 9 bots', () => {
    const rm = createManager();
    const created = rm.createRoom('sock-h', {
      ownerName: 'Host',
      teamId: 'KKR',
      sessionId: 'sess-h',
      config: { mode: 'friends', preset: 'quick', enableRetentions: false, fillWithBots: true },
    });
    expect(created.ok).toBe(true);
    expect(rm.startRoom('sock-h').ok).toBe(true);

    const teams = Object.values(rm.getManagedRoom(created.data!.roomCode)!.state.teams);
    expect(teams).toHaveLength(10);
    expect(teams.filter((t) => t.isBot)).toHaveLength(9);
  });

  it('strips socketId and sessionId from sanitized team states and supports rejoin', () => {
    const rm = createManager();
    const created = rm.createRoom('sock-a', {
      ownerName: 'Alice',
      teamId: 'SRH',
      sessionId: 'sess-alice',
      config: { mode: 'friends', preset: 'quick' },
    });
    const code = created.data!.roomCode;

    // Sanitized room strips private team socketId/sessionId AND hostSessionId
    expect(created.data!.room.teams.SRH.socketId).toBeUndefined();
    expect(created.data!.room.teams.SRH.sessionId).toBeUndefined();
    expect(created.data!.room.hostSessionId).toBe('');

    const raw = rm.getManagedRoom(code)!.state;
    const sanitized = sanitizeRoomState(raw);
    expect(raw.teams.SRH.socketId).toBe('sock-a');
    expect(sanitized.teams.SRH.socketId).toBeUndefined();
    expect(sanitized.teams.SRH.sessionId).toBeUndefined();
    expect(sanitized.hostSessionId).toBe('');

    // Disconnect & rejoin with new socketId
    rm.disconnectSocket('sock-a');
    expect(raw.teams.SRH.connected).toBe(false);

    const rejoined = rm.rejoinRoom('sock-a-2', { roomCode: code, sessionId: 'sess-alice' });
    expect(rejoined.ok).toBe(true);
    expect(rejoined.data?.teamId).toBe('SRH');
    expect(raw.teams.SRH.connected).toBe(true);
    expect(raw.teams.SRH.socketId).toBe('sock-a-2');
  });

  it('rejects joining a solo room via joinRoom', () => {
    const rm = createManager();
    const solo = rm.createRoom('sock-s1', {
      ownerName: 'Solo',
      teamId: 'CSK',
      sessionId: 'sess-s1',
      config: { mode: 'solo', preset: 'quick' },
    });
    expect(solo.ok).toBe(true);
    const attempt = rm.joinRoom('sock-s2', {
      roomCode: solo.data!.roomCode,
      ownerName: 'Intruder',
      teamId: 'MI',
      sessionId: 'sess-s2',
    });
    expect(attempt.ok).toBe(false);
    expect(attempt.error).toMatch(/solo/i);
  });

  it('preserves active player, keeps deterministic order, resets set counters in startAccelerated, ignores disconnected humans, and caps recentSales at 20', () => {
    const pool = allPlayers.slice(0, 25);
    const room = makeRoom(['CSK', 'MI', 'RCB']);
    const engine = new AuctionEngine({
      room,
      players: pool,
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
    });
    const manyRoom = makeRoom(['CSK', 'MI']);
    const manyEngine = new AuctionEngine({
      room: manyRoom,
      players: allPlayers.slice(0, 24),
      enableBotAutoActions: false,
      tickIntervalMs: 60_000,
      ceremonyMs: 50,
    });

    try {
      engine.start();

      // Mark first player unsold via skip, then trigger accelerated while player #2 is active
      const firstId = room.auction!.currentPlayer!.id;
      engine.skipPlayer();
      const secondId = room.auction!.currentPlayer!.id;
      expect(engine.startAccelerated().ok).toBe(true);
      expect(room.auction!.isAccelerated).toBe(true);
      // Counters must be reset so playerIndexInSet <= totalPlayersInSet
      expect(room.auction!.playerIndexInSet).toBeLessThanOrEqual(room.auction!.totalPlayersInSet);
      const accIds = [room.auction!.currentPlayer!.id, ...room.auction!.upcomingPlayerIds];
      expect(accIds).toContain(firstId);
      expect(accIds).toContain(secondId);

      // Disconnected human does not stall acceleration when the only other connected human passes
      room.teams.RCB.connected = false;
      expect(engine.placeBid('CSK').ok).toBe(true);
      expect(engine.passPlayer('MI').ok).toBe(true);
      expect(room.auction!.hammerText).toBe('Going twice');

      // Verify recentSales cap at 20
      manyEngine.start();
      for (let i = 0; i < 23; i += 1) {
        if (manyRoom.phase !== 'auction' || !manyRoom.auction?.currentPlayer) break;
        manyRoom.teams.CSK.purseCr = 500;
        manyRoom.teams.MI.purseCr = 500;
        manyRoom.config.maxSquadSize = 30;
        manyRoom.config.maxOverseas = 30;
        manyEngine.placeBid('CSK');
        manyEngine.passPlayer('MI');
        manyEngine.tick(manyRoom.auction.timerEndsAt + 10);
        if (manyRoom.auction?.subPhase === 'sold_ceremony') {
          manyEngine.tick(manyRoom.auction.timerEndsAt + 10);
        }
      }
      expect(manyRoom.recentSales.length).toBeLessThanOrEqual(20);
    } finally {
      engine.dispose();
      manyEngine.dispose();
    }
  });

  it('limits live Solo bot bidding wars to at most 3 distinct bot contenders per lot', async () => {
    const rm = createManager();
    const created = rm.createRoom('sock-solo-cap', {
      ownerName: 'Solo',
      teamId: 'CSK',
      sessionId: 'sess-solo-cap',
      config: { mode: 'solo', preset: 'quick', enableRetentions: false },
    });
    expect(created.ok).toBe(true);
    const code = created.data!.roomCode;
    const managed = rm.getManagedRoom(code)!;

    const soloEngine = new AuctionEngine({
      room: managed.state,
      players: allPlayers.slice(0, 10),
      botBidDelayRangeMs: [5, 10],
      ceremonyMs: 20,
      tickIntervalMs: 20,
    });
    // Populate 9 bots
    for (const id of ['MI', 'RCB', 'KKR', 'SRH', 'RR', 'DC', 'PBKS', 'GT', 'LSG'] as TeamId[]) {
      managed.state.teams[id] = {
        teamId: id,
        ownerName: `${id} AI`,
        isBot: true,
        connected: true,
        purseCr: 100,
        startingPurseCr: 100,
        rtmCardsLeft: MAX_RETENTIONS_TOTAL,
        retentionsSubmitted: true,
        squad: [],
        overseasCount: 0,
        passedCurrent: false,
      };
    }

    try {
      soloEngine.start();
      await new Promise((r) => setTimeout(r, 250));
      const bidTeams = new Set(
        (managed.state.auction?.bidLog ?? [])
          .filter((b) => b.type === 'bid')
          .map((b) => b.teamId),
      );
      expect(bidTeams.size).toBeLessThanOrEqual(3);
    } finally {
      soloEngine.dispose();
    }
  });
});
