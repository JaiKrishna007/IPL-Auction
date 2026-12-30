import { MAX_RETENTIONS_TOTAL, TEAM_IDS } from '../../shared/rules.js';
import type {
  ApiAck,
  BidEntry,
  CreateRoomPayload,
  JoinRoomPayload,
  Player,
  RejoinRoomPayload,
  RoomConfig,
  RoomJoinResult,
  RoomPreset,
  RoomState,
  TeamId,
  TeamState,
} from '../../shared/types.js';
import { getTeamMap, loadPlayers } from '../dataLoader.js';
import { AuctionEngine } from './AuctionEngine.js';

export interface RoomBroadcastCallbacks {
  onStateChange: (roomCode: string, state: RoomState) => void;
  onBidPlaced: (
    roomCode: string,
    payload: {
      entry: BidEntry;
      currentBidCr: number;
      nextBidCr: number;
      highestBidderTeamId: TeamId;
    },
  ) => void;
  onHammer: (
    roomCode: string,
    payload: {
      type: 'sold' | 'unsold' | 'rtm';
      player: Player;
      teamId: TeamId | null;
      priceCr: number;
      isRtm?: boolean;
    },
  ) => void;
  onError: (roomCode: string, message: string) => void;
}

interface ManagedRoom {
  state: RoomState;
  engine: AuctionEngine | null;
  lastActivityAt: number;
  hostMigrateTimer: NodeJS.Timeout | null;
}

interface SocketRef {
  roomCode: string;
  sessionId: string;
  teamId: TeamId;
}

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const HOST_MIGRATE_GRACE_MS = 25_000;

function presetDefaults(preset: RoomPreset): { purseCr: number; bidTimerSec: number } {
  if (preset === 'quick') {
    return { purseCr: 100, bidTimerSec: 7 };
  }
  return { purseCr: 120, bidTimerSec: 12 };
}

