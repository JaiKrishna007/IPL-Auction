import { useEffect } from 'react';
import { X } from 'lucide-react';
import type { PlayerRole, RoomConfig, TeamConfig, TeamState } from '../../shared/types';
import { formatCrores, roundCrores } from '../../shared/rules';
import { roleGroupLabel } from '../utils/auction';
import { TeamLogo } from './TeamLogo';

interface SquadDrawerProps {
  team: TeamState;
  teamConfig?: TeamConfig;
  config: RoomConfig;
  onClose: () => void;
}

const ROLE_ORDER: PlayerRole[] = ['BAT', 'WK', 'AR', 'BOWL'];

export function SquadDrawer({ team, teamConfig, config, onClose }: SquadDrawerProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const totalSpent = roundCrores(team.squad.reduce((sum, p) => sum + p.boughtPriceCr, 0));

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="drawer-panel"
        data-testid="squad-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`${teamConfig?.name || team.teamId} squad`}
      >
        <div className="drawer-header">
          <div className="drawer-team-title">
            <TeamLogo team={teamConfig} teamId={team.teamId} size={44} />
            <div style={{ minWidth: 0 }}>
              <h2 className="section-title" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {teamConfig?.name || team.teamId}
              </h2>
              <p className="section-hint">
                {team.ownerName || team.teamId}
                {team.isBot ? ' (AI Bot)' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close squad drawer"
            data-testid="btn-close-drawer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="drawer-metrics">
          <div className="kv-item">
            <span className="kv-label">Purse left</span>
            <span className="kv-value gold tabular" style={{ fontSize: 'var(--text-body)' }}>
              {formatCrores(team.purseCr)}
            </span>
          </div>
          <div className="kv-item">
            <span className="kv-label">Total spent</span>
            <span className="kv-value tabular" style={{ fontSize: 'var(--text-body)' }}>
              {formatCrores(totalSpent)}
            </span>
          </div>
          <div className="kv-item">
            <span className="kv-label">Overseas</span>
            <span className="kv-value tabular" style={{ fontSize: 'var(--text-body)' }}>
              {team.overseasCount}/{config.maxOverseas}
            </span>
          </div>
          <div className="kv-item">
            <span className="kv-label">RTM left</span>
            <span className="kv-value tabular" style={{ fontSize: 'var(--text-body)' }}>
              {team.rtmCardsLeft}
            </span>
          </div>
        </div>

        {team.squad.length === 0 ? (
          <p className="section-hint">No players acquired yet. Bids and retentions appear here live.</p>
        ) : (
          ROLE_ORDER.map((role) => {
            const group = team.squad
              .filter((p) => p.role === role)
              .sort((a, b) => b.boughtPriceCr - a.boughtPriceCr);
            if (group.length === 0) return null;
            return (
              <div className="drawer-group" key={role}>
                <h3 className="drawer-group-title tabular">
                  {roleGroupLabel(role)} ({group.length})
                </h3>
                {group.map((p) => (
                  <div className="drawer-player-row" key={p.id}>
                    <div className="drawer-player-main">
                      <span className="drawer-player-name">{p.name}</span>
                      <span className="drawer-player-sub">
                        {p.isOverseas ? `${p.nationality}, Overseas` : 'India'}
                        {p.isRetained ? ' · Retained' : p.isRtm ? ' · RTM' : ''}
                      </span>
                    </div>
                    <span className="drawer-player-price tabular">{formatCrores(p.boughtPriceCr)}</span>
                  </div>
                ))}
              </div>
            );
          })
        )}
      </aside>
    </div>
  );
}
