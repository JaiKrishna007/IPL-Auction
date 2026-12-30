import { useEffect, useMemo, useState } from 'react';
import { Check, Lock, LogOut, Volume2, VolumeX } from 'lucide-react';
import type { Player, RoomState, TeamConfig, TeamId } from '../../shared/types';
import {
  calculateRetentionCost,
  formatCrores,
  MAX_RETENTIONS_CAPPED,
  MAX_RETENTIONS_TOTAL,
  MAX_RETENTIONS_UNCAPPED,
  roundCrores,
} from '../../shared/rules';
import { fetchTeamRetentions } from '../api/client';
import { getParticipatingTeams, roleLabel } from '../utils/auction';
import { PlayerPortrait } from './PlayerPortrait';
import type { ThemeMode } from '../utils/theme';
import { TeamLogo } from './TeamLogo';
import { ThemeToggle } from './ThemeToggle';

interface RetentionScreenProps {
  room: RoomState;
  players: Player[];
  teamConfigMap: Record<TeamId, TeamConfig>;
  myTeamId: TeamId | null;
  isHost: boolean;
  muted: boolean;
  theme: ThemeMode;
  onToggleMute: () => void;
  onToggleTheme: () => void;
  onSubmitRetentions: (playerIds: string[]) => void;
  onLockAll: () => void;
  onLeaveRoom: () => void;
}

