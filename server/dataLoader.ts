import fs from 'node:fs';
import path from 'node:path';
import type { Player, TeamConfig, TeamId } from '../shared/types.js';

let cachedTeams: TeamConfig[] | null = null;
let cachedPlayers: Player[] | null = null;
let cachedTeamMap: Map<TeamId, TeamConfig> | null = null;

function resolveDataFile(filename: string): string {
  return path.resolve(process.cwd(), 'data', filename);
}

export function loadTeams(): TeamConfig[] {
  if (!cachedTeams) {
    const filePath = resolveDataFile('teams.json');
    const raw = fs.readFileSync(filePath, 'utf-8');
    cachedTeams = JSON.parse(raw) as TeamConfig[];
  }
  return cachedTeams;
}

export function getTeamMap(): Map<TeamId, TeamConfig> {
  if (!cachedTeamMap) {
    cachedTeamMap = new Map<TeamId, TeamConfig>();
    for (const team of loadTeams()) {
      cachedTeamMap.set(team.id, team);
    }
  }
  return cachedTeamMap;
}

export function loadPlayers(): Player[] {
  if (!cachedPlayers) {
    const filePath = resolveDataFile('players.json');
    const raw = fs.readFileSync(filePath, 'utf-8');
    cachedPlayers = JSON.parse(raw) as Player[];
  }
  return cachedPlayers;
}
