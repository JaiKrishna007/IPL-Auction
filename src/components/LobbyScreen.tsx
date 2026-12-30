import { Check, Copy, Link2, LogOut, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RoomConfig, RoomPreset, RoomState, TeamConfig, TeamId } from '../../shared/types';
import { TEAM_IDS } from '../../shared/rules';
import { fetchTeamDetails, type TeamDetailsResponse } from '../api/client';
import { getParticipatingTeams, isTeamParticipating } from '../utils/auction';
import type { ThemeMode } from '../utils/theme';
import { TeamLogo } from './TeamLogo';
import { ThemeToggle } from './ThemeToggle';

interface LobbyScreenProps {
  room: RoomState;
  teamConfigMap: Record<TeamId, TeamConfig>;
  myTeamId: TeamId | null;
  isHost: boolean;
  muted: boolean;
  theme: ThemeMode;
  onToggleMute: () => void;
  onToggleTheme: () => void;
  onSwitchTeam: (teamId: TeamId) => void;
  onUpdateConfig: (config: Partial<RoomConfig>) => void;
  onStartRoom: () => void;
  onLeaveRoom: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const TIMER_OPTIONS = [7, 10, 12, 15];

export function LobbyScreen({
  room,
  teamConfigMap,
  myTeamId,
  isHost,
  muted,
  theme,
  onToggleMute,
  onToggleTheme,
  onSwitchTeam,
  onUpdateConfig,
  onStartRoom,
  onLeaveRoom,
  onToast,
}: LobbyScreenProps) {
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [selectedTeamDetails, setSelectedTeamDetails] = useState<TeamDetailsResponse | null>(null);

  useEffect(() => {
    if (!myTeamId) {
      setSelectedTeamDetails(null);
      return;
    }
    let active = true;
    void fetchTeamDetails(myTeamId).then((data) => {
      if (active) setSelectedTeamDetails(data);
    });
    return () => {
      active = false;
    };
  }, [myTeamId]);

  const participatingTeams = getParticipatingTeams(room);
  const humanCount = participatingTeams.filter((t) => !t.isBot).length;
  const isFriends = room.config.mode === 'friends';
  const minRequiredHumans = isFriends && !room.config.fillWithBots ? 2 : 1;
  const canStart = isHost && humanCount >= minRequiredHumans;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.roomCode);
      setCopiedCode(true);
      onToast(`Copied room code ${room.roomCode}.`, 'success');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      onToast(`Room code: ${room.roomCode}`, 'info');
    }
  };

  const copyInviteLink = async () => {
    try {
      const url = `${window.location.origin}/room/${room.roomCode}`;
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      onToast('Invite link copied to clipboard.', 'success');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      onToast('Could not copy invite link.', 'error');
    }
  };

  const handlePresetChange = (preset: RoomPreset) => {
    if (!isHost) return;
    onUpdateConfig({
      preset,
      purseCr: preset === 'quick' ? 100 : 120,
      bidTimerSec: preset === 'quick' ? 7 : 12,
    });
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
          {isFriends ? (
            <span className="topbar-meta">
              Room <strong className="tabular">{room.roomCode}</strong>
            </span>
          ) : (
            <span className="topbar-meta">Solo auction</span>
          )}
          <span className="topbar-meta">
            {isFriends ? 'Friends room' : 'Solo vs 9 bots'}
          </span>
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
          <button
            type="button"
            className="btn-icon"
            onClick={onLeaveRoom}
            data-testid="btn-leave-room"
          >
            <LogOut size={15} />
            <span>Leave</span>
          </button>
        </div>
      </header>

      <main className="lobby-content">
        <section>
          <div className="lobby-heading-row">
            <h1 className="section-title" style={{ fontSize: '1.75rem' }}>
              Select your franchise
            </h1>
            <span className="section-hint tabular">
              {humanCount} human {humanCount === 1 ? 'owner' : 'owners'} joined
              {selectedTeamDetails && selectedTeamDetails.id === myTeamId
                ? ` · ${selectedTeamDetails.eligibleRetentionCount} eligible 2026 players for retentions`
                : ''}
            </span>
          </div>

          <div className="team-grid">
            {TEAM_IDS.map((teamId) => {
              const cfg = teamConfigMap[teamId];
              const state = room.teams[teamId];
              const isMine = myTeamId === teamId;
              const isTakenByOther =
                !isMine && isTeamParticipating(state) && !state.isBot;

              let statusText = 'Available';
              let statusColor = 'var(--text-muted)';
              if (isMine) {
                statusText = `You (${state?.ownerName || 'Owner'})`;
                statusColor = 'var(--accent-gold)';
              } else if (isTakenByOther) {
                statusText = state.ownerName || 'Taken';
                statusColor = 'var(--accent-emerald)';
              } else if (state?.isBot) {
                statusText = 'AI bot';
              }

              return (
                <button
                  key={teamId}
                  type="button"
                  data-testid={`team-card-${teamId}`}
                  className={`team-pick-card ${isMine ? 'mine' : ''} ${isTakenByOther ? 'taken' : ''}`}
                  style={{ '--card-accent': cfg?.primaryColor || '#E8B931' } as React.CSSProperties}
                  disabled={isTakenByOther}
                  onClick={() => {
                    if (!isMine && !isTakenByOther) onSwitchTeam(teamId);
                  }}
                >
                  <TeamLogo team={cfg} teamId={teamId} size={46} />
                  <div className="team-pick-body">
                    <span className="team-pick-name">{cfg?.name || teamId}</span>
                    <span className="team-pick-venue">
                      {cfg?.stadium || cfg?.city || teamId}
                    </span>
                  </div>
                  <span className="team-pick-status" style={{ color: statusColor }}>
                    {statusText}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <aside className="lobby-sidebar">
          {isFriends && (
            <div className="room-code-block">
              <span className="field-label">Room code</span>
              <div className="room-code-display">
                <span className="room-code-value tabular" data-testid="lobby-room-code">
                  {room.roomCode}
                </span>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={copyCode}
                  data-testid="btn-copy-code"
                >
                  {copiedCode ? <Check size={15} /> : <Copy size={15} />}
                  <span>{copiedCode ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: '100%' }}
                onClick={copyInviteLink}
                data-testid="btn-copy-invite"
              >
                {copiedLink ? <Check size={15} /> : <Link2 size={15} />}
                <span>{copiedLink ? 'Invite link copied' : 'Copy invite link'}</span>
              </button>
            </div>
          )}

          <div className="settings-group">
            <h2 className="section-title">Auction settings</h2>

            <div className="field">
              <span className="field-label">Preset</span>
              <div className="segmented" role="radiogroup" aria-label="Auction preset">
                <label
                  className={`segmented-option ${room.config.preset === 'mega' ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="lobby-preset"
                    value="mega"
                    checked={room.config.preset === 'mega'}
                    disabled={!isHost}
                    onChange={() => handlePresetChange('mega')}
                    className="sr-only"
                  />
                  Mega (₹120 Cr)
                </label>
                <label
                  className={`segmented-option ${room.config.preset === 'quick' ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="lobby-preset"
                    value="quick"
                    checked={room.config.preset === 'quick'}
                    disabled={!isHost}
                    onChange={() => handlePresetChange('quick')}
                    className="sr-only"
                  />
                  Quick (₹100 Cr)
                </label>
              </div>
            </div>

            <div className="field">
              <span className="field-label">Bid timer</span>
              <div className="segmented" role="radiogroup" aria-label="Bid timer seconds">
                {TIMER_OPTIONS.map((sec) => (
                  <label
                    key={sec}
                    className={`segmented-option tabular ${room.config.bidTimerSec === sec ? 'active' : ''}`}
                  >
                    <input
                      type="radio"
                      name="bid-timer"
                      value={sec}
                      checked={room.config.bidTimerSec === sec}
                      disabled={!isHost}
                      onChange={() => {
                        if (isHost) onUpdateConfig({ bidTimerSec: sec });
                      }}
                      className="sr-only"
                    />
                    {sec}s
                  </label>
                ))}
              </div>
            </div>

            <hr className="settings-divider" />

            <div className="switch-row" style={{ opacity: isHost ? 1 : 0.7 }}>
              <div className="switch-copy">
                <span className="switch-title" id="label-retentions">Pre-auction retentions</span>
                <span className="switch-desc">Retain up to 6 players using 2026 slabs and RTM cards</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={room.config.enableRetentions}
                aria-labelledby="label-retentions"
                data-testid="toggle-retentions"
                disabled={!isHost}
                onClick={() => {
                  if (isHost) onUpdateConfig({ enableRetentions: !room.config.enableRetentions });
                }}
                className={`switch-track ${room.config.enableRetentions ? 'checked' : ''}`}
              >
                <span className="switch-thumb" />
              </button>
            </div>

            {isFriends && (
              <>
                <div className="switch-row" style={{ opacity: isHost ? 1 : 0.7 }}>
                  <div className="switch-copy">
                    <span className="switch-title" id="label-fill-bots">Fill remaining teams with AI bots</span>
                    <span className="switch-desc">
                      {room.config.fillWithBots
                        ? 'AI bots will fill unselected franchises on start.'
                        : "Only friends' teams will compete (0 bots)."}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={room.config.fillWithBots}
                    aria-labelledby="label-fill-bots"
                    data-testid="toggle-fill-bots"
                    disabled={!isHost}
                    onClick={() => {
                      if (isHost) onUpdateConfig({ fillWithBots: !room.config.fillWithBots });
                    }}
                    className={`switch-track ${room.config.fillWithBots ? 'checked' : ''}`}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                <p className={`bot-summary-note ${room.config.fillWithBots ? 'active' : ''}`}>
                  {room.config.fillWithBots
                    ? `${Math.max(0, 10 - humanCount)} AI bots will join the remaining franchises.`
                    : "Only friends' teams will compete (0 bots)."}
                </p>
              </>
            )}
          </div>

          {isHost ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%' }}
                disabled={!canStart}
                onClick={onStartRoom}
                data-testid="btn-start-auction"
              >
                <Play size={16} />
                <span>
                  {room.config.enableRetentions ? 'Begin retention phase' : 'Start auction'}
                </span>
              </button>
              {!canStart && (
                <p className="section-hint">
                  At least 2 friends must join before starting with AI bots off.
                </p>
              )}
            </div>
          ) : (
            <p className="section-hint">Waiting for the room host to start the auction.</p>
          )}
        </aside>
      </main>
    </div>
  );
}
