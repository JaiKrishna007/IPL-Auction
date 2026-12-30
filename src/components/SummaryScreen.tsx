import { useMemo, useState } from 'react';
import { Download, RotateCcw } from 'lucide-react';
import type { RoomState, TeamConfig, TeamId } from '../../shared/types';
import { formatCrores, roundCrores, selectBestPlayingXI } from '../../shared/rules';
import { downloadJsonFile, getParticipatingTeams, roleLabel } from '../utils/auction';
import { PlayerPortrait } from './PlayerPortrait';
import type { ThemeMode } from '../utils/theme';
import { TeamLogo } from './TeamLogo';
import { ThemeToggle } from './ThemeToggle';

interface SummaryScreenProps {
  room: RoomState;
  teamConfigMap: Record<TeamId, TeamConfig>;
  myTeamId: TeamId | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onNewAuction: () => void;
}

export function SummaryScreen({
  room,
  teamConfigMap,
  myTeamId,
  theme,
  onToggleTheme,
  onNewAuction,
}: SummaryScreenProps) {
  const participatingTeams = useMemo(() => getParticipatingTeams(room), [room]);

  const rows = useMemo(() => {
    return participatingTeams
      .map((team) => {
        const spent = roundCrores(team.squad.reduce((sum, p) => sum + p.boughtPriceCr, 0));
        const topBuy = [...team.squad].sort((a, b) => b.boughtPriceCr - a.boughtPriceCr)[0] || null;
        const xi = selectBestPlayingXI(team.squad, 4);
        return { team, spent, topBuy, xi };
      })
      .sort((a, b) => b.xi.overallRating - a.xi.overallRating || b.team.squad.length - a.team.squad.length);
  }, [participatingTeams]);

  const [selectedTeamId, setSelectedTeamId] = useState<TeamId>(
    myTeamId && participatingTeams.some((t) => t.teamId === myTeamId)
      ? myTeamId
      : rows[0]?.team.teamId || 'CSK',
  );

  const selectedRow = rows.find((r) => r.team.teamId === selectedTeamId) || rows[0];
  const selectedCfg = selectedRow ? teamConfigMap[selectedRow.team.teamId] : undefined;

  const handleExport = () => {
    const payload = {
      roomCode: room.roomCode,
      preset: room.config.preset,
      mode: room.config.mode,
      exportedAt: new Date().toISOString(),
      teams: rows.map((r) => ({
        teamId: r.team.teamId,
        name: teamConfigMap[r.team.teamId]?.name || r.team.teamId,
        ownerName: r.team.ownerName,
        isBot: r.team.isBot,
        purseLeftCr: r.team.purseCr,
        spentCr: r.spent,
        overseasCount: r.team.overseasCount,
        rtmCardsLeft: r.team.rtmCardsLeft,
        bestXIRating: r.xi.overallRating,
        squad: r.team.squad,
        bestXI: r.xi.xi.map((p) => p.name),
      })),
    };
    downloadJsonFile(
      room.config.mode === 'solo' ? 'ipl-auction-solo.json' : `ipl-auction-${room.roomCode}.json`,
      payload,
    );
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
          <span className="topbar-meta">Final squads &amp; playing XI</span>
        </div>

        <div className="topbar-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button
            type="button"
            className="btn-secondary"
            onClick={handleExport}
            data-testid="btn-export-json"
          >
            <Download size={15} />
            <span>Export JSON</span>
          </button>
          <button
            type="button"
            className="btn-primary"
            style={{ height: 40, padding: '0 16px', fontSize: 'var(--text-sm)' }}
            onClick={onNewAuction}
            data-testid="btn-new-auction"
          >
            <RotateCcw size={15} />
            <span>New auction</span>
          </button>
        </div>
      </header>

      <main className="summary-content">
        <section className="summary-header">
          <div>
            <h1 className="summary-title">Auction complete</h1>
            <p className="section-hint">
              Select any franchise below to inspect its best playing XI (max 4 overseas players).
            </p>
          </div>
        </section>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Franchise</th>
                <th>Spent</th>
                <th>Purse left</th>
                <th>Squad</th>
                <th>Overseas</th>
                <th>Top buy</th>
                <th>XI rating</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ team, spent, topBuy, xi }) => {
                const cfg = teamConfigMap[team.teamId];
                const isSelected = selectedRow?.team.teamId === team.teamId;
                return (
                  <tr
                    key={team.teamId}
                    className={isSelected ? 'selected' : ''}
                    onClick={() => setSelectedTeamId(team.teamId)}
                    data-testid={`summary-row-${team.teamId}`}
                  >
                    <td>
                      <div className="table-team-cell">
                        <TeamLogo team={cfg} teamId={team.teamId} size={30} />
                        <div>
                          <div>{cfg?.name || team.teamId}</div>
                          <div className="section-hint">
                            {team.ownerName || team.teamId}
                            {team.isBot ? ' (Bot)' : ''}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="tabular">{formatCrores(spent)}</td>
                    <td className="tabular">{formatCrores(team.purseCr)}</td>
                    <td className="tabular">
                      {team.squad.length}/{room.config.maxSquadSize}
                    </td>
                    <td className="tabular">
                      {team.overseasCount}/{room.config.maxOverseas}
                    </td>
                    <td>
                      {topBuy ? (
                        <span className="tabular">
                          {topBuy.name} ({formatCrores(topBuy.boughtPriceCr)})
                        </span>
                      ) : (
                        <span className="section-hint">None</span>
                      )}
                    </td>
                    <td className="tabular" style={{ fontWeight: 800, color: 'var(--accent-gold)' }}>
                      {xi.overallRating}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {selectedRow && (
          <section className="xi-panel" data-testid="best-xi-panel">
            <div className="xi-top">
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <TeamLogo team={selectedCfg} teamId={selectedRow.team.teamId} size={48} />
                <div>
                  <h2 className="section-title" style={{ fontSize: '1.5rem' }}>
                    {selectedCfg?.name || selectedRow.team.teamId} Best Playing XI
                  </h2>
                  <p className="section-hint tabular">
                    Overseas in XI: {selectedRow.xi.overseasCount}/4 · BAT {selectedRow.xi.roleCounts.BAT} · WK {selectedRow.xi.roleCounts.WK} · AR {selectedRow.xi.roleCounts.AR} · BOWL {selectedRow.xi.roleCounts.BOWL}
                  </p>
                </div>
              </div>

              <div className="xi-scores tabular">
                <div className="xi-score-item">
                  <span className="xi-score-label">Overall</span>
                  <span className="xi-score-val gold">{selectedRow.xi.overallRating}</span>
                </div>
                <div className="xi-score-item">
                  <span className="xi-score-label">Batting</span>
                  <span className="xi-score-val">{selectedRow.xi.battingScore}</span>
                </div>
                <div className="xi-score-item">
                  <span className="xi-score-label">Bowling</span>
                  <span className="xi-score-val">{selectedRow.xi.bowlingScore}</span>
                </div>
                <div className="xi-score-item">
                  <span className="xi-score-label">Balance</span>
                  <span className="xi-score-val">{selectedRow.xi.balanceScore}</span>
                </div>
              </div>
            </div>

            {selectedRow.xi.warnings.length > 0 && (
              <div className="xi-warning-list">
                {selectedRow.xi.warnings.map((w) => (
                  <span key={w}>{w}</span>
                ))}
              </div>
            )}

            {selectedRow.xi.xi.length === 0 ? (
              <p className="section-hint">No players in this franchise squad.</p>
            ) : (
              <div className="xi-grid">
                {selectedRow.xi.xi.map((p) => (
                  <div className="xi-player-card" key={p.id}>
                    <PlayerPortrait player={p} team={selectedCfg} size="sm" />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="drawer-player-name">{p.name}</div>
                      <div className="section-hint tabular">
                        {roleLabel(p.role)}
                        {p.isOverseas ? ' · OS' : ''} · {formatCrores(p.boughtPriceCr)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
