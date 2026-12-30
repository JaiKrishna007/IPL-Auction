import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { Server } from 'socket.io';
import type {
  ApiAck,
  ClientToServerEvents,
  ServerToClientEvents,
  TeamId,
} from '../shared/types.js';
import { loadPlayers, loadTeams } from './dataLoader.js';
import { RoomManager } from './engine/RoomManager.js';
import { createApiRouter, type LogoEntry } from './routes/api.js';

const PORT = Number(process.env.PORT || 3001);
const ALLOWED_REACTIONS = new Set(['🔥', '💰', '🔨', '😱', '👏', '❤️', '😂', '⚡']);

function resolveCorsOrigin(): string | string[] {
  const rawCorsOrigin = (process.env.CORS_ORIGIN || '').trim();
  const parsedOrigins = rawCorsOrigin
    ? rawCorsOrigin.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
  return parsedOrigins.length === 0 || parsedOrigins.includes('*') ? '*' : parsedOrigins;
}

export function createServer() {
  const corsOrigin = resolveCorsOrigin();
  const app = express();
  app.use(cors({ origin: corsOrigin }));
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: {
      origin: corsOrigin,
      methods: ['GET', 'POST'],
    },
  });

  const teams = loadTeams();
  const players = loadPlayers();
  const teamLogoSourceById = new Map<TeamId, string>(
    teams.map((t) => [t.id, t.logoUrl]),
  );
  const teamLogoCache = new Map<TeamId, LogoEntry>();
  const teamLogoInFlight = new Map<TeamId, Promise<LogoEntry | null>>();

  async function fetchTeamLogo(teamId: TeamId): Promise<LogoEntry | null> {
    const cached = teamLogoCache.get(teamId);
    if (cached) return cached;

    const existing = teamLogoInFlight.get(teamId);
    if (existing) return existing;

    const sourceUrl = teamLogoSourceById.get(teamId);
    if (!sourceUrl) return null;

    const promise = (async () => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 7000);
        try {
          const res = await fetch(sourceUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Accept: 'image/png,image/webp,image/*;q=0.9',
            },
            signal: controller.signal,
          });
          if (!res.ok) return null;
          const rawCt = res.headers.get('content-type') || 'image/png';
          const contentType = rawCt.startsWith('image/') ? rawCt : 'image/png';
          const arrayBuf = await res.arrayBuffer();
          const data = Buffer.from(arrayBuf);
          if (data.length === 0) return null;
          const entry = { data, contentType };
          teamLogoCache.set(teamId, entry);
          return entry;
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        return null;
      } finally {
        teamLogoInFlight.delete(teamId);
      }
    })();

    teamLogoInFlight.set(teamId, promise);
    return promise;
  }

  const roomManager = new RoomManager(
    {
      onStateChange: (roomCode, state) => {
        io.to(roomCode).emit('room:state', state);
      },
      onBidPlaced: (roomCode, payload) => {
        io.to(roomCode).emit('auction:bid_placed', payload);
      },
      onHammer: (roomCode, payload) => {
        io.to(roomCode).emit('auction:hammer', payload);
      },
      onError: (roomCode, message) => {
        io.to(roomCode).emit('room:error', { message });
      },
    },
    players,
  );

  app.use(
    '/api',
    createApiRouter({
      teams,
      players,
      roomManager,
      fetchTeamLogo,
      teamLogoSourceById,
    }),
  );

  // Serve built frontend in production
  const distDir = path.resolve(process.cwd(), 'dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    // Express 5-safe SPA fallback (avoids path-to-regexp wildcard syntax error)
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) {
        next();
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
        return;
      }
      next();
    });
  }

  function requireHost(socketId: string): { ok: true; roomCode: string } | { ok: false; error: string } {
  const ref = roomManager.getSocketRef(socketId);
  if (!ref) return { ok: false, error: 'You are not in a room.' };
  const managed = roomManager.getManagedRoom(ref.roomCode);
  if (!managed) return { ok: false, error: 'Room not found.' };
  if (managed.state.hostSessionId !== ref.sessionId) {
    return { ok: false, error: 'Only the host can perform this action.' };
  }
  return { ok: true, roomCode: ref.roomCode };
}

function safeAck<T>(cb: ((ack: ApiAck<T>) => void) | undefined, ack: ApiAck<T>): void {
  if (typeof cb === 'function') {
    cb(ack);
  }
}

