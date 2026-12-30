import { useEffect, useState } from 'react';
import type { AuctionState, RoomConfig, TeamConfig, TeamId, TeamState } from '../../shared/types';
import {
  canTeamUseRtm,
  formatCrores,
  getMinPurseReserve,
  getNextBidAmount,
  roundCrores,
} from '../../shared/rules';
import { getQuickRtmRaises } from '../utils/auction';
import { TeamLogo } from './TeamLogo';

interface RtmPanelProps {
  auction: AuctionState;
  teams: Record<TeamId, TeamState>;
  teamConfigMap: Record<TeamId, TeamConfig>;
  myTeamId: TeamId | null;
  config: RoomConfig;
  secondsLeft: number;
  onRtmDecision: (useRtm: boolean) => void;
  onRtmCounter: (counterBidCr: number) => void;
  onRtmMatch: (match: boolean) => void;
}

export function RtmPanel({
  auction,
  teams,
  teamConfigMap,
  myTeamId,
  config,
  secondsLeft,
  onRtmDecision,
  onRtmCounter,
  onRtmMatch,
}: RtmPanelProps) {
  const rtm = auction.rtm;
  const player = auction.currentPlayer;
  const [counterInput, setCounterInput] = useState('');

  const eligibleTeam = rtm ? teams[rtm.eligibleTeamId] : undefined;
  const winnerTeam = rtm ? teams[rtm.highestBidderTeamId] : undefined;
  const eligibleCfg = rtm ? teamConfigMap[rtm.eligibleTeamId] : undefined;
  const winnerCfg = rtm ? teamConfigMap[rtm.highestBidderTeamId] : undefined;

  useEffect(() => {
    if (!rtm) return;
    const minRaise = getNextBidAmount(rtm.originalBidCr, rtm.originalBidCr, true);
    setCounterInput(String(minRaise.toFixed(2)));
  }, [rtm?.originalBidCr, rtm?.stage, player?.id]);

  if (!rtm || !player) return null;

  const isMyEligible = myTeamId === rtm.eligibleTeamId;
  const isMyWinner = myTeamId === rtm.highestBidderTeamId;
  const raisedBidCr = rtm.counterBidCr ?? rtm.originalBidCr;

  const winnerReserve = winnerTeam ? getMinPurseReserve(winnerTeam, config) : 0;
  const maxCounterAllowed = winnerTeam
    ? roundCrores(Math.max(rtm.originalBidCr, winnerTeam.purseCr - winnerReserve))
    : rtm.originalBidCr;

  const quickRaises = getQuickRtmRaises(rtm.originalBidCr, maxCounterAllowed);
  const parsedCounter = Number(counterInput);
  const isValidRaise =
    Number.isFinite(parsedCounter) &&
    parsedCounter > rtm.originalBidCr &&
    parsedCounter <= maxCounterAllowed;

  const eligibleCanMatch = eligibleTeam
    ? canTeamUseRtm(eligibleTeam, player, raisedBidCr, config)
    : { allowed: false, reason: 'Unavailable' };

  return (
    <section className="rtm-panel" data-testid="rtm-panel" aria-live="polite">
      <div className="rtm-header">
        <h3 className="rtm-title">Right to Match (2026 Rule)</h3>
        <span className="section-hint tabular">Decision window: {secondsLeft}s</span>
      </div>

      {auction.subPhase === 'rtm_decision' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TeamLogo team={eligibleCfg} teamId={rtm.eligibleTeamId} size={32} />
            <p className="rtm-desc">
              {isMyEligible
                ? `Your franchise can use an RTM card on ${player.name} at ${formatCrores(rtm.originalBidCr)}.`
                : `Waiting for ${eligibleCfg?.name || rtm.eligibleTeamId} to decide on using an RTM card at ${formatCrores(rtm.originalBidCr)}.`}
            </p>
          </div>
          {isMyEligible && (
            <div className="rtm-controls">
              <button
                type="button"
                className="btn-primary"
                data-testid="btn-rtm-use"
                onClick={() => onRtmDecision(true)}
              >
                Use RTM Card
              </button>
              <button
                type="button"
                className="btn-secondary"
                data-testid="btn-rtm-decline"
                onClick={() => onRtmDecision(false)}
              >
                Decline
              </button>
            </div>
          )}
        </>
      )}

      {auction.subPhase === 'rtm_counter' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TeamLogo team={winnerCfg} teamId={rtm.highestBidderTeamId} size={32} />
            <p className="rtm-desc">
              {isMyWinner
                ? `${eligibleCfg?.shortName || rtm.eligibleTeamId} invoked RTM. You have one chance to raise the bid above ${formatCrores(rtm.originalBidCr)} or keep it.`
                : `${winnerCfg?.name || rtm.highestBidderTeamId} has one chance to counter-bid above ${formatCrores(rtm.originalBidCr)}.`}
            </p>
          </div>
          {isMyWinner && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="rtm-controls">
                <label className="sr-only" htmlFor="rtm-counter-input">
                  Counter bid in crores
                </label>
                <input
                  id="rtm-counter-input"
                  data-testid="input-rtm-counter"
                  type="number"
                  step="0.25"
                  min={getNextBidAmount(rtm.originalBidCr, rtm.originalBidCr, true)}
                  max={maxCounterAllowed}
                  className="input rtm-input tabular"
                  value={counterInput}
                  onChange={(e) => setCounterInput(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-primary"
                  data-testid="btn-rtm-raise"
                  disabled={!isValidRaise}
                  onClick={() => onRtmCounter(roundCrores(parsedCounter))}
                >
                  Raise to {isValidRaise ? formatCrores(parsedCounter) : '...'}
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  data-testid="btn-rtm-keep"
                  onClick={() => onRtmCounter(rtm.originalBidCr)}
                >
                  Keep {formatCrores(rtm.originalBidCr)}
                </button>
              </div>
              {quickRaises.length > 0 && (
                <div className="rtm-controls">
                  {quickRaises.map((val) => (
                    <button
                      key={val}
                      type="button"
                      className="btn-icon tabular"
                      onClick={() => setCounterInput(val.toFixed(2))}
                    >
                      {formatCrores(val)}
                    </button>
                  ))}
                  <span className="section-hint tabular">Max allowed: {formatCrores(maxCounterAllowed)}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {auction.subPhase === 'rtm_match' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TeamLogo team={eligibleCfg} teamId={rtm.eligibleTeamId} size={32} />
            <p className="rtm-desc">
              {isMyEligible
                ? `${winnerCfg?.name || rtm.highestBidderTeamId} set the final bid at ${formatCrores(raisedBidCr)}. Match it to win ${player.name}?`
                : `Waiting for ${eligibleCfg?.name || rtm.eligibleTeamId} to match ${formatCrores(raisedBidCr)} or walk away.`}
            </p>
          </div>
          {isMyEligible && (
            <div className="rtm-controls">
              <button
                type="button"
                className="btn-primary"
                data-testid="btn-rtm-match"
                disabled={!eligibleCanMatch.allowed}
                onClick={() => onRtmMatch(true)}
              >
                Match {formatCrores(raisedBidCr)}
              </button>
              <button
                type="button"
                className="btn-secondary"
                data-testid="btn-rtm-walk-away"
                onClick={() => onRtmMatch(false)}
              >
                Walk away
              </button>
              {!eligibleCanMatch.allowed && (
                <span className="section-hint">{eligibleCanMatch.reason}</span>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