export function RetentionScreen({
  room,
  players,
  teamConfigMap,
  myTeamId,
  isHost,
  muted,
  theme,
  onToggleMute,
  onToggleTheme,
  onSubmitRetentions,
  onLockAll,
  onLeaveRoom,
}: RetentionScreenProps) {
  const myTeam = myTeamId ? room.teams[myTeamId] : undefined;
  const myTeamCfg = myTeamId ? teamConfigMap[myTeamId] : undefined;
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    myTeam?.squad.filter((p) => p.isRetained).map((p) => p.id) || [],
  );

  const [remotePlayers, setRemotePlayers] = useState<Player[] | null>(null);

  const propEligiblePlayers = useMemo(() => {
    if (!myTeamId) return [];
    return players
      .filter((p) => p.previousTeamId === myTeamId)
      .sort((a, b) => Number(b.isCapped) - Number(a.isCapped) || b.rating - a.rating);
  }, [players, myTeamId]);

  useEffect(() => {
    if (!myTeamId) return;
    let active = true;
    void fetchTeamRetentions(myTeamId).then((data) => {
      if (active && data && Array.isArray(data.players)) {
        setRemotePlayers(data.players);
      }
    });
    return () => {
      active = false;
    };
  }, [myTeamId]);

  const eligiblePlayers =
    remotePlayers && remotePlayers.length > 0 ? remotePlayers : propEligiblePlayers;

  const selectedPlayers = useMemo(
    () =>
      selectedIds
        .map((id) => eligiblePlayers.find((p) => p.id === id))
        .filter((p): p is Player => Boolean(p)),
    [selectedIds, eligiblePlayers],
  );

  const costResult = useMemo(() => calculateRetentionCost(selectedPlayers), [selectedPlayers]);
  const participatingTeams = getParticipatingTeams(room);
  const alreadySubmitted = Boolean(myTeam?.retentionsSubmitted);

  const startingPurse = myTeam?.startingPurseCr ?? room.config.purseCr;
  const remainingPurse = roundCrores(Math.max(0, startingPurse - costResult.totalCostCr));

  const cappedCount = selectedPlayers.filter((p) => p.isCapped).length;
  const uncappedCount = selectedPlayers.filter((p) => !p.isCapped).length;

  const canSelectMore = (player: Player): boolean => {
    if (selectedIds.includes(player.id)) return true;
    if (selectedIds.length >= MAX_RETENTIONS_TOTAL) return false;
    if (player.isCapped && cappedCount >= MAX_RETENTIONS_CAPPED) return false;
    if (!player.isCapped && uncappedCount >= MAX_RETENTIONS_UNCAPPED) return false;
    return true;
  };

  const togglePlayer = (player: Player) => {
    if (alreadySubmitted) return;
    if (selectedIds.includes(player.id)) {
      setSelectedIds((prev) => prev.filter((id) => id !== player.id));
    } else if (canSelectMore(player)) {
      setSelectedIds((prev) => [...prev, player.id]);
    }
  };

  return (
    <div className="stadium-bg">
      <header className="topbar">
        <div className="brand-wordmark">
          <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#E8B931" />
            <path d="M9 11l6 6-3 3-6-6 3-3zm12 10l-5-5 2-2 5 5-2 2zm-3-9l4-4 3 3-4 4-3-3z" fill="#080D1A" />
          </svg>
          <span>IPL Mega Auction</span>
        </div>

        <div className="topbar-center">
          {room.config.mode === 'friends' ? (
            <span className="topbar-meta">
              Room <strong className="tabular">{room.roomCode}</strong>
            </span>
          ) : (
            <span className="topbar-meta">Solo auction</span>
          )}
          <span className="topbar-meta">Pre-auction retentions</span>
        </div>

        <div className="topbar-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button type="button" className="btn-icon" onClick={onLeaveRoom}>
            <LogOut size={15} />
            <span>Leave</span>
          </button>
        </div>
      </header>

      <main className="retention-content">
        <section>
          <div className="retention-banner">
            {myTeamId && <TeamLogo team={myTeamCfg} teamId={myTeamId} size={52} />}
            <div style={{ minWidth: 0 }}>
              <h1 className="section-title" style={{ fontSize: '1.75rem' }}>
                {myTeamCfg ? `${myTeamCfg.name} retentions` : 'Select retentions'}
              </h1>
              <p className="section-hint">
                Pick up to 6 players (max 5 capped, max 2 uncapped). Unretained players enter the pool with RTM eligibility.
              </p>
            </div>
          </div>

          {eligiblePlayers.length === 0 ? (
            <p className="section-hint">No previous franchise players loaded yet. You can lock retentions with 0 players and keep all 6 RTM cards.</p>
          ) : (
            <div className="retention-list">
              {eligiblePlayers.map((player) => {
                const isSelected = selectedIds.includes(player.id);
                const disabled = alreadySubmitted || (!isSelected && !canSelectMore(player));
                const breakdownItem = costResult.breakdown.find((b) => b.playerId === player.id);

                const statLine =
                  player.role === 'BOWL'
                    ? `${player.iplStats.matches} mat · ${player.iplStats.wickets} wkts · ${player.iplStats.economy.toFixed(1)} econ`
                    : `${player.iplStats.matches} mat · ${player.iplStats.runs} runs · SR ${player.iplStats.strikeRate.toFixed(0)}`;

                return (
                  <button
                    key={player.id}
                    type="button"
                    data-testid={`retention-player-${player.id}`}
                    className={`retention-row ${isSelected ? 'selected' : ''}`}
                    disabled={disabled}
                    onClick={() => togglePlayer(player)}
                  >
                    <PlayerPortrait player={player} team={myTeamCfg} size="md" />
                    <div className="retention-info">
                      <span className="retention-name">{player.name}</span>
                      <span className="retention-meta">
                        {roleLabel(player.role)} · {player.isCapped ? 'Capped' : 'Uncapped'}
                        {player.isOverseas ? ` · ${player.nationality}` : ' · India'}
                      </span>
                      <span className="retention-stats tabular">{statLine}</span>
                    </div>
                    <span className="retention-cost tabular">
                      {isSelected && breakdownItem
                        ? formatCrores(breakdownItem.costCr)
                        : player.isCapped
                          ? 'Slab'
                          : '₹4.00 Cr'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <aside className="retention-summary">
          <h2 className="section-title">Retention summary</h2>

          <div className="kv-grid">
            <div className="kv-item">
              <span className="kv-label">Remaining purse</span>
              <span className="kv-value gold tabular">{formatCrores(remainingPurse)}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">RTM cards left</span>
              <span className="kv-value tabular">{costResult.rtmCardsLeft}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Capped picked</span>
              <span className="kv-value tabular">
                {cappedCount}/{MAX_RETENTIONS_CAPPED}
              </span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Uncapped picked</span>
              <span className="kv-value tabular">
                {uncappedCount}/{MAX_RETENTIONS_UNCAPPED}
              </span>
            </div>
          </div>

          <div className="slab-list">
            <span className="field-label">Deduction slabs (2026)</span>
            {costResult.breakdown.length === 0 ? (
              <p className="section-hint">No players retained yet. Keep ₹{startingPurse} Cr and 6 RTM cards.</p>
            ) : (
              costResult.breakdown.map((item) => (
                <div className="slab-item" key={item.playerId}>
                  <span>
                    {item.name} <span className="section-hint">({item.slabLabel})</span>
                  </span>
                  <strong className="tabular" style={{ color: 'var(--accent-gold)' }}>
                    {formatCrores(item.costCr)}
                  </strong>
                </div>
              ))
            )}
            {costResult.breakdown.length > 0 && (
              <div className="slab-item" style={{ paddingTop: 10 }}>
                <strong>Total deduction</strong>
                <strong className="tabular" style={{ color: 'var(--accent-gold)' }}>
                  {formatCrores(costResult.totalCostCr)}
                </strong>
              </div>
            )}
          </div>

          {!costResult.valid && costResult.error && (
            <p className="landing-error">{costResult.error}</p>
          )}

          <button
            type="button"
            className="btn-primary"
            style={{ width: '100%' }}
            data-testid="btn-lock-retentions"
            disabled={alreadySubmitted || !costResult.valid}
            onClick={() => onSubmitRetentions(selectedIds)}
          >
            {alreadySubmitted ? <Check size={16} /> : <Lock size={16} />}
            <span>
              {alreadySubmitted ? 'Retentions locked' : `Lock retentions (${selectedIds.length})`}
            </span>
          </button>

          {isHost && (
            <button
              type="button"
              className="btn-secondary"
              style={{ width: '100%' }}
              data-testid="btn-lock-all"
              onClick={onLockAll}
            >
              Lock all &amp; begin auction
            </button>
          )}

          <div className="status-list">
            <span className="field-label">Franchise status</span>
            {participatingTeams.map((t) => {
              const cfg = teamConfigMap[t.teamId];
              return (
                <div className="status-row" key={t.teamId}>
                  <span className="status-team">
                    <TeamLogo team={cfg} teamId={t.teamId} size={22} />
                    <span>{t.teamId}</span>
                    {t.isBot && <span className="section-hint">(Bot)</span>}
                  </span>
                  <span
                    style={{
                      color: t.retentionsSubmitted ? 'var(--accent-emerald)' : 'var(--text-muted)',
                      fontWeight: 600,
                    }}
                  >
                    {t.retentionsSubmitted ? `Locked (${t.squad.length})` : 'Choosing'}
                  </span>
                </div>
              );
            })}
          </div>
        </aside>
      </main>
    </div>
  );
}