function logId(): string {
  return `log-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function sanitizeRoomState(state: RoomState): RoomState {
  const cleanTeams = {} as Record<TeamId, TeamState>;
  for (const [id, team] of Object.entries(state.teams) as [TeamId, TeamState][]) {
    if (!team) continue;
    cleanTeams[id] = {
      ...team,
      socketId: undefined,
      sessionId: undefined,
    };
  }
  return {
    ...state,
    hostSessionId: '',
    teams: cleanTeams,
  };
}

export class RoomManager {
  private readonly rooms = new Map<string, ManagedRoom>();
  private readonly socketRefs = new Map<string, SocketRef>();
  private readonly players: Player[];
  private readonly callbacks: RoomBroadcastCallbacks;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(callbacks: RoomBroadcastCallbacks, players?: Player[]) {
    this.callbacks = callbacks;
    this.players = players ?? loadPlayers();
    this.cleanupTimer = setInterval(() => this.cleanupExpiredRooms(), 60_000);
    this.cleanupTimer.unref?.();
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public getSocketRef(socketId: string): SocketRef | undefined {
    return this.socketRefs.get(socketId);
  }

  public getManagedRoom(roomCode: string): { state: RoomState; engine: AuctionEngine | null } | undefined {
    const r = this.rooms.get(roomCode.toUpperCase());
    if (!r) return undefined;
    return { state: r.state, engine: r.engine };
  }

  public createRoom(socketId: string, payload: CreateRoomPayload): ApiAck<RoomJoinResult> {
    const ownerName = (payload.ownerName || '').trim().slice(0, 24);
    if (!ownerName) {
      return { ok: false, error: 'Please enter your name.' };
    }
    if (!TEAM_IDS.includes(payload.teamId)) {
      return { ok: false, error: 'Invalid franchise selected.' };
    }
    const sessionId = (payload.sessionId || '').trim();
    if (!sessionId) {
      return { ok: false, error: 'Missing session identifier.' };
    }

    // Leave any previous room this socket was in
    this.detachSocketSilently(socketId);

    const mode = payload.config?.mode === 'friends' ? 'friends' : 'solo';
    const preset: RoomPreset = payload.config?.preset === 'quick' ? 'quick' : 'mega';
    const defaults = presetDefaults(preset);

    const config: RoomConfig = {
      mode,
      preset,
      purseCr: this.clampPurse(payload.config?.purseCr ?? defaults.purseCr),
      bidTimerSec: this.clampTimer(payload.config?.bidTimerSec ?? defaults.bidTimerSec),
      enableRetentions: payload.config?.enableRetentions ?? true,
      // Strict bot rule: solo always fills bots; friends defaults strictly to FALSE (0 bots)
      fillWithBots: mode === 'solo' ? true : Boolean(payload.config?.fillWithBots ?? false),
      minSquadSize: payload.config?.minSquadSize ?? 18,
      maxSquadSize: payload.config?.maxSquadSize ?? 25,
      maxOverseas: payload.config?.maxOverseas ?? 8,
    };

    const roomCode = this.generateUniqueCode();
    const hostTeam: TeamState = {
      teamId: payload.teamId,
      ownerName,
      isBot: false,
      connected: true,
      socketId,
      sessionId,
      isHost: true,
      purseCr: config.purseCr,
      startingPurseCr: config.purseCr,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      retentionsSubmitted: false,
      squad: [],
      overseasCount: 0,
      passedCurrent: false,
    };

    const state: RoomState = {
      roomCode,
      createdAt: Date.now(),
      hostSessionId: sessionId,
      config,
      phase: 'lobby',
      teams: { [payload.teamId]: hostTeam } as Record<TeamId, TeamState>,
      auction: null,
      unsoldPlayers: [],
      recentSales: [],
      log: [
        {
          id: logId(),
          timestamp: Date.now(),
          type: 'system',
          text: `${ownerName} created room ${roomCode} (${mode === 'solo' ? 'Solo vs 9 Bots' : 'Friends Room'}).`,
          teamId: payload.teamId,
        },
      ],
    };

    const managed: ManagedRoom = {
      state,
      engine: null,
      lastActivityAt: Date.now(),
      hostMigrateTimer: null,
    };

    this.rooms.set(roomCode, managed);
    this.socketRefs.set(socketId, { roomCode, sessionId, teamId: payload.teamId });

    return {
      ok: true,
      data: {
        roomCode,
        teamId: payload.teamId,
        sessionId,
        room: sanitizeRoomState(state),
      },
    };
  }

  public joinRoom(socketId: string, payload: JoinRoomPayload): ApiAck<RoomJoinResult> {
    const roomCode = (payload.roomCode || '').trim().toUpperCase();
    const managed = this.rooms.get(roomCode);
    if (!managed) {
      return { ok: false, error: `Room "${roomCode}" not found.` };
    }
    const ownerName = (payload.ownerName || '').trim().slice(0, 24);
    if (!ownerName) {
      return { ok: false, error: 'Please enter your name.' };
    }
    const sessionId = (payload.sessionId || '').trim();
    if (!sessionId) {
      return { ok: false, error: 'Missing session identifier.' };
    }

    // If this session is already in the room, rejoin cleanly
    const existing = this.findTeamBySession(managed.state, sessionId);
    if (existing) {
      return this.rejoinRoom(socketId, { roomCode, sessionId });
    }

    if (managed.state.config.mode === 'solo') {
      return { ok: false, error: 'Cannot join a solo auction room.' };
    }
    if (managed.state.phase !== 'lobby') {
      return { ok: false, error: 'This auction has already started.' };
    }
    if (!TEAM_IDS.includes(payload.teamId)) {
      return { ok: false, error: 'Invalid franchise selected.' };
    }
    if (managed.state.teams[payload.teamId]) {
      return { ok: false, error: `${payload.teamId} is already taken. Choose another franchise.` };
    }

    this.detachSocketSilently(socketId);

    const teamState: TeamState = {
      teamId: payload.teamId,
      ownerName,
      isBot: false,
      connected: true,
      socketId,
      sessionId,
      isHost: false,
      purseCr: managed.state.config.purseCr,
      startingPurseCr: managed.state.config.purseCr,
      rtmCardsLeft: MAX_RETENTIONS_TOTAL,
      retentionsSubmitted: false,
      squad: [],
      overseasCount: 0,
      passedCurrent: false,
    };

    managed.state.teams[payload.teamId] = teamState;
    managed.lastActivityAt = Date.now();
    this.appendLog(
      managed.state,
      'join',
      `${ownerName} joined as ${payload.teamId}.`,
      payload.teamId,
    );

    this.socketRefs.set(socketId, { roomCode, sessionId, teamId: payload.teamId });
    this.emitState(managed);

    return {
      ok: true,
      data: {
        roomCode,
        teamId: payload.teamId,
        sessionId,
        room: sanitizeRoomState(managed.state),
      },
    };
  }

  public rejoinRoom(socketId: string, payload: RejoinRoomPayload): ApiAck<RoomJoinResult> {
    const roomCode = (payload.roomCode || '').trim().toUpperCase();
    const managed = this.rooms.get(roomCode);
    if (!managed) {
      return { ok: false, error: 'Room no longer exists.' };
    }
    const sessionId = (payload.sessionId || '').trim();
    const team = this.findTeamBySession(managed.state, sessionId);
    if (!team) {
      return { ok: false, error: 'Session not found in this room.' };
    }

    // Cancel pending host migration if host reconnected in time
    if (managed.state.hostSessionId === sessionId && managed.hostMigrateTimer) {
      clearTimeout(managed.hostMigrateTimer);
      managed.hostMigrateTimer = null;
    }

    // Clean old socket binding if present
    if (team.socketId && team.socketId !== socketId) {
      this.socketRefs.delete(team.socketId);
    }

    team.socketId = socketId;
    team.connected = true;
    managed.lastActivityAt = Date.now();
    this.socketRefs.set(socketId, { roomCode, sessionId, teamId: team.teamId });

    this.emitState(managed);

    return {
      ok: true,
      data: {
        roomCode,
        teamId: team.teamId,
        sessionId,
        room: sanitizeRoomState(managed.state),
      },
    };
  }

  public leaveRoom(socketId: string): ApiAck {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return { ok: true };

    this.socketRefs.delete(socketId);
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return { ok: true };

    const team = managed.state.teams[ref.teamId];
    if (team && team.sessionId === ref.sessionId) {
      if (managed.state.phase === 'lobby') {
        delete managed.state.teams[ref.teamId];
        this.appendLog(managed.state, 'system', `${team.ownerName} left the lobby.`);
      } else {
        team.connected = false;
        team.socketId = undefined;
        this.appendLog(managed.state, 'system', `${team.ownerName} disconnected.`);
      }

      if (managed.state.hostSessionId === ref.sessionId) {
        this.migrateHostNow(managed);
      }
    }

    managed.lastActivityAt = Date.now();
    this.emitState(managed);
    this.maybeDeleteEmptyLobby(ref.roomCode);
    return { ok: true };
  }

  public disconnectSocket(socketId: string): void {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return;

    this.socketRefs.delete(socketId);
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return;

    const team = managed.state.teams[ref.teamId];
    if (!team || team.sessionId !== ref.sessionId) return;

    team.connected = false;
    team.socketId = undefined;
    managed.lastActivityAt = Date.now();

    // Give host a grace window to refresh/reconnect before migrating
    if (managed.state.hostSessionId === ref.sessionId) {
      if (managed.hostMigrateTimer) clearTimeout(managed.hostMigrateTimer);
      managed.hostMigrateTimer = setTimeout(() => {
        managed.hostMigrateTimer = null;
        if (!this.rooms.has(ref.roomCode)) return;
        const hostTeam = this.findTeamBySession(managed.state, ref.sessionId);
        if (hostTeam && !hostTeam.connected) {
          this.migrateHostNow(managed);
          this.emitState(managed);
        }
      }, HOST_MIGRATE_GRACE_MS);
      managed.hostMigrateTimer.unref?.();
    }

    this.emitState(managed);
  }

  public switchTeam(socketId: string, targetTeamId: TeamId): ApiAck<{ teamId: TeamId }> {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return { ok: false, error: 'Not in a room.' };
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return { ok: false, error: 'Room not found.' };
    if (managed.state.phase !== 'lobby') {
      return { ok: false, error: 'Cannot switch teams after the auction starts.' };
    }
    if (!TEAM_IDS.includes(targetTeamId)) {
      return { ok: false, error: 'Invalid franchise.' };
    }
    if (ref.teamId === targetTeamId) {
      return { ok: true, data: { teamId: targetTeamId } };
    }
    if (managed.state.teams[targetTeamId]) {
      return { ok: false, error: `${targetTeamId} is already taken.` };
    }

    const currentTeam = managed.state.teams[ref.teamId];
    if (!currentTeam) return { ok: false, error: 'Current team state missing.' };

    delete managed.state.teams[ref.teamId];
    const movedTeam: TeamState = {
      ...currentTeam,
      teamId: targetTeamId,
    };
    managed.state.teams[targetTeamId] = movedTeam;
    ref.teamId = targetTeamId;
    managed.lastActivityAt = Date.now();

    this.emitState(managed);
    return { ok: true, data: { teamId: targetTeamId } };
  }

  public updateConfig(socketId: string, partial: Partial<RoomConfig>): ApiAck {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return { ok: false, error: 'Not in a room.' };
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return { ok: false, error: 'Room not found.' };
    if (managed.state.hostSessionId !== ref.sessionId) {
      return { ok: false, error: 'Only the host can update room settings.' };
    }
    if (managed.state.phase !== 'lobby') {
      return { ok: false, error: 'Cannot change settings after the auction starts.' };
    }

    const cfg = managed.state.config;
    if (partial.preset && partial.preset !== cfg.preset) {
      cfg.preset = partial.preset;
      const defaults = presetDefaults(partial.preset);
      if (partial.purseCr === undefined) cfg.purseCr = defaults.purseCr;
      if (partial.bidTimerSec === undefined) cfg.bidTimerSec = defaults.bidTimerSec;
    }
    if (partial.purseCr !== undefined) cfg.purseCr = this.clampPurse(partial.purseCr);
    if (partial.bidTimerSec !== undefined) cfg.bidTimerSec = this.clampTimer(partial.bidTimerSec);
    if (partial.enableRetentions !== undefined) {
      cfg.enableRetentions = Boolean(partial.enableRetentions);
    }
    if (cfg.mode === 'solo') {
      cfg.fillWithBots = true;
    } else if (partial.fillWithBots !== undefined) {
      cfg.fillWithBots = Boolean(partial.fillWithBots);
    }

    // Keep lobby team purses synced with configured purse
    for (const team of Object.values(managed.state.teams) as TeamState[]) {
      if (!team) continue;
      team.purseCr = cfg.purseCr;
      team.startingPurseCr = cfg.purseCr;
    }

    managed.lastActivityAt = Date.now();
    this.emitState(managed);
    return { ok: true };
  }

  public startRoom(socketId: string): ApiAck {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return { ok: false, error: 'Not in a room.' };
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return { ok: false, error: 'Room not found.' };
    if (managed.state.hostSessionId !== ref.sessionId) {
      return { ok: false, error: 'Only the host can start the auction.' };
    }
    if (managed.state.phase !== 'lobby') {
      return { ok: false, error: 'Auction has already started.' };
    }

    const humanTeams = (Object.values(managed.state.teams) as TeamState[]).filter(
      (t) => t && !t.isBot,
    );
    const { config } = managed.state;

    // Strict bot rule validation
    if (config.mode === 'friends' && !config.fillWithBots && humanTeams.length < 2) {
      return {
        ok: false,
        error: 'At least 2 friends must join (or enable "Fill remaining teams with AI bots").',
      };
    }

    if (config.mode === 'solo' || config.fillWithBots) {
      const teamMap = getTeamMap();
      for (const teamId of TEAM_IDS) {
        if (!managed.state.teams[teamId]) {
          const info = teamMap.get(teamId);
          managed.state.teams[teamId] = {
            teamId,
            ownerName: `${info?.shortName ?? teamId} AI`,
            isBot: true,
            connected: true,
            isHost: false,
            purseCr: config.purseCr,
            startingPurseCr: config.purseCr,
            rtmCardsLeft: MAX_RETENTIONS_TOTAL,
            retentionsSubmitted: false,
            squad: [],
            overseasCount: 0,
            passedCurrent: false,
          };
        }
      }
    }

    managed.lastActivityAt = Date.now();
    const roomCode = managed.state.roomCode;

    managed.engine?.dispose();
    managed.engine = new AuctionEngine({
      room: managed.state,
      players: this.players,
      callbacks: {
        onStateChange: (state) => {
          managed.lastActivityAt = Date.now();
          this.callbacks.onStateChange(roomCode, sanitizeRoomState(state));
        },
        onBidPlaced: (payload) => {
          this.callbacks.onBidPlaced(roomCode, payload);
        },
        onHammer: (payload) => {
          this.callbacks.onHammer(roomCode, payload);
        },
        onError: (msg) => {
          this.callbacks.onError(roomCode, msg);
        },
      },
    });
    managed.engine.start();

    return { ok: true };
  }

  public appendChat(socketId: string, text: string): ApiAck {
    const ref = this.socketRefs.get(socketId);
    if (!ref) return { ok: false, error: 'Not in a room.' };
    const managed = this.rooms.get(ref.roomCode);
    if (!managed) return { ok: false, error: 'Room not found.' };
    const team = managed.state.teams[ref.teamId];
    if (!team) return { ok: false, error: 'Team not found.' };

    const clean = (text || '').trim().slice(0, 180);
    if (!clean) return { ok: false, error: 'Empty message.' };

    this.appendLog(managed.state, 'chat', `${team.ownerName}: ${clean}`, team.teamId);
    managed.lastActivityAt = Date.now();
    this.emitState(managed);
    return { ok: true };
  }

  public dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    for (const managed of this.rooms.values()) {
      if (managed.hostMigrateTimer) clearTimeout(managed.hostMigrateTimer);
      managed.engine?.dispose();
    }
    this.rooms.clear();
    this.socketRefs.clear();
  }

  private migrateHostNow(managed: ManagedRoom): void {
    const candidates = (Object.values(managed.state.teams) as TeamState[]).filter(
      (t) => t && !t.isBot && t.sessionId,
    );
    const connected = candidates.filter((t) => t.connected);
    const nextHost = connected[0] ?? candidates[0];

    for (const team of Object.values(managed.state.teams) as TeamState[]) {
      if (!team) continue;
      team.isHost = false;
    }

    if (nextHost && nextHost.sessionId) {
      managed.state.hostSessionId = nextHost.sessionId;
      nextHost.isHost = true;
      this.appendLog(
        managed.state,
        'system',
        `${nextHost.ownerName} (${nextHost.teamId}) is now the host.`,
        nextHost.teamId,
      );
    }
  }

  private findTeamBySession(state: RoomState, sessionId: string): TeamState | undefined {
    for (const team of Object.values(state.teams) as TeamState[]) {
      if (team && team.sessionId === sessionId) return team;
    }
    return undefined;
  }

  private detachSocketSilently(socketId: string): void {
    if (this.socketRefs.has(socketId)) {
      this.leaveRoom(socketId);
    }
  }

  private maybeDeleteEmptyLobby(roomCode: string): void {
    const managed = this.rooms.get(roomCode);
    if (!managed) return;
    const anyHuman = (Object.values(managed.state.teams) as TeamState[]).some(
      (t) => t && !t.isBot,
    );
    if (!anyHuman) {
      if (managed.hostMigrateTimer) clearTimeout(managed.hostMigrateTimer);
      managed.engine?.dispose();
      this.rooms.delete(roomCode);
    }
  }

  private cleanupExpiredRooms(): void {
    const now = Date.now();
    for (const [code, managed] of this.rooms.entries()) {
      const anyConnected = (Object.values(managed.state.teams) as TeamState[]).some(
        (t) => t && !t.isBot && t.connected,
      );
      if (!anyConnected && now - managed.lastActivityAt > ROOM_TTL_MS) {
        if (managed.hostMigrateTimer) clearTimeout(managed.hostMigrateTimer);
        managed.engine?.dispose();
        this.rooms.delete(code);
      }
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      let code = '';
      for (let i = 0; i < 6; i += 1) {
        code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `IPL${Math.floor(100 + Math.random() * 900)}`;
  }

  private clampPurse(purseCr: number): number {
    if (!Number.isFinite(purseCr)) return 120;
    return Math.max(40, Math.min(200, Math.round(purseCr)));
  }

  private clampTimer(sec: number): number {
    if (!Number.isFinite(sec)) return 12;
    return Math.max(5, Math.min(30, Math.round(sec)));
  }

  private appendLog(
    state: RoomState,
    type: RoomState['log'][number]['type'],
    text: string,
    teamId?: TeamId,
  ): void {
    state.log = [
      {
        id: logId(),
        timestamp: Date.now(),
        type,
        text,
        teamId,
      },
      ...state.log,
    ].slice(0, 80);
  }

  private emitState(managed: ManagedRoom): void {
    this.callbacks.onStateChange(
      managed.state.roomCode,
      sanitizeRoomState(managed.state),
    );
  }
}
