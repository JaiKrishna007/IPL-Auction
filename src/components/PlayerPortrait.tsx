import { useEffect, useState } from 'react';
import type { Player, TeamConfig } from '../../shared/types';
import { getPlayerInitials } from '../utils/auction';

interface PlayerPortraitProps {
  player: Pick<Player, 'name' | 'photoUrl' | 'id'>;
  team?: TeamConfig;
  size?: 'sm' | 'md' | 'lg';
  testId?: string;
  className?: string;
}

export function PlayerPortrait({
  player,
  team,
  size = 'lg',
  testId,
  className = '',
}: PlayerPortraitProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [player.id, player.photoUrl]);

  const showImage = Boolean(player.photoUrl && player.photoUrl.trim().length > 0 && !failed);
  const primary = team?.primaryColor || '#1e3a8a';
  const secondary = team?.secondaryColor || '#0f172a';
  const initials = getPlayerInitials(player.name);

  const dims =
    size === 'sm'
      ? { width: 42, height: 42, fontSize: 15, radius: '10px' }
      : size === 'md'
        ? { width: 52, height: 52, fontSize: 18, radius: '12px' }
        : { width: '100%', height: '100%', fontSize: 56, radius: '12px' };

  return (
    <div
      data-testid={testId}
      className={`portrait-frame ${className}`}
      style={{
        width: dims.width,
        height: dims.height,
        borderRadius: dims.radius,
        background: `linear-gradient(155deg, ${primary}38 0%, ${secondary}99 58%, #0c1324 100%)`,
      }}
    >
      {showImage ? (
        <img
          src={player.photoUrl}
          alt={player.name}
          className="portrait-img"
          loading="eager"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <div
          className="portrait-fallback"
          role="img"
          aria-label={`${player.name} portrait`}
          style={{
            background: `radial-gradient(circle at 50% 24%, ${primary}66 0%, transparent 65%), linear-gradient(180deg, #16213a 0%, #0b1222 100%)`,
          }}
        >
          <svg
            viewBox="0 0 120 140"
            className="portrait-silhouette"
            aria-hidden="true"
            fill="currentColor"
            style={{ color: primary }}
          >
            <circle cx="60" cy="40" r="24" />
            <path d="M12 138c2-34 21-54 48-54s46 20 48 54H12z" />
          </svg>
          <span
            className="portrait-initials"
            style={{ fontSize: dims.fontSize }}
          >
            {initials}
          </span>
        </div>
      )}
    </div>
  );
}
