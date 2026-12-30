import { useEffect, useMemo, useRef, useState } from 'react';
import { FastForward, ListOrdered, Pause, Play, SkipForward, Square, Volume2, VolumeX } from 'lucide-react';
import type { AuctionSet, Player, ReactionEvent, RoomState, TeamConfig, TeamId } from '../../shared/types';
import { canTeamBid, formatCrores, SET_LABELS } from '../../shared/rules';
import { fetchPlayerById } from '../api/client';
import { getParticipatingTeams, roleLabel } from '../utils/auction';
import { sound } from '../utils/sound';
import { PlayerPortrait } from './PlayerPortrait';
import { RtmPanel } from './RtmPanel';
import { SquadDrawer } from './SquadDrawer';
import { TeamLogo } from './TeamLogo';
import { UpcomingDrawer, type UpcomingSetFilter, type UpcomingTab } from './UpcomingDrawer';

interface AuctionArenaProps {
  room: RoomState;
  players: Player[];
  teamConfigMap: Record<TeamId, TeamConfig>;
  myTeamId: TeamId | null;
  isHost: boolean;
  muted: boolean;
  reactions: ReactionEvent[];
  onToggleMute: () => void;
  onPlaceBid: (expectedPlayerId?: string, expectedAmountCr?: number) => void;
  onPass: () => void;
  onRtmDecision: (useRtm: boolean) => void;
  onRtmCounter: (counterBidCr: number) => void;
  onRtmMatch: (match: boolean) => void;
  onPause: () => void;
  onResume: () => void;
  onSkip: () => void;
  onAccelerate: () => void;
  onEndAuction: () => void;
  onSendReaction: (emoji: string) => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const REACTION_EMOJIS = ['🔥', '💰', '🔨', '😱'];
const RING_RADIUS = 30;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function AuctionArena({
  room,
  players,
  teamConfigMap,
  myTeamId,
  isHost,
  muted,
  reactions,
  onToggleMute,
  onPlaceBid,
  onPass,
  onRtmDecision,
  onRtmCounter,
  onRtmMatch,
  onPause,
  onResume,
  onSkip,
  onAccelerate,
  onEndAuction,
  onSendReaction,
  onToast,
}: AuctionArenaProps) {
  const auction = room.auction;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [drawerTeamId, setDrawerTeamId] = useState<TeamId | null>(null);
  const [upcomingOpen, setUpcomingOpen] = useState(false);
  const [upcomingInitialTab, setUpcomingInitialTab] = useState<UpcomingTab>('next');
  const [upcomingInitialSet, setUpcomingInitialSet] = useState<UpcomingSetFilter | undefined>(undefined);
  const lastTickSecRef = useRef<number | null>(null);
  const prevPlayerIdRef = useRef<string | null>(null);

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const upcomingPlayers = useMemo(() => {
    const ids = auction?.upcomingPlayerIds || [];
    const list: Player[] = [];
    for (const id of ids) {
      const p = playerMap.get(id);
      if (p) list.push(p);
    }
    return list;
  }, [auction?.upcomingPlayerIds, playerMap]);

  const nextSet: AuctionSet | null = useMemo(() => {
    if (!auction?.currentSet) return upcomingPlayers[0]?.set ?? null;
    return upcomingPlayers.find((p) => p.set !== auction.currentSet)?.set ?? null;
  }, [upcomingPlayers, auction?.currentSet]);

  const openUpcoming = (tab: UpcomingTab, setFilter?: UpcomingSetFilter) => {
    setUpcomingInitialTab(tab);
    setUpcomingInitialSet(setFilter);
    setUpcomingOpen(true);
  };

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 120);
    return () => window.clearInterval(id);
  }, []);

  const participatingTeams = useMemo(() => getParticipatingTeams(room), [room]);
  const myTeam = myTeamId ? room.teams[myTeamId] : undefined;
  const rawPlayer = auction?.currentPlayer || null;
  const [detailedPlayer, setDetailedPlayer] = useState<Player | null>(null);

  useEffect(() => {
    const id = rawPlayer?.id;
    if (!id) {
      setDetailedPlayer(null);
      return;
    }
    let active = true;
    void fetchPlayerById(id).then((data) => {
      if (active && data && data.id === id) {
        setDetailedPlayer(data);
      }
    });
    return () => {
      active = false;
    };
  }, [rawPlayer?.id]);

  const player = detailedPlayer && rawPlayer && detailedPlayer.id === rawPlayer.id ? detailedPlayer : rawPlayer;

  const remainingMs = useMemo(() => {
    if (!auction) return 0;
    if (auction.paused && typeof auction.remainingPauseMs === 'number') {
      return Math.max(0, auction.remainingPauseMs);
    }
    return Math.max(0, auction.timerEndsAt - nowMs);
  }, [auction, nowMs]);

  const secondsLeft = Math.ceil(remainingMs / 1000);
  const totalDurationMs = Math.max(1000, (auction?.timerDurationSec || room.config.bidTimerSec) * 1000);
  const progressRatio = Math.min(1, Math.max(0, remainingMs / totalDurationMs));
  const ringOffset = RING_CIRCUMFERENCE * (1 - progressRatio);
  const isUrgent = Boolean(auction && auction.subPhase === 'bidding' && !auction.paused && remainingMs <= 3000 && remainingMs > 0);

  // Subtle entrance cue when a new player enters the podium (skip initial mount)
  useEffect(() => {
    const id = player?.id ?? null;
    if (prevPlayerIdRef.current !== null && id && id !== prevPlayerIdRef.current) {
      sound.playNewPlayer();
    }
    prevPlayerIdRef.current = id;
  }, [player?.id]);

  // Subtle audio countdown tick in last 3 seconds
  useEffect(() => {
    if (!auction || auction.subPhase !== 'bidding' || auction.paused) {
      lastTickSecRef.current = null;
      return;
    }
    if (secondsLeft <= 3 && secondsLeft >= 1 && lastTickSecRef.current !== secondsLeft) {
      lastTickSecRef.current = secondsLeft;
      sound.playTick(secondsLeft <= 2);
    } else if (secondsLeft > 3) {
      lastTickSecRef.current = null;
    }
  }, [auction?.subPhase, auction?.paused, secondsLeft]);

  const isBidding = auction?.subPhase === 'bidding';
  const hasPassed = Boolean(myTeamId && auction?.passedTeamIds.includes(myTeamId));

  const bidEligibility = useMemo(() => {
    if (!auction || !player || !myTeam) {
      return { allowed: false, reason: 'Spectating auction.' };
    }
    if (!isBidding) {
      return { allowed: false, reason: 'Bidding is paused for this phase.' };
    }
    if (auction.paused) {
      return { allowed: false, reason: 'Auction is paused by host.' };
    }
    if (hasPassed) {
      return { allowed: false, reason: 'You passed on this player.' };
    }
    return canTeamBid(
      myTeam,
      player,
      auction.nextBidCr,
      room.config,
      auction.highestBidderTeamId,
    );
  }, [auction, player, myTeam, isBidding, hasPassed, room.config]);

  // Keyboard shortcuts: Space / B to bid, P to pass
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.code === 'Space' || e.key.toLowerCase() === 'b') {
        if (bidEligibility.allowed && player && auction) {
          e.preventDefault();
          onPlaceBid(player.id, auction.nextBidCr);
        }
      } else if (e.key.toLowerCase() === 'p') {
        if (isBidding && !hasPassed && myTeam && auction && auction.highestBidderTeamId !== myTeamId) {
          e.preventDefault();
          onPass();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bidEligibility.allowed, player, auction, isBidding, hasPassed, myTeam, myTeamId, onPlaceBid, onPass]);

  const leaderTeamId = auction?.highestBidderTeamId || null;
  const leaderCfg = leaderTeamId ? teamConfigMap[leaderTeamId] : undefined;
  const leaderTeam = leaderTeamId ? room.teams[leaderTeamId] : undefined;
  const prevTeamCfg = player?.previousTeamId ? teamConfigMap[player.previousTeamId] : undefined;

  const podiumGlowStyle = {
    '--team-primary': leaderCfg?.primaryColor || prevTeamCfg?.primaryColor || '#E8B931',
    '--team-secondary': leaderCfg?.secondaryColor || prevTeamCfg?.secondaryColor || '#10182B',
    '--team-accent': leaderCfg?.accentColor || prevTeamCfg?.accentColor || '#F2CA4D',
  } as React.CSSProperties;

  let hammerCallText = '';
  if (auction?.subPhase === 'bidding' && !auction.paused) {
    if (remainingMs <= 1500 && remainingMs > 0) {
      hammerCallText = auction.hasBid ? 'Going twice!' : 'Last call...';
    } else if (remainingMs <= 3000 && remainingMs > 1500) {
      hammerCallText = auction.hasBid ? 'Going once!' : 'Any opening bid?';
    }
  }

  const copyRoomCode = async () => {
    try {
      await navigator.clipboard.writeText(room.roomCode);
      onToast(`Room code ${room.roomCode} copied.`, 'success');
    } catch {
      onToast(`Room code: ${room.roomCode}`, 'info');
    }
  };

  const drawerTeam = drawerTeamId ? room.teams[drawerTeamId] : undefined;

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
          {room.config.mode === 'friends' && (
            <button
              type="button"
              className="btn-icon tabular"
              onClick={copyRoomCode}
              title="Click to copy room code"
            >
              {room.roomCode}
            </button>
          )}
          {auction?.currentSet && (
            <span className="topbar-meta tabular">
              <strong>{SET_LABELS[auction.currentSet]}</strong> · {auction.playerIndexInSet}/{auction.totalPlayersInSet}
            </span>
          )}
          <span className="topbar-meta tabular">
            Sold <strong>{auction?.soldCount ?? 0}</strong> · Left <strong>{auction?.queueRemaining ?? 0}</strong>
          </span>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn-icon tabular"
            onClick={() => openUpcoming('next')}
            data-testid="btn-open-upcoming"
            title="View upcoming players and next sets"
          >
            <ListOrdered size={15} />
            <span>Upcoming ({auction?.queueRemaining ?? 0})</span>
          </button>
          <button
            type="button"
            className="btn-icon"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute sound' : 'Mute sound'}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          {isHost && (
            <>
              <button
                type="button"
                className="btn-icon"
                onClick={auction?.paused ? onResume : onPause}
                data-testid="btn-pause-resume"
                title={auction?.paused ? 'Resume auction' : 'Pause auction'}
              >
                {auction?.paused ? <Play size={15} /> : <Pause size={15} />}
                <span>{auction?.paused ? 'Resume' : 'Pause'}</span>
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={onSkip}
                data-testid="btn-skip"
                title="Skip current player"
              >
                <SkipForward size={15} />
              </button>
              <button
                type="button"
                className="btn-icon"
                onClick={onAccelerate}
                data-testid="btn-accelerate"
                title="Run accelerated unsold round"
              >
                <FastForward size={15} />
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ height: 36, padding: '0 12px' }}
                onClick={onEndAuction}
                data-testid="btn-end-auction"
              >
                <Square size={13} />
                <span>End</span>
              </button>
            </>
          )}
        </div>
      </header>

      <main className="arena-layout">
        <div className="arena-main">
          {auction && player ? (
            <section
              className={`podium ${leaderTeamId ? 'podium-active-bid' : ''}`}
              style={podiumGlowStyle}
            >
              {(auction.subPhase === 'sold_ceremony' || auction.subPhase === 'unsold_ceremony') && (
                <div className="ceremony-overlay" data-testid="hammer-ceremony">
                  <div
                    className={`ceremony-stamp ${auction.subPhase === 'sold_ceremony' ? 'sold' : 'unsold'}`}
                  >
                    {auction.subPhase === 'sold_ceremony' ? 'SOLD' : 'UNSOLD'}
                  </div>
                  {auction.subPhase === 'sold_ceremony' && leaderTeamId && (
                    <>
                      <TeamLogo team={leaderCfg} teamId={leaderTeamId} size={58} />
                      <div className="ceremony-detail tabular">
                        {player.name} to {leaderCfg?.name || leaderTeamId} for {formatCrores(auction.currentBidCr)}
                      </div>
                    </>
                  )}
                  {auction.subPhase === 'unsold_ceremony' && (
                    <div className="ceremony-detail">
                      {auction.hammerText || `${player.name} goes unsold`}
                    </div>
                  )}
                </div>
              )}

              <div className="podium-grid">
                <div className="podium-portrait-wrap">
                  <PlayerPortrait
                    player={player}
                    team={leaderCfg || prevTeamCfg}
                    size="lg"
                    testId="player-photo"
                  />
                </div>

                <div className="podium-details">
                  <div className="podium-head">
                    <div style={{ minWidth: 0 }}>
                      <h1 className="podium-player-name">{player.name}</h1>
                      <p className="podium-subline">
                        {roleLabel(player.role)} · {player.isCapped ? 'Capped' : 'Uncapped'} ·{' '}
                        {player.isOverseas ? `${player.nationality} (Overseas)` : 'India'}
                        {player.previousTeamId ? ` · Ex-${player.previousTeamId}` : ''}
                      </p>
                      <p className="podium-styles">
                        {player.battingStyle}
                        {player.bowlingStyle && player.bowlingStyle !== 'None'
                          ? ` · ${player.bowlingStyle}`
                          : ''}
                      </p>
                    </div>

                    <div className="timer-ring-box" aria-label={`${secondsLeft} seconds remaining`}>
                      <svg className="timer-ring-svg" viewBox="0 0 72 72">
                        <circle className="timer-ring-track" cx="36" cy="36" r={RING_RADIUS} />
                        <circle
                          className={`timer-ring-progress ${isUrgent ? 'urgent' : ''}`}
                          cx="36"
                          cy="36"
                          r={RING_RADIUS}
                          strokeDasharray={RING_CIRCUMFERENCE}
                          strokeDashoffset={ringOffset}
                        />
                      </svg>
                      <span className={`timer-ring-value tabular ${isUrgent ? 'urgent' : ''}`}>
                        {auction.paused ? '||' : secondsLeft}
                      </span>
                    </div>
                  </div>

                  <div className="stats-strip tabular">
                    <div className="stat-cell">
                      <span className="stat-label">Matches</span>
                      <span className="stat-value">{player.iplStats.matches}</span>
                    </div>
                    {player.role === 'BOWL' ? (
                      <>
                        <div className="stat-cell">
                          <span className="stat-label">Wickets</span>
                          <span className="stat-value">{player.iplStats.wickets}</span>
                        </div>
                        <div className="stat-cell">
                          <span className="stat-label">Economy</span>
                          <span className="stat-value">
                            {player.iplStats.economy > 0 ? player.iplStats.economy.toFixed(2) : '-'}
                          </span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="stat-cell">
                          <span className="stat-label">Runs</span>
                          <span className="stat-value">{player.iplStats.runs}</span>
                        </div>
                        <div className="stat-cell">
                          <span className="stat-label">Avg / SR</span>
                          <span className="stat-value">
                            {player.iplStats.avg.toFixed(0)} / {player.iplStats.strikeRate.toFixed(0)}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="stat-cell">
                      <span className="stat-label">Base price</span>
                      <span className="stat-value">{formatCrores(player.basePriceCr)}</span>
                    </div>
                  </div>

                  <div className="bid-readout">
                    <div className="bid-amount-group">
                      <span className="bid-label">
                        {auction.hasBid ? 'Current highest bid' : 'Opening base price'}
                      </span>
                      <span className="bid-amount tabular" data-testid="current-bid">
                        {formatCrores(auction.currentBidCr)}
                      </span>
                      {hammerCallText && (
                        <span className="hammer-call" data-testid="hammer-call">
                          {hammerCallText}
                        </span>
                      )}
                    </div>

                    {leaderTeamId && (
                      <div className="leader-block">
                        <TeamLogo team={leaderCfg} teamId={leaderTeamId} size={40} />
                        <div>
                          <div className="leader-name">{leaderCfg?.name || leaderTeamId}</div>
                          <div className="leader-sub">
                            {leaderTeam?.ownerName || leaderTeamId}
                            {leaderTeam?.isBot ? ' (Bot)' : ''}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="timer-bar" aria-hidden="true">
                <div
                  className={`timer-bar-fill ${isUrgent ? 'urgent' : ''}`}
                  style={{ width: `${Math.round(progressRatio * 100)}%` }}
                />
              </div>
            </section>
          ) : (
            <section className="podium">
              <h1 className="section-title">Preparing next player...</h1>
            </section>
          )}

          {auction &&
            (auction.subPhase === 'rtm_decision' ||
              auction.subPhase === 'rtm_counter' ||
              auction.subPhase === 'rtm_match') && (
              <RtmPanel
                auction={auction}
                teams={room.teams}
                teamConfigMap={teamConfigMap}
                myTeamId={myTeamId}
                config={room.config}
                secondsLeft={secondsLeft}
                onRtmDecision={onRtmDecision}
                onRtmCounter={onRtmCounter}
                onRtmMatch={onRtmMatch}
              />
            )}

          {auction && player && (
            <div className="bid-actions">
              <button
                type="button"
                className="btn-primary bid-cta tabular"
                data-testid="btn-place-bid"
                disabled={!bidEligibility.allowed}
                onClick={() => {
                  sound.unlock();
                  onPlaceBid(player.id, auction.nextBidCr);
                }}
              >
                {auction.hasBid
                  ? `Bid ${formatCrores(auction.nextBidCr)}`
                  : `Open bid ${formatCrores(auction.nextBidCr)}`}
              </button>

              <button
                type="button"
                className="btn-secondary pass-cta"
                data-testid="btn-pass"
                disabled={
                  !isBidding ||
                  auction.paused ||
                  hasPassed ||
                  !myTeam ||
                  auction.highestBidderTeamId === myTeamId
                }
                onClick={() => {
                  sound.unlock();
                  sound.playPass();
                  onPass();
                }}
              >
                {hasPassed ? 'Passed' : 'Pass'}
              </button>

              <div className="reaction-bar" aria-label="Send reaction">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className="reaction-btn"
                    onClick={() => onSendReaction(emoji)}
                    aria-label={`React with ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>

              <p className="bid-reason">
                {!bidEligibility.allowed && bidEligibility.reason
                  ? bidEligibility.reason
                  : 'Shortcuts: Space or B to bid, P to pass.'}
              </p>
            </div>
          )}

          {reactions.length > 0 && (
            <div className="floating-reactions" aria-live="polite">
              {reactions.map((ev) => (
                <span className="floating-reaction-item" key={`${ev.teamId}-${ev.timestamp}`}>
                  <strong>{ev.teamId}</strong> {ev.emoji}
                </span>
              ))}
            </div>
          )}

          <section className="bid-log-section">
            <div className="rail-header">
              <h2 className="section-title">Bid log</h2>
              <span className="section-hint tabular">
                {auction?.bidLog.length || 0} entries
              </span>
            </div>
            <div className="bid-log-list">
              {!auction || auction.bidLog.length === 0 ? (
                <div className="bid-log-empty">No bids yet on this player.</div>
              ) : (
                auction.bidLog.map((entry) => {
                  const cfg = teamConfigMap[entry.teamId];
                  return (
                    <div className="bid-log-row" key={entry.id}>
                      <div className="bid-log-team">
                        <TeamLogo team={cfg} teamId={entry.teamId} size={24} />
                        <span>{cfg?.shortName || entry.teamId}</span>
                        <span className="bid-log-note">
                          {entry.message ||
                            (entry.type === 'pass'
                              ? 'passed'
                              : entry.type === 'rtm_invoke'
                                ? 'invoked RTM'
                                : entry.type === 'rtm_decline'
                                  ? 'declined RTM'
                                  : entry.type === 'rtm_match'
                                    ? 'matched via RTM'
                                    : entry.type === 'rtm_counter'
                                      ? 'counter-bid'
                                      : entry.ownerName)}
                        </span>
                      </div>
                      <span className="bid-log-amount tabular">
                        {entry.type === 'pass' || entry.type === 'rtm_decline'
                          ? '-'
                          : formatCrores(entry.amountCr)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        <div className="arena-sidebar">
          <section className="up-next-section" aria-label="Up next in auction">
            <div className="up-next-header">
              <div className="up-next-title-group">
                <h2 className="section-title">Up next</h2>
                {nextSet && (
                  <span className="section-hint">
                    Next set: {SET_LABELS[nextSet]}
                  </span>
                )}
              </div>
              <div className="up-next-actions">
                {nextSet && (
                  <button
                    type="button"
                    className="btn-link"
                    data-testid="btn-view-next-set"
                    onClick={() => openUpcoming('sets', nextSet)}
                  >
                    View next set
                  </button>
                )}
                <button
                  type="button"
                  className="btn-link"
                  data-testid="btn-view-full-queue"
                  onClick={() => openUpcoming('next')}
                >
                  Full queue ({auction?.queueRemaining ?? 0})
                </button>
              </div>
            </div>
            {upcomingPlayers.length === 0 ? (
              <p className="section-hint">
                {room.unsoldPlayers.length > 0
                  ? `${room.unsoldPlayers.length} unsold players queued for the accelerated round.`
                  : 'No more players remaining after this lot.'}
              </p>
            ) : (
              <div className="up-next-grid">
                {upcomingPlayers.slice(0, 3).map((p, idx) => {
                  const pCfg = p.previousTeamId ? teamConfigMap[p.previousTeamId] : undefined;
                  return (
                    <div className="up-next-item" key={p.id}>
                      <PlayerPortrait player={p} team={pCfg} size="sm" />
                      <div className="up-next-info">
                        <span className="up-next-name">{p.name}</span>
                        <span className="up-next-meta">
                          #{idx + 1} · {roleLabel(p.role)} · {SET_LABELS[p.set]}
                        </span>
                      </div>
                      <span className="up-next-base tabular">{formatCrores(p.basePriceCr)}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <aside className="war-room-rail" aria-label="Franchise war room">
          <div className="rail-header">
            <h2 className="section-title">War room</h2>
            <span className="section-hint tabular">
              {participatingTeams.length} {participatingTeams.length === 1 ? 'team' : 'teams'}
            </span>
          </div>
          <div className="rail-list">
            {participatingTeams.map((team) => {
              const cfg = teamConfigMap[team.teamId];
              const isLeading = auction?.highestBidderTeamId === team.teamId;
              const isPassed = Boolean(auction?.passedTeamIds.includes(team.teamId));
              const isMine = myTeamId === team.teamId;

              return (
                <button
                  key={team.teamId}
                  type="button"
                  data-testid={`team-rail-item-${team.teamId}`}
                  className={`rail-item ${isLeading ? 'leading' : ''} ${isPassed ? 'passed' : ''} ${isMine ? 'mine' : ''}`}
                  onClick={() => setDrawerTeamId(team.teamId)}
                >
                  <TeamLogo team={cfg} teamId={team.teamId} size={32} />
                  <div className="rail-info">
                    <span className="rail-name">
                      {team.teamId}
                      {isMine ? ' (You)' : team.isBot ? ' (Bot)' : ''}
                    </span>
                    <span className="rail-sub tabular">
                      {team.squad.length}/{room.config.maxSquadSize} · OS {team.overseasCount}/{room.config.maxOverseas}
                    </span>
                  </div>
                  <div className="rail-purse">
                    <span className="rail-purse-val tabular">{formatCrores(team.purseCr)}</span>
                    <span className="rail-rtm tabular">RTM {team.rtmCardsLeft}</span>
                  </div>
                </button>
              );
            })}
          </div>
          </aside>
        </div>
      </main>

      {drawerTeam && (
        <SquadDrawer
          team={drawerTeam}
          teamConfig={teamConfigMap[drawerTeam.teamId]}
          config={room.config}
          onClose={() => setDrawerTeamId(null)}
        />
      )}

      {upcomingOpen && (
        <UpcomingDrawer
          upcomingPlayers={upcomingPlayers}
          unsoldPlayers={room.unsoldPlayers}
          currentSet={auction?.currentSet ?? null}
          nextSet={nextSet}
          teamConfigMap={teamConfigMap}
          initialTab={upcomingInitialTab}
          initialSet={upcomingInitialSet}
          onClose={() => setUpcomingOpen(false)}
        />
      )}
    </div>
  );
}
