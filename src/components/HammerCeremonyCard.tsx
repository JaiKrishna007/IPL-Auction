import type { CSSProperties } from 'react';
import type { Player, TeamConfig, TeamId } from '../../shared/types';
import { formatCrores } from '../../shared/rules';
import { roleLabel } from '../utils/auction';
import { PlayerPortrait } from './PlayerPortrait';
import { TeamLogo } from './TeamLogo';

export type CeremonyVariant =
  | 'blockbuster'
  | 'rtm'
  | 'stamp-slam'
  | 'card-flip'
  | 'foil-deal'
  | 'unsold';

interface HammerCeremonyCardProps {
  player: Player;
  isSold: boolean;
  leaderTeamId: TeamId | null;
  leaderCfg?: TeamConfig;
  priceCr: number;
  soldCount: number;
  hammerText?: string;
}

const ROTATING_SOLD_VARIANTS: readonly CeremonyVariant[] = [
  'stamp-slam',
  'card-flip',
  'foil-deal',
];

const SPARK_VECTORS: readonly { x: string; y: string; delay: string; color: string }[] = [
  { x: '-145px', y: '-90px', delay: '0.28s', color: '#E8B931' },
  { x: '150px', y: '-95px', delay: '0.26s', color: '#F2CA4D' },
  { x: '-165px', y: '10px', delay: '0.32s', color: '#22C55E' },
  { x: '170px', y: '20px', delay: '0.30s', color: '#E8B931' },
  { x: '-115px', y: '95px', delay: '0.34s', color: '#F2CA4D' },
  { x: '125px', y: '100px', delay: '0.29s', color: '#22C55E' },
  { x: '-55px', y: '-125px', delay: '0.31s', color: '#FFFFFF' },
  { x: '65px', y: '-120px', delay: '0.27s', color: '#FFFFFF' },
  { x: '-15px', y: '122px', delay: '0.35s', color: '#E8B931' },
  { x: '90px', y: '-40px', delay: '0.33s', color: '#F2CA4D' },
  { x: '-95px', y: '-45px', delay: '0.30s', color: '#22C55E' },
  { x: '35px', y: '-112px', delay: '0.36s', color: '#E8B931' },
];

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) >>> 0;
  }
  return h;
}

function chooseVariant(
  isSold: boolean,
  priceCr: number,
  soldCount: number,
  playerId: string,
  hammerText?: string,
): CeremonyVariant {
  if (!isSold) return 'unsold';
  if (hammerText && hammerText.toUpperCase().includes('RTM')) return 'rtm';
  if (priceCr >= 10) return 'blockbuster';
  const idx = (soldCount + hashString(playerId)) % ROTATING_SOLD_VARIANTS.length;
  return ROTATING_SOLD_VARIANTS[idx];
}

function keyStat(player: Player): string {
  if (player.role === 'BOWL') {
    return `${player.iplStats.matches} mat · ${player.iplStats.wickets} wkts`;
  }
  if (player.role === 'AR') {
    return `${player.iplStats.runs} runs · ${player.iplStats.wickets} wkts`;
  }
  return `${player.iplStats.matches} mat · ${player.iplStats.runs} runs`;
}

export function HammerCeremonyCard({
  player,
  isSold,
  leaderTeamId,
  leaderCfg,
  priceCr,
  soldCount,
  hammerText,
}: HammerCeremonyCardProps) {
  const variant = chooseVariant(isSold, priceCr, soldCount, player.id, hammerText);
  const stampText =
    variant === 'unsold' ? 'UNSOLD' : variant === 'rtm' ? 'RTM MATCHED' : 'SOLD';
  const showSparks = isSold;

  const cardStyle = {
    '--card-primary': leaderCfg?.primaryColor || (isSold ? '#22C55E' : '#E5484D'),
    '--card-secondary': leaderCfg?.secondaryColor || '#10182B',
    '--card-accent': leaderCfg?.accentColor || (isSold ? '#E8B931' : '#EF4444'),
  } as CSSProperties;

  return (
    <div
      className={`ceremony-overlay ceremony-variant-${variant}`}
      data-testid="hammer-ceremony"
      data-variant={variant}
    >
      <div className="sold-card-stage">
        {showSparks && (
          <div
            className={`sold-sparks ${variant === 'blockbuster' ? 'is-blockbuster' : ''}`}
            aria-hidden="true"
          >
            {SPARK_VECTORS.map((s, idx) => (
              <span
                key={idx}
                className="sold-spark"
                style={
                  {
                    '--sx': s.x,
                    '--sy': s.y,
                    '--sd': s.delay,
                    backgroundColor: s.color,
                  } as CSSProperties
                }
              />
            ))}
          </div>
        )}

        <div className="sold-card-shockwave" aria-hidden="true" />

        <div className={`sold-card variant-${variant}`} style={cardStyle}>
          <div className="sold-card-sheen" aria-hidden="true" />

          <div className="sold-card-header">
            <div className="sold-card-team">
              {isSold && leaderTeamId ? (
                <>
                  <TeamLogo team={leaderCfg} teamId={leaderTeamId} size={36} />
                  <div className="sold-card-team-meta">
                    <span className="sold-card-team-name">
                      {leaderCfg?.name || leaderTeamId}
                    </span>
                    <span className="sold-card-team-sub">
                      {variant === 'rtm' ? 'Retained via RTM' : variant === 'blockbuster' ? 'Marquee signing' : 'Acquired'}
                    </span>
                  </div>
                </>
              ) : (
                <div className="sold-card-team-meta">
                  <span className="sold-card-team-name">Unsold lot</span>
                  <span className="sold-card-team-sub">
                    Returns in accelerated round
                  </span>
                </div>
              )}
            </div>
            <span className="sold-card-set-tag tabular">
              {isSold && leaderTeamId ? leaderTeamId : 'IPL 2026'}
            </span>
          </div>

          <div className="sold-card-portrait-stage">
            <div className="sold-card-portrait">
              <PlayerPortrait player={player} team={leaderCfg} size="lg" />
            </div>
            <div className="sold-card-portrait-fade" aria-hidden="true" />
            <div className={`sold-card-stamp stamp-${variant}`} aria-live="polite">
              <span className="sold-card-stamp-inner">{stampText}</span>
            </div>
          </div>

          <div className="sold-card-footer">
            <div className="sold-card-player-name">{player.name}</div>
            <div className="sold-card-player-meta">
              {roleLabel(player.role)} · {player.isOverseas ? `${player.nationality}` : 'India'}
            </div>
            <div className="sold-card-player-stat tabular">{keyStat(player)}</div>
            <div className="sold-card-price-row">
              <span className="sold-card-price-label">
                {isSold ? 'Final bid' : 'Base price'}
              </span>
              <span className="sold-card-price tabular">
                {isSold ? formatCrores(priceCr) : formatCrores(player.basePriceCr)}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="ceremony-detail tabular">
        {isSold && leaderTeamId
          ? `${player.name} to ${leaderCfg?.name || leaderTeamId} for ${formatCrores(priceCr)}`
          : hammerText || `${player.name} goes unsold`}
      </div>
    </div>
  );
}
