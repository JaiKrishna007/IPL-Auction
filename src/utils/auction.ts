import type { PlayerRole, RoomState, TeamConfig, TeamId, TeamState } from '../../shared/types';
import { getNextBidAmount, roundCrores, TEAM_IDS } from '../../shared/rules';

export function isTeamParticipating(team: TeamState | undefined): team is TeamState {
  if (!team) return false;
  if (team.isBot) return true;
  if (team.sessionId) return true;
  if (team.connected) return true;
  if (team.ownerName && team.ownerName.trim().length > 0) return true;
  if (team.squad.length > 0) return true;
  return false;
}

export function getParticipatingTeams(room: RoomState): TeamState[] {
  const ordered: TeamState[] = [];
  for (const id of TEAM_IDS) {
    const team = room.teams[id];
    if (isTeamParticipating(team)) {
      ordered.push(team);
    }
  }
  return ordered;
}

export function getTeamConfigMap(teams: TeamConfig[]): Record<TeamId, TeamConfig> {
  const map = {} as Record<TeamId, TeamConfig>;
  for (const t of teams) {
    map[t.id] = t;
  }
  return map;
}

export function getPlayerInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function roleLabel(role: PlayerRole): string {
  switch (role) {
    case 'BAT':
      return 'Batter';
    case 'BOWL':
      return 'Bowler';
    case 'AR':
      return 'All-rounder';
    case 'WK':
      return 'Wicketkeeper';
  }
}

export function roleGroupLabel(role: PlayerRole): string {
  switch (role) {
    case 'BAT':
      return 'Batters';
    case 'WK':
      return 'Wicketkeepers';
    case 'AR':
      return 'All-rounders';
    case 'BOWL':
      return 'Bowlers';
  }
}

export function getQuickRtmRaises(currentBidCr: number, maxAllowedCr: number): number[] {
  const steps: number[] = [];
  let val = roundCrores(currentBidCr);
  for (let i = 0; i < 4; i++) {
    val = getNextBidAmount(val, val, true);
    if (val <= maxAllowedCr) {
      steps.push(val);
    }
  }
  return steps;
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
