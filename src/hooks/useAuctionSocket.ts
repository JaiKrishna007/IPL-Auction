import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  ApiAck,
  BidEntry,
  ClientToServerEvents,
  Player,
  ReactionEvent,
  RoomConfig,
  RoomJoinResult,
  RoomState,
  ServerToClientEvents,
  TeamConfig,
  TeamId,
} from '../../shared/types';
import { getSocketUrl } from '../config';
import {
  fetchHealth,
  fetchPlayers,
  fetchRules,
  fetchSets,
  fetchTeams,
  type RulesResponse,
  type ServerHealthResponse,
  type SetSummaryItem,
} from '../api/client';
import {
  buildRoomPath,
  parseInitialRoute,
  syncBrowserPath,
} from '../utils/router';
import { sound } from '../utils/sound';

const SESSION_KEY = 'ipl_auction_session_id';
const ROOM_KEY = 'ipl_auction_room_code';
const NAME_KEY = 'ipl_auction_owner_name';

function getOrCreateSessionId(): string {
  try {
    let existing = localStorage.getItem(SESSION_KEY);
    if (!existing) {
      existing =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(SESSION_KEY, existing);
    }
    return existing;
  } catch {
    return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export interface HammerBanner {
  type: 'sold' | 'unsold' | 'rtm';
  player: Player;
  teamId: TeamId | null;
  priceCr: number;
  isRtm?: boolean;
  timestamp: number;
}

export interface ToastItem {
  id: string;
  text: string;
  tone: 'info' | 'error' | 'success';
}

export function useAuctionSocket() {
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const lastSubPhaseRef = useRef<string | null>(null);
  const wasInRoomRef = useRef(false);
  const [sessionId] = useState<string>(() => getOrCreateSessionId());
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [teams, setTeams] = useState<TeamConfig[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [sets, setSets] = useState<SetSummaryItem[]>([]);
  const [rules, setRules] = useState<RulesResponse | null>(null);
  const [serverHealth, setServerHealth] = useState<ServerHealthResponse | null>(null);
  const [myTeamId, setMyTeamId] = useState<TeamId | null>(null);
  const [reactions, setReactions] = useState<ReactionEvent[]>([]);
  const [lastHammer, setLastHammer] = useState<HammerBanner | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [savedName, setSavedName] = useState<string>(() => {
    try {
      return localStorage.getItem(NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [initialRoute] = useState(() => {
    if (typeof window === 'undefined') {
      return { entryMode: 'solo' as const, roomCode: '' };
    }
    return parseInitialRoute(window.location.pathname, window.location.search);
  });
  const initialEntryMode = initialRoute.entryMode;
  const inviteRoomCode = initialRoute.roomCode;

  const pushToast = useCallback((text: string, tone: ToastItem['tone'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Load dedicated reference endpoints (health, teams, players, sets, rules)
  const loadReferenceData = useCallback(() => {
    void fetchHealth().then((data) => {
      if (data) setServerHealth(data);
    });
    void fetchTeams().then((data) => {
      if (data.length > 0) setTeams(data);
    });
    void fetchPlayers().then((data) => {
      if (data.length > 0) setPlayers(data);
    });
    void fetchSets().then((data) => {
      if (data.length > 0) setSets(data);
    });
    void fetchRules().then((data) => {
      if (data) setRules(data);
    });
  }, []);

  useEffect(() => {
    loadReferenceData();
  }, [loadReferenceData]);

  // Retry loading reference data when socket connects (helps after Render cold start)
  useEffect(() => {
    if (
      connected &&
      (teams.length === 0 || players.length === 0 || sets.length === 0 || !rules || !serverHealth)
    ) {
      loadReferenceData();
    }
  }, [connected, teams.length, players.length, sets.length, rules, serverHealth, loadReferenceData]);

  // Sync myTeamId whenever room state updates
  const syncMyTeamFromRoom = useCallback(
    (state: RoomState) => {
      const entries = Object.values(state.teams);
      const mine = entries.find((t) => t && t.sessionId === sessionId);
      if (mine) {
        setMyTeamId(mine.teamId);
      }
    },
    [sessionId],
  );

  // Establish Socket.IO connection
  useEffect(() => {
    const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io(getSocketUrl(), {
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 10,
    });
    socketRef.current = socket;

    const handleConnect = () => {
      setConnected(true);
      try {
        const storedRoom = localStorage.getItem(ROOM_KEY);
        const shouldRejoin = Boolean(storedRoom && (!inviteRoomCode || storedRoom === inviteRoomCode));
        if (shouldRejoin && storedRoom) {
          socket.emit('room:rejoin', { roomCode: storedRoom, sessionId }, (ack) => {
            if (ack.ok && ack.data) {
              setRoom(ack.data.room);
              setMyTeamId(ack.data.teamId);
            } else {
              localStorage.removeItem(ROOM_KEY);
            }
          });
        }
      } catch {
        // ignore
      }
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const handleState = (state: RoomState) => {
      const nextSub = state.auction?.subPhase ?? null;
      if (nextSub === 'rtm_decision' && lastSubPhaseRef.current !== 'rtm_decision') {
        sound.playRtm();
      }
      lastSubPhaseRef.current = nextSub;
      setRoom(state);
      syncMyTeamFromRoom(state);
    };

    const handleError = (payload: { message: string }) => {
      pushToast(payload.message, 'error');
    };

    const handleReaction = (ev: ReactionEvent) => {
      setReactions((prev) => [...prev.slice(-5), ev]);
      window.setTimeout(() => {
        setReactions((prev) => prev.filter((item) => item.timestamp !== ev.timestamp));
      }, 3600);
    };

    const handleBidPlaced = (_payload: {
      entry: BidEntry;
      currentBidCr: number;
      nextBidCr: number;
      highestBidderTeamId: TeamId;
    }) => {
      sound.playBid();
    };

    const handleHammer = (payload: {
      type: 'sold' | 'unsold' | 'rtm';
      player: Player;
      teamId: TeamId | null;
      priceCr: number;
      isRtm?: boolean;
    }) => {
      sound.playGavel(payload.type !== 'unsold');
      setLastHammer({ ...payload, timestamp: Date.now() });
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('room:state', handleState);
    socket.on('room:error', handleError);
    socket.on('room:reaction', handleReaction);
    socket.on('auction:bid_placed', handleBidPlaced);
    socket.on('auction:hammer', handleHammer);

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('room:state', handleState);
      socket.off('room:error', handleError);
      socket.off('room:reaction', handleReaction);
      socket.off('auction:bid_placed', handleBidPlaced);
      socket.off('auction:hammer', handleHammer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [inviteRoomCode, pushToast, sessionId, syncMyTeamFromRoom]);

  const emitAck = useCallback(
    <T = undefined>(
      fn: (socket: Socket<ServerToClientEvents, ClientToServerEvents>, cb: (ack: ApiAck<T>) => void) => void,
    ): Promise<ApiAck<T>> => {
      const socket = socketRef.current;
      if (!socket) {
        return Promise.resolve({ ok: false, error: 'Not connected to auction server.' });
      }
      return new Promise((resolve) => {
        fn(socket, (ack) => resolve(ack));
      });
    },
    [],
  );

  const persistName = useCallback((name: string) => {
    setSavedName(name);
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // ignore
    }
  }, []);

  const createRoom = useCallback(
    async (ownerName: string, teamId: TeamId, config: Partial<RoomConfig>): Promise<ApiAck<RoomJoinResult>> => {
      persistName(ownerName);
      const ack = await emitAck<RoomJoinResult>((s, cb) =>
        s.emit('room:create', { ownerName, teamId, sessionId, config }, cb),
      );
      if (ack.ok && ack.data) {
        setRoom(ack.data.room);
        setMyTeamId(ack.data.teamId);
        try {
          localStorage.setItem(ROOM_KEY, ack.data.roomCode);
          const url = new URL(window.location.href);
          url.searchParams.delete('room');
          window.history.replaceState({}, '', url.toString());
        } catch {
          // ignore
        }
      } else if (ack.error) {
        pushToast(ack.error, 'error');
      }
      return ack;
    },
    [emitAck, persistName, pushToast, sessionId],
  );

  const joinRoom = useCallback(
    async (roomCode: string, ownerName: string, teamId: TeamId): Promise<ApiAck<RoomJoinResult>> => {
      persistName(ownerName);
      const normalized = roomCode.trim().toUpperCase();
      const ack = await emitAck<RoomJoinResult>((s, cb) =>
        s.emit('room:join', { roomCode: normalized, ownerName, teamId, sessionId }, cb),
      );
      if (ack.ok && ack.data) {
        setRoom(ack.data.room);
        setMyTeamId(ack.data.teamId);
        try {
          localStorage.setItem(ROOM_KEY, ack.data.roomCode);
        } catch {
          // ignore
        }
      } else if (ack.error) {
        pushToast(ack.error, 'error');
      }
      return ack;
    },
    [emitAck, persistName, pushToast, sessionId],
  );

  // Automatically sync browser URL when room mode, code, or phase changes.
  // Push once on entering a room, then replaceState across phases so Back exits cleanly to landing.
  useEffect(() => {
    if (!room) {
      wasInRoomRef.current = false;
      return;
    }
    const enteringRoom = !wasInRoomRef.current;
    wasInRoomRef.current = true;
    syncBrowserPath(buildRoomPath(room.config.mode, room.roomCode, room.phase), enteringRoom);
  }, [room?.config.mode, room?.roomCode, room?.phase]);

  const leaveRoom = useCallback(async (options?: { skipHistory?: boolean }) => {
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit('room:leave', () => {});
    }
    wasInRoomRef.current = false;
    setRoom(null);
    setMyTeamId(null);
    setLastHammer(null);
    try {
      localStorage.removeItem(ROOM_KEY);
      if (!options?.skipHistory) {
        syncBrowserPath('/', true);
      }
    } catch {
      // ignore
    }
  }, []);

  // Handle browser Back button cleanly when inside a room or summary screen
  useEffect(() => {
    if (!room) return;
    const onPopState = () => {
      const path = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
      const isLandingPath = path === '/' || path === '/friends' || path === '/join';
      if (isLandingPath || room.phase === 'summary') {
        void leaveRoom({ skipHistory: true });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [room, leaveRoom]);

  const switchTeam = useCallback(
    async (teamId: TeamId) => {
      const ack = await emitAck<{ teamId: TeamId }>((s, cb) => s.emit('room:switch_team', { teamId }, cb));
      if (ack.ok && ack.data) {
        setMyTeamId(ack.data.teamId);
      } else if (ack.error) {
        pushToast(ack.error, 'error');
      }
      return ack;
    },
    [emitAck, pushToast],
  );

  const updateConfig = useCallback(
    async (config: Partial<RoomConfig>) => {
      const ack = await emitAck((s, cb) => s.emit('room:update_config', { config }, cb));
      if (!ack.ok && ack.error) pushToast(ack.error, 'error');
      return ack;
    },
    [emitAck, pushToast],
  );

  const startRoom = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('room:start', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const submitRetentions = useCallback(
    async (playerIds: string[]) => {
      const ack = await emitAck((s, cb) => s.emit('retention:submit', { playerIds }, cb));
      if (ack.ok) {
        pushToast('Retentions locked in.', 'success');
      } else if (ack.error) {
        pushToast(ack.error, 'error');
      }
      return ack;
    },
    [emitAck, pushToast],
  );

  const lockAllRetentions = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('retention:lock_all', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const placeBid = useCallback(
    async (expectedPlayerId?: string, expectedAmountCr?: number) => {
      const ack = await emitAck((s, cb) =>
        s.emit('auction:bid', { expectedPlayerId, expectedAmountCr }, cb),
      );
      if (!ack.ok && ack.error) pushToast(ack.error, 'error');
      return ack;
    },
    [emitAck, pushToast],
  );

  const passPlayer = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:pass', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const rtmDecision = useCallback(
    async (useRtm: boolean) => {
      const ack = await emitAck((s, cb) => s.emit('auction:rtm_decision', { useRtm }, cb));
      if (!ack.ok && ack.error) pushToast(ack.error, 'error');
      return ack;
    },
    [emitAck, pushToast],
  );

  const rtmCounter = useCallback(
    async (counterBidCr: number) => {
      const ack = await emitAck((s, cb) => s.emit('auction:rtm_counter', { counterBidCr }, cb));
      if (!ack.ok && ack.error) pushToast(ack.error, 'error');
      return ack;
    },
    [emitAck, pushToast],
  );

  const rtmMatch = useCallback(
    async (match: boolean) => {
      const ack = await emitAck((s, cb) => s.emit('auction:rtm_match', { match }, cb));
      if (!ack.ok && ack.error) pushToast(ack.error, 'error');
      return ack;
    },
    [emitAck, pushToast],
  );

  const pauseAuction = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:pause', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const resumeAuction = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:resume', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const skipPlayer = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:skip', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const accelerateAuction = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:accelerate', cb));
    if (ack.ok) {
      pushToast('Accelerated unsold round triggered.', 'info');
    } else if (ack.error) {
      pushToast(ack.error, 'error');
    }
    return ack;
  }, [emitAck, pushToast]);

  const endAuction = useCallback(async () => {
    const ack = await emitAck((s, cb) => s.emit('auction:end', cb));
    if (!ack.ok && ack.error) pushToast(ack.error, 'error');
    return ack;
  }, [emitAck, pushToast]);

  const sendReaction = useCallback((emoji: string) => {
    socketRef.current?.emit('room:reaction', { emoji });
  }, []);

  const isHost = Boolean(room && room.hostSessionId === sessionId);

  return {
    connected,
    sessionId,
    room,
    teams,
    players,
    sets,
    rules,
    serverHealth,
    myTeamId,
    isHost,
    savedName,
    initialEntryMode,
    inviteRoomCode,
    reactions,
    lastHammer,
    toasts,
    pushToast,
    dismissToast,
    createRoom,
    joinRoom,
    leaveRoom,
    switchTeam,
    updateConfig,
    startRoom,
    submitRetentions,
    lockAllRetentions,
    placeBid,
    passPlayer,
    rtmDecision,
    rtmCounter,
    rtmMatch,
    pauseAuction,
    resumeAuction,
    skipPlayer,
    accelerateAuction,
    endAuction,
    sendReaction,
  };
}
