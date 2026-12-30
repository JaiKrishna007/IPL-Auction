import { useEffect, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import type { RoomConfig, RoomMode, RoomPreset, TeamConfig, TeamId } from '../../shared/types';
import { TEAM_IDS } from '../../shared/rules';
import { fetchRoomInfo, type RulesResponse, type ServerHealthResponse } from '../api/client';
import {
  buildLandingPath,
  parseInitialRoute,
  syncBrowserPath,
  type LandingEntryMode,
} from '../utils/router';
import type { ThemeMode } from '../utils/theme';
import { TeamLogo } from './TeamLogo';
import { ThemeToggle } from './ThemeToggle';

interface LandingScreenProps {
  teams: TeamConfig[];
  rules?: RulesResponse | null;
  serverHealth?: ServerHealthResponse | null;
  savedName: string;
  initialEntryMode?: LandingEntryMode;
  inviteRoomCode: string;
  connected: boolean;
  muted: boolean;
  theme: ThemeMode;
  onToggleMute: () => void;
  onToggleTheme: () => void;
  onCreateRoom: (ownerName: string, teamId: TeamId, config: Partial<RoomConfig>) => Promise<{ ok: boolean; error?: string }>;
  onJoinRoom: (roomCode: string, ownerName: string, teamId: TeamId) => Promise<{ ok: boolean; error?: string }>;
}

export function LandingScreen({
  teams,
  rules,
  serverHealth,
  savedName,
  initialEntryMode,
  inviteRoomCode,
  connected,
  muted,
  theme,
  onToggleMute,
  onToggleTheme,
  onCreateRoom,
  onJoinRoom,
}: LandingScreenProps) {
  const [entryMode, setEntryMode] = useState<LandingEntryMode>(
    initialEntryMode || (inviteRoomCode ? 'join' : 'solo'),
  );
  const [ownerName, setOwnerName] = useState(savedName || '');
  const [roomCode, setRoomCode] = useState(inviteRoomCode || '');
  const [preset, setPreset] = useState<RoomPreset>('mega');
  const [selectedTeam, setSelectedTeam] = useState<TeamId>('CSK');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [roomCheck, setRoomCheck] = useState<{
    status: 'idle' | 'checking' | 'ready' | 'unavailable' | 'not_found';
    message: string;
  }>({ status: 'idle', message: '' });

  useEffect(() => {
    if (inviteRoomCode) {
      setEntryMode('join');
      setRoomCode(inviteRoomCode);
    }
  }, [inviteRoomCode]);

  // Keep landing URL synced with selected mode / valid 6-char room code
  useEffect(() => {
    syncBrowserPath(buildLandingPath(entryMode, roomCode), false);
  }, [entryMode, roomCode]);

  // Support browser back/forward on landing routes
  useEffect(() => {
    const onPopState = () => {
      const parsed = parseInitialRoute(window.location.pathname, window.location.search);
      setEntryMode(parsed.entryMode);
      if (parsed.roomCode) {
        setRoomCode(parsed.roomCode);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const code = roomCode.trim().toUpperCase();
    if (entryMode !== 'join' || code.length !== 6) {
      setRoomCheck({ status: 'idle', message: '' });
      return;
    }
    let active = true;
    setRoomCheck({ status: 'checking', message: 'Checking room...' });
    const timer = window.setTimeout(() => {
      fetchRoomInfo(code)
        .then(({ status, data }) => {
          if (!active) return;
          if (status === 404) {
            setRoomCheck({ status: 'not_found', message: 'Room not found.' });
            return;
          }
          if (!data) {
            setRoomCheck({ status: 'idle', message: '' });
            return;
          }
          if (data.joinable) {
            setRoomCheck({
              status: 'ready',
              message: `Room ready · ${data.humanCount} ${data.humanCount === 1 ? 'friend' : 'friends'} in lobby`,
            });
            setSelectedTeam((current) => {
              if (!data.takenTeams.includes(current)) return current;
              const freeTeam = TEAM_IDS.find((id) => !data.takenTeams.includes(id));
              return freeTeam || current;
            });
          } else if (data.mode === 'solo') {
            setRoomCheck({
              status: 'unavailable',
              message: 'That room is a solo auction.',
            });
          } else {
            setRoomCheck({
              status: 'unavailable',
              message: 'Auction already started.',
            });
          }
        })
        .catch(() => {
          if (active) setRoomCheck({ status: 'idle', message: '' });
        });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [entryMode, roomCode]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedName = ownerName.trim() || 'Owner';
    const trimmedCode = roomCode.trim().toUpperCase();

    if (entryMode === 'join' && trimmedCode.length < 4) {
      setError('Enter a valid room code to join your friends.');
      return;
    }

    setSubmitting(true);
    try {
      if (entryMode === 'join') {
        const ack = await onJoinRoom(trimmedCode, trimmedName, selectedTeam);
        if (!ack.ok && ack.error) setError(ack.error);
      } else {
        const mode: RoomMode = entryMode === 'solo' ? 'solo' : 'friends';
        const config: Partial<RoomConfig> = {
          mode,
          preset,
          purseCr: preset === 'quick' ? 100 : 120,
          bidTimerSec: preset === 'quick' ? 7 : 12,
          enableRetentions: true,
          fillWithBots: mode === 'solo',
        };
        const ack = await onCreateRoom(trimmedName, selectedTeam, config);
        if (!ack.ok && ack.error) setError(ack.error);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="stadium-bg landing-shell">
      <header className="topbar topbar-transparent">
        <div className="brand-wordmark">
          <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#E8B931" />
            <path d="M9 11l6 6-3 3-6-6 3-3zm12 10l-5-5 2-2 5 5-2 2zm-3-9l4-4 3 3-4 4-3-3z" fill="#080D1A" />
          </svg>
          <span>IPL Mega Auction</span>
        </div>
        <div className="topbar-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} showLabel />
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute sound effects' : 'Mute sound effects'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            <span>{muted ? 'Sound off' : 'Sound on'}</span>
          </button>
        </div>
      </header>

      <main className="landing-main">
        <section className="landing-hero">
          <h1 className="landing-title">IPL Mega Auction</h1>
          <p className="landing-subtitle">
            Build your championship squad with real IPL 2026 players, retention slabs, and live Right to Match bidding.
          </p>
        </section>

        <form className="landing-stage" onSubmit={handleSubmit}>
          <div className="segmented" role="radiogroup" aria-label="Auction mode">
            <label
              className={`segmented-option ${entryMode === 'solo' ? 'active' : ''}`}
              data-testid="mode-solo"
            >
              <input
                type="radio"
                name="entry-mode"
                value="solo"
                checked={entryMode === 'solo'}
                onChange={() => {
                  setEntryMode('solo');
                  setError('');
                }}
                className="sr-only"
              />
              Solo vs 9 Bots
            </label>
            <label
              className={`segmented-option ${entryMode === 'friends' ? 'active' : ''}`}
              data-testid="mode-friends"
            >
              <input
                type="radio"
                name="entry-mode"
                value="friends"
                checked={entryMode === 'friends'}
                onChange={() => {
                  setEntryMode('friends');
                  setError('');
                }}
                className="sr-only"
              />
              Create Friends Room
            </label>
            <label
              className={`segmented-option ${entryMode === 'join' ? 'active' : ''}`}
              data-testid="mode-join"
            >
              <input
                type="radio"
                name="entry-mode"
                value="join"
                checked={entryMode === 'join'}
                onChange={() => {
                  setEntryMode('join');
                  setError('');
                }}
                className="sr-only"
              />
              Join Room
            </label>
          </div>

          <div className={`landing-fields ${entryMode === 'join' ? '' : 'landing-fields-single'}`}>
            <div className="field">
              <label className="field-label" htmlFor="owner-name">
                Your name
              </label>
              <input
                id="owner-name"
                data-testid="input-name"
                type="text"
                className="input"
                maxLength={24}
                placeholder="Enter franchise owner name"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                required
              />
            </div>

            {entryMode === 'join' && (
              <div className="field">
                <label className="field-label" htmlFor="room-code">
                  Room code
                </label>
                <input
                  id="room-code"
                  data-testid="input-room-code"
                  type="text"
                  className="input input-code tabular"
                  maxLength={8}
                  placeholder="ABC123"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  required
                />
                {roomCheck.status !== 'idle' && (
                  <span
                    className="section-hint"
                    data-testid="room-check-status"
                    style={{
                      color:
                        roomCheck.status === 'ready'
                          ? 'var(--accent-emerald)'
                          : roomCheck.status === 'not_found' || roomCheck.status === 'unavailable'
                            ? 'var(--accent-crimson)'
                            : 'var(--text-muted)',
                    }}
                  >
                    {roomCheck.message}
                  </span>
                )}
              </div>
            )}
          </div>

          {entryMode !== 'join' && (
            <div className="landing-preset-row">
              <span className="field-label">Auction format</span>
              <div className="segmented" role="radiogroup" aria-label="Auction format">
                <label
                  className={`segmented-option ${preset === 'mega' ? 'active' : ''}`}
                  data-testid="preset-mega"
                >
                  <input
                    type="radio"
                    name="preset"
                    value="mega"
                    checked={preset === 'mega'}
                    onChange={() => setPreset('mega')}
                    className="sr-only"
                  />
                  Mega Auction ({serverHealth?.playersCount ?? 180} players, ₹{rules?.presets.mega.purseCr ?? 120} Cr)
                </label>
                <label
                  className={`segmented-option ${preset === 'quick' ? 'active' : ''}`}
                  data-testid="preset-quick"
                >
                  <input
                    type="radio"
                    name="preset"
                    value="quick"
                    checked={preset === 'quick'}
                    onChange={() => setPreset('quick')}
                    className="sr-only"
                  />
                  Quick Auction (₹{rules?.presets.quick.purseCr ?? 100} Cr, {rules?.presets.quick.bidTimerSec ?? 7}s timer)
                </label>
              </div>
            </div>
          )}

          {entryMode === 'join' && (
            <div className="field">
              <label className="field-label" htmlFor="join-team-select">
                Preferred franchise (you can switch inside the lobby)
              </label>
              <select
                id="join-team-select"
                className="input"
                value={selectedTeam}
                onChange={(e) => setSelectedTeam(e.target.value as TeamId)}
              >
                {TEAM_IDS.map((id) => {
                  const t = teams.find((item) => item.id === id);
                  return (
                    <option key={id} value={id}>
                      {t ? `${t.name} (${t.id})` : id}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {error && (
            <p className="landing-error" role="alert">
              {error}
            </p>
          )}

          <button
            type="submit"
            className="btn-primary landing-cta"
            disabled={submitting || !connected}
            data-testid={entryMode === 'join' ? 'btn-join-room' : 'btn-create-room'}
          >
            {!connected
              ? 'Connecting to auction server...'
              : submitting
                ? 'Entering room...'
                : entryMode === 'join'
                  ? 'Join auction room'
                  : entryMode === 'friends'
                    ? 'Create friends room'
                    : 'Enter solo auction'}
          </button>
        </form>

        <div className="franchise-strip" aria-label="IPL franchises">
          {TEAM_IDS.map((id) => {
            const team = teams.find((t) => t.id === id);
            return (
              <div
                className="franchise-crest"
                key={id}
                title={team?.name || id}
              >
                <TeamLogo team={team} teamId={id} size={42} />
                <span className="franchise-crest-code">{id}</span>
              </div>
            );
          })}
        </div>
      </main>
    </div>
  );
}