io.on('connection', (socket) => {
  socket.on('room:create', (payload, cb) => {
    if (!payload || typeof payload !== 'object') {
      safeAck(cb, { ok: false, error: 'Invalid room create payload.' });
      return;
    }
    const res = roomManager.createRoom(socket.id, payload);
    if (res.ok && res.data) {
      socket.join(res.data.roomCode);
    }
    safeAck(cb, res);
  });

  socket.on('room:join', (payload, cb) => {
    if (!payload || typeof payload !== 'object') {
      safeAck(cb, { ok: false, error: 'Invalid room join payload.' });
      return;
    }
    const res = roomManager.joinRoom(socket.id, payload);
    if (res.ok && res.data) {
      socket.join(res.data.roomCode);
    }
    safeAck(cb, res);
  });

  socket.on('room:rejoin', (payload, cb) => {
    if (!payload || typeof payload !== 'object') {
      safeAck(cb, { ok: false, error: 'Invalid room rejoin payload.' });
      return;
    }
    const res = roomManager.rejoinRoom(socket.id, payload);
    if (res.ok && res.data) {
      socket.join(res.data.roomCode);
    }
    safeAck(cb, res);
  });

  socket.on('room:leave', (cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (ref) {
      socket.leave(ref.roomCode);
    }
    safeAck(cb, roomManager.leaveRoom(socket.id));
  });

  socket.on('room:switch_team', (payload, cb) => {
    if (!payload || typeof payload !== 'object' || !payload.teamId) {
      safeAck(cb, { ok: false, error: 'Missing teamId.' });
      return;
    }
    safeAck(cb, roomManager.switchTeam(socket.id, payload.teamId));
  });

  socket.on('room:update_config', (payload, cb) => {
    const cfg = payload && typeof payload === 'object' && payload.config ? payload.config : {};
    safeAck(cb, roomManager.updateConfig(socket.id, cfg));
  });

  socket.on('room:start', (cb) => {
    safeAck(cb, roomManager.startRoom(socket.id));
  });

  socket.on('retention:submit', (payload, cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction engine is not started.' });
      return;
    }
    const playerIds =
      payload && typeof payload === 'object' && Array.isArray(payload.playerIds)
        ? payload.playerIds
        : [];
    safeAck(cb, managed.engine.submitRetentions(ref.teamId, playerIds));
  });

  socket.on('retention:lock_all', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction engine is not started.' });
      return;
    }
    safeAck(cb, managed.engine.lockAllRetentions());
  });

  socket.on('auction:bid', (payload, cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(
      cb,
      managed.engine.placeBid(ref.teamId, payload?.expectedPlayerId, payload?.expectedAmountCr),
    );
  });

  socket.on('auction:pass', (cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.passPlayer(ref.teamId));
  });

  socket.on('auction:rtm_decision', (payload, cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.submitRtmDecision(ref.teamId, Boolean(payload?.useRtm)));
  });

  socket.on('auction:rtm_counter', (payload, cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.submitRtmCounter(ref.teamId, Number(payload?.counterBidCr)));
  });

  socket.on('auction:rtm_match', (payload, cb) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) {
      safeAck(cb, { ok: false, error: 'You are not in a room.' });
      return;
    }
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.submitRtmMatch(ref.teamId, Boolean(payload?.match)));
  });

  socket.on('auction:pause', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.pause());
  });

  socket.on('auction:resume', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.resume());
  });

  socket.on('auction:skip', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.skipPlayer());
  });

  socket.on('auction:accelerate', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.startAccelerated());
  });

  socket.on('auction:end', (cb) => {
    const hostCheck = requireHost(socket.id);
    if (!hostCheck.ok) {
      safeAck(cb, { ok: false, error: hostCheck.error });
      return;
    }
    const managed = roomManager.getManagedRoom(hostCheck.roomCode);
    if (!managed?.engine) {
      safeAck(cb, { ok: false, error: 'Auction is not running.' });
      return;
    }
    safeAck(cb, managed.engine.endAuction());
  });

  socket.on('room:chat', (payload, cb) => {
    safeAck(cb, roomManager.appendChat(socket.id, payload?.text ?? ''));
  });

  socket.on('room:reaction', (payload) => {
    const ref = roomManager.getSocketRef(socket.id);
    if (!ref) return;
    const managed = roomManager.getManagedRoom(ref.roomCode);
    if (!managed) return;
    const team = managed.state.teams[ref.teamId];
    if (!team) return;
    const emoji = (payload?.emoji || '').trim();
    if (!ALLOWED_REACTIONS.has(emoji)) return;

    io.to(ref.roomCode).emit('room:reaction', {
      teamId: team.teamId,
      ownerName: team.ownerName,
      emoji,
      timestamp: Date.now(),
    });
  });

  socket.on('disconnect', () => {
    roomManager.disconnectSocket(socket.id);
  });
});

  return {
    app,
    httpServer,
    io,
    roomManager,
    teams,
    players,
    fetchTeamLogo,
    close: () =>
      new Promise<void>((resolve) => {
        roomManager.dispose();
        io.close(() => {
          httpServer.close(() => resolve());
        });
      }),
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const server = createServer();
  server.httpServer.listen(PORT, () => {
    console.log(`IPL Mega Auction server listening on http://localhost:${PORT}`);
    // Warm in-memory official logo cache asynchronously so first load is instant
    void Promise.allSettled(server.teams.map((t) => server.fetchTeamLogo(t.id)));
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down...`);
    void server.close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
