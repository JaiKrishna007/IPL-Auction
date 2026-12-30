import { useEffect, useState } from 'react';
import type { TeamConfig, TeamId } from '../../shared/types';

interface TeamLogoProps {
  team?: TeamConfig;
  teamId: TeamId;
  size?: number;
  className?: string;
}

export function TeamLogo({ team, teamId, size = 36, className = '' }: TeamLogoProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [team?.logoUrl, teamId]);

  if (!team?.logoUrl || failed) {
    return (
      <span
        className={`team-logo-fallback ${className}`}
        style={{
          width: size,
          height: size,
          backgroundColor: team?.primaryColor || '#18233c',
          fontSize: Math.max(11, Math.round(size * 0.3)),
          border: `1px solid ${team?.accentColor || 'rgba(255,255,255,0.2)'}`,
        }}
        aria-label={team?.name || teamId}
      >
        {team?.shortName || teamId}
      </span>
    );
  }

  return (
    <img
      src={team.logoUrl}
      alt={team.name}
      width={size}
      height={size}
      loading="eager"
      className={`team-logo-img ${className}`}
      style={{ width: size, height: size }}
      onError={() => setFailed(true)}
    />
  );
}
