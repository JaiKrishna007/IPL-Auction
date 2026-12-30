import { Router } from 'express';
import type { AuctionSet, Player, PlayerRole, TeamConfig, TeamId } from '../../shared/types.js';
import {
  AUCTION_SET_ORDER,
  MAX_RETENTIONS_CAPPED,
  MAX_RETENTIONS_TOTAL,
  MAX_RETENTIONS_UNCAPPED,
  RETENTION_CAPPED_SLABS,
  RETENTION_UNCAPPED_COST,
  SET_LABELS,
} from '../../shared/rules.js';
import type { RoomManager } from '../engine/RoomManager.js';

export interface LogoEntry {
  data: Buffer;
  contentType: string;
}

export interface ApiRouterDeps {
  teams: TeamConfig[];
  players: Player[];
  roomManager: RoomManager;
  fetchTeamLogo: (teamId: TeamId) => Promise<LogoEntry | null>;
  teamLogoSourceById: Map<TeamId, string>;
}

const VALID_SETS = new Set<string>(AUCTION_SET_ORDER);
const VALID_ROLES = new Set<string>(['BAT', 'BOWL', 'AR', 'WK']);

function parseOptionalBoolean(val: unknown): boolean | undefined {
  if (val === 'true' || val === '1') return true;
  if (val === 'false' || val === '0') return false;
  return undefined;
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const { teams, players, roomManager, fetchTeamLogo, teamLogoSourceById } = deps;
  const router = Router();
  const teamById = new Map<TeamId, TeamConfig>(teams.map((t) => [t.id, t]));
  const playerById = new Map<string, Player>(players.map((p) => [p.id, p]));

  const withProxyLogo = (team: TeamConfig): TeamConfig => ({
    ...team,
    logoUrl: `/api/team-logo/${team.id}`,
  });

  // 1. Health check
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'ok',
      rooms: roomManager.getRoomCount(),
      teamsCount: teams.length,
      playersCount: players.length,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // 2. All franchises
  router.get('/teams', (_req, res) => {
    res.json(teams.map(withProxyLogo));
  });

  // 3. Single franchise metadata
  router.get('/teams/:teamId', (req, res) => {
    const teamId = String(req.params.teamId || '').toUpperCase() as TeamId;
    const team = teamById.get(teamId);
    if (!team) {
      res.status(404).json({ ok: false, error: 'Unknown franchise.' });
      return;
    }
    const eligibleRetentionCount = players.filter((p) => p.previousTeamId === teamId).length;
    res.json({
      ...withProxyLogo(team),
      eligibleRetentionCount,
    });
  });

  // 4. Eligible retention pool & 2026 slabs for a franchise
  router.get('/teams/:teamId/retentions', (req, res) => {
    const teamId = String(req.params.teamId || '').toUpperCase() as TeamId;
    const team = teamById.get(teamId);
    if (!team) {
      res.status(404).json({ ok: false, error: 'Unknown franchise.' });
      return;
    }
    const eligiblePlayers = players
      .filter((p) => p.previousTeamId === teamId)
      .sort((a, b) => Number(b.isCapped) - Number(a.isCapped) || b.rating - a.rating);
    res.json({
      team: withProxyLogo(team),
      players: eligiblePlayers,
      slabs: {
        capped: RETENTION_CAPPED_SLABS,
        uncapped: RETENTION_UNCAPPED_COST,
        maxTotal: MAX_RETENTIONS_TOTAL,
        maxCapped: MAX_RETENTIONS_CAPPED,
        maxUncapped: MAX_RETENTIONS_UNCAPPED,
      },
    });
  });

  // 5. Same-origin cached official franchise crest proxy
  router.get('/team-logo/:teamId', async (req, res) => {
    const teamId = String(req.params.teamId || '').toUpperCase() as TeamId;
    if (!teamLogoSourceById.has(teamId)) {
      res.status(404).json({ ok: false, error: 'Unknown team logo.' });
      return;
    }
    const logo = await fetchTeamLogo(teamId);
    if (!logo) {
      res.status(502).json({ ok: false, error: 'Failed to load team logo.' });
      return;
    }
    res.setHeader('Content-Type', logo.contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(logo.data);
  });

  // 6. Filterable players list
  router.get('/players', (req, res) => {
    const setParam = String(req.query.set || '').trim().toUpperCase();
    const roleParam = String(req.query.role || '').trim().toUpperCase();
    const teamParam = String(req.query.team || '').trim().toUpperCase();
    const searchParam = String(req.query.search || '').trim().toLowerCase();
    const overseas = parseOptionalBoolean(req.query.overseas);
    const capped = parseOptionalBoolean(req.query.capped);

    const hasFilters = Boolean(
      setParam || roleParam || teamParam || searchParam || overseas !== undefined || capped !== undefined,
    );
    if (!hasFilters) {
      res.json(players);
      return;
    }

    const filtered = players.filter((p) => {
      if (setParam && (!VALID_SETS.has(setParam) || p.set !== (setParam as AuctionSet))) return false;
      if (roleParam && (!VALID_ROLES.has(roleParam) || p.role !== (roleParam as PlayerRole))) return false;
      if (teamParam && p.previousTeamId !== teamParam) return false;
      if (overseas !== undefined && p.isOverseas !== overseas) return false;
      if (capped !== undefined && p.isCapped !== capped) return false;
      if (searchParam) {
        const hay = `${p.name} ${p.nationality} ${p.role} ${p.previousTeamId || ''} ${SET_LABELS[p.set]}`.toLowerCase();
        if (!hay.includes(searchParam)) return false;
      }
      return true;
    });

    res.json(filtered);
  });

  // 7. Single player details
  router.get('/players/:playerId', (req, res) => {
    const playerId = String(req.params.playerId || '').trim();
    const player = playerById.get(playerId);
    if (!player) {
      res.status(404).json({ ok: false, error: 'Player not found.' });
      return;
    }
    res.json(player);
  });

  // 8. Auction sets summary in official BCCI IPL 2026 order
  router.get('/sets', (_req, res) => {
    const grouped = new Map<AuctionSet, Player[]>();
    for (const set of AUCTION_SET_ORDER) grouped.set(set, []);
    for (const p of players) {
      const bucket = grouped.get(p.set);
      if (bucket) bucket.push(p);
    }
    res.json(
      AUCTION_SET_ORDER.map((id) => {
        const list = (grouped.get(id) ?? []).sort(
          (a, b) =>
            (a.auctionOrder ?? 9999) - (b.auctionOrder ?? 9999) ||
            b.rating - a.rating ||
            a.name.localeCompare(b.name),
        );
        return {
          id,
          label: SET_LABELS[id],
          count: list.length,
          players: list.map((p) => ({
            id: p.id,
            name: p.name,
            auctionOrder: p.auctionOrder,
            officialSetCode: p.officialSetCode,
            basePriceCr: p.basePriceCr,
          })),
        };
      }),
    );
  });

  // 9. Official IPL 2026 rules & presets
  router.get('/rules', (_req, res) => {
    res.json({
      season: 2026,
      bidSlabs: [
        { maxCr: 1, incrementCr: 0.05 },
        { maxCr: 2, incrementCr: 0.1 },
        { maxCr: 5, incrementCr: 0.2 },
        { maxCr: null, incrementCr: 0.25 },
      ],
      retentionSlabs: {
        capped: RETENTION_CAPPED_SLABS,
        uncapped: RETENTION_UNCAPPED_COST,
        maxTotal: MAX_RETENTIONS_TOTAL,
        maxCapped: MAX_RETENTIONS_CAPPED,
        maxUncapped: MAX_RETENTIONS_UNCAPPED,
      },
      squadRules: {
        minSquadSize: 18,
        maxSquadSize: 25,
        maxOverseas: 8,
        maxPlayingXIOverseas: 4,
      },
      presets: {
        mega: { purseCr: 120, bidTimerSec: 12, label: 'Mega Auction' },
        quick: { purseCr: 100, bidTimerSec: 7, label: 'Quick Auction' },
      },
    });
  });

  // 10. Public room lookup (for Friends invite/join verification)
  router.get('/rooms/:roomCode', (req, res) => {
    const code = String(req.params.roomCode || '').trim().toUpperCase();
    const managed = roomManager.getManagedRoom(code);
    if (!managed) {
      res.status(404).json({ ok: false, error: 'Room not found.' });
      return;
    }
    const { state } = managed;
    const teamList = Object.values(state.teams).filter(Boolean);
    const humanTeams = teamList.filter((t) => !t.isBot);
    res.json({
      roomCode: state.roomCode,
      mode: state.config.mode,
      phase: state.phase,
      preset: state.config.preset,
      joinable: state.phase === 'lobby' && state.config.mode === 'friends',
      takenTeams: humanTeams.map((t) => t.teamId),
      humanCount: humanTeams.length,
      fillWithBots: state.config.fillWithBots,
    });
  });

  return router;
}
