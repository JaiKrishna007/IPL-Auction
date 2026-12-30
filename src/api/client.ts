import type { AuctionSet, Player, PlayerRole, TeamConfig, TeamId } from '../../shared/types';
import { apiUrl } from '../config';

export interface ServerHealthResponse {
  ok: boolean;
  status: string;
  rooms: number;
  teamsCount: number;
  playersCount: number;
  uptimeSec: number;
}

export interface TeamDetailsResponse extends TeamConfig {
  eligibleRetentionCount: number;
}

export interface RetentionSlabsInfo {
  capped: number[];
  uncapped: number;
  maxTotal: number;
  maxCapped: number;
  maxUncapped: number;
}

export interface TeamRetentionsResponse {
  team: TeamConfig;
  players: Player[];
  slabs: RetentionSlabsInfo;
}

export interface SetSummaryItem {
  id: AuctionSet;
  label: string;
  count: number;
  players?: {
    id: string;
    name: string;
    auctionOrder?: number;
    officialSetCode?: string;
    basePriceCr: number;
  }[];
}

export interface RulesResponse {
  season: number;
  bidSlabs: { maxCr: number | null; incrementCr: number }[];
  retentionSlabs: RetentionSlabsInfo;
  squadRules: {
    minSquadSize: number;
    maxSquadSize: number;
    maxOverseas: number;
    maxPlayingXIOverseas: number;
  };
  presets: {
    mega: { purseCr: number; bidTimerSec: number; label: string };
    quick: { purseCr: number; bidTimerSec: number; label: string };
  };
}

export interface RoomLookupResponse {
  roomCode: string;
  mode: string;
  phase: string;
  preset: string;
  joinable: boolean;
  takenTeams: TeamId[];
  humanCount: number;
  fillWithBots: boolean;
}

export interface PlayerQueryParams {
  set?: AuctionSet;
  role?: PlayerRole;
  team?: TeamId;
  overseas?: boolean;
  capped?: boolean;
  search?: string;
}

function resolveTeamLogo(team: TeamConfig): TeamConfig {
  return {
    ...team,
    logoUrl: team.logoUrl ? apiUrl(team.logoUrl) : team.logoUrl,
  };
}

export async function fetchHealth(): Promise<ServerHealthResponse | null> {
  try {
    const res = await fetch(apiUrl('/api/health'));
    if (!res.ok) return null;
    return (await res.json()) as ServerHealthResponse;
  } catch {
    return null;
  }
}

export async function fetchTeams(): Promise<TeamConfig[]> {
  try {
    const res = await fetch(apiUrl('/api/teams'));
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as TeamConfig[]).map(resolveTeamLogo) : [];
  } catch {
    return [];
  }
}

export async function fetchTeamDetails(teamId: TeamId): Promise<TeamDetailsResponse | null> {
  try {
    const res = await fetch(apiUrl(`/api/teams/${encodeURIComponent(teamId)}`));
    if (!res.ok) return null;
    const data = (await res.json()) as TeamDetailsResponse;
    return { ...data, ...resolveTeamLogo(data) };
  } catch {
    return null;
  }
}

export async function fetchTeamRetentions(teamId: TeamId): Promise<TeamRetentionsResponse | null> {
  try {
    const res = await fetch(apiUrl(`/api/teams/${encodeURIComponent(teamId)}/retentions`));
    if (!res.ok) return null;
    const data = (await res.json()) as TeamRetentionsResponse;
    return {
      ...data,
      team: resolveTeamLogo(data.team),
    };
  } catch {
    return null;
  }
}

export async function fetchPlayers(params?: PlayerQueryParams): Promise<Player[]> {
  try {
    const qs = new URLSearchParams();
    if (params?.set) qs.set('set', params.set);
    if (params?.role) qs.set('role', params.role);
    if (params?.team) qs.set('team', params.team);
    if (params?.overseas !== undefined) qs.set('overseas', String(params.overseas));
    if (params?.capped !== undefined) qs.set('capped', String(params.capped));
    if (params?.search) qs.set('search', params.search);
    const query = qs.toString();
    const res = await fetch(apiUrl(query ? `/api/players?${query}` : '/api/players'));
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as Player[]) : [];
  } catch {
    return [];
  }
}

export async function fetchPlayerById(playerId: string): Promise<Player | null> {
  try {
    const res = await fetch(apiUrl(`/api/players/${encodeURIComponent(playerId)}`));
    if (!res.ok) return null;
    return (await res.json()) as Player;
  } catch {
    return null;
  }
}

export async function fetchSets(): Promise<SetSummaryItem[]> {
  try {
    const res = await fetch(apiUrl('/api/sets'));
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? (data as SetSummaryItem[]) : [];
  } catch {
    return [];
  }
}

export async function fetchRules(): Promise<RulesResponse | null> {
  try {
    const res = await fetch(apiUrl('/api/rules'));
    if (!res.ok) return null;
    return (await res.json()) as RulesResponse;
  } catch {
    return null;
  }
}

export async function fetchRoomInfo(
  roomCode: string,
): Promise<{ status: number; data: RoomLookupResponse | null }> {
  const res = await fetch(apiUrl(`/api/rooms/${encodeURIComponent(roomCode)}`));
  if (!res.ok) return { status: res.status, data: null };
  return { status: res.status, data: (await res.json()) as RoomLookupResponse };
}
