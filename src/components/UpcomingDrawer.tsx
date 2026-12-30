import { useEffect, useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { AuctionSet, Player, TeamConfig, TeamId } from '../../shared/types';
import { AUCTION_SET_ORDER, formatCrores, SET_LABELS } from '../../shared/rules';
import { roleLabel } from '../utils/auction';
import { PlayerPortrait } from './PlayerPortrait';

export type UpcomingTab = 'next' | 'sets';
export type UpcomingSetFilter = AuctionSet | 'UNSOLD';

interface UpcomingDrawerProps {
  upcomingPlayers: Player[];
  unsoldPlayers: Player[];
  currentSet: AuctionSet | null;
  nextSet: AuctionSet | null;
  teamConfigMap: Record<TeamId, TeamConfig>;
  initialTab?: UpcomingTab;
  initialSet?: UpcomingSetFilter;
  onClose: () => void;
}

function keyStatText(p: Player): string {
  if (p.role === 'BOWL') {
    return `${p.iplStats.wickets} wkts${p.iplStats.economy > 0 ? ` · ${p.iplStats.economy.toFixed(1)} econ` : ''}`;
  }
  if (p.role === 'AR') {
    return `${p.iplStats.runs} r · ${p.iplStats.wickets} w`;
  }
  return `${p.iplStats.runs} r${p.iplStats.strikeRate > 0 ? ` · SR ${Math.round(p.iplStats.strikeRate)}` : ''}`;
}

export function UpcomingDrawer({
  upcomingPlayers,
  unsoldPlayers,
  currentSet,
  nextSet,
  teamConfigMap,
  initialTab = 'next',
  initialSet,
  onClose,
}: UpcomingDrawerProps) {
  const [tab, setTab] = useState<UpcomingTab>(initialTab);
  const [query, setQuery] = useState('');

  const availableSets = useMemo(() => {
    const sets: AuctionSet[] = [];
    for (const set of AUCTION_SET_ORDER) {
      if (upcomingPlayers.some((p) => p.set === set)) {
        sets.push(set);
      }
    }
    return sets;
  }, [upcomingPlayers]);

  const defaultSet: UpcomingSetFilter | null = useMemo(() => {
    if (initialSet === 'UNSOLD' && unsoldPlayers.length > 0) return 'UNSOLD';
    if (initialSet && initialSet !== 'UNSOLD' && availableSets.includes(initialSet)) {
      return initialSet;
    }
    if (nextSet && availableSets.includes(nextSet)) return nextSet;
    if (availableSets.length > 0) return availableSets[0];
    if (unsoldPlayers.length > 0) return 'UNSOLD';
    return null;
  }, [initialSet, availableSets, nextSet, unsoldPlayers.length]);

  const [selectedSet, setSelectedSet] = useState<UpcomingSetFilter | null>(defaultSet);

  useEffect(() => {
    setSelectedSet((prev) => {
      if (prev === 'UNSOLD' && unsoldPlayers.length > 0) return prev;
      if (prev && prev !== 'UNSOLD' && availableSets.includes(prev)) return prev;
      return defaultSet;
    });
  }, [availableSets, unsoldPlayers.length, defaultSet]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchesQuery = (p: Player): boolean => {
    if (!normalizedQuery) return true;
    const prevTeam = p.previousTeamId ? p.previousTeamId.toLowerCase() : '';
    return (
      p.name.toLowerCase().includes(normalizedQuery) ||
      roleLabel(p.role).toLowerCase().includes(normalizedQuery) ||
      p.nationality.toLowerCase().includes(normalizedQuery) ||
      SET_LABELS[p.set].toLowerCase().includes(normalizedQuery) ||
      prevTeam.includes(normalizedQuery)
    );
  };

  const filteredNext = useMemo(
    () =>
      upcomingPlayers
        .map((player, index) => ({ player, order: index + 1 }))
        .filter(({ player }) => matchesQuery(player)),
    [upcomingPlayers, normalizedQuery],
  );

  const setPlayers = useMemo(() => {
    if (!selectedSet) return [];
    const list =
      selectedSet === 'UNSOLD'
        ? unsoldPlayers
        : upcomingPlayers.filter((p) => p.set === selectedSet);
    return list.filter(matchesQuery);
  }, [selectedSet, upcomingPlayers, unsoldPlayers, normalizedQuery]);

  const renderPlayerRow = (p: Player, orderNum: number) => {
    const prevCfg = p.previousTeamId ? teamConfigMap[p.previousTeamId] : undefined;
    return (
      <div className="upcoming-player-row" key={p.id}>
        <span className="upcoming-order tabular">#{orderNum}</span>
        <PlayerPortrait player={p} team={prevCfg} size="sm" />
        <div className="drawer-player-main">
          <span className="drawer-player-name">{p.name}</span>
          <span className="drawer-player-sub">
            {p.officialSetCode ? `${p.officialSetCode} · ` : ''}
            {roleLabel(p.role)} · {p.isOverseas ? `${p.nationality}, Overseas` : 'India'}
            {p.previousTeamId ? ` · Ex-${p.previousTeamId}` : ''}
          </span>
          <span className="upcoming-stat tabular">{keyStatText(p)}</span>
        </div>
        <span className="drawer-player-price tabular">{formatCrores(p.basePriceCr)}</span>
      </div>
    );
  };

  return (
    <div
      className="drawer-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        className="drawer-panel upcoming-drawer-panel"
        data-testid="upcoming-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Upcoming auction players"
      >
        <div className="drawer-header">
          <div>
            <h2 className="section-title">Auction queue</h2>
            <p className="section-hint tabular">
              {upcomingPlayers.length} remaining across {availableSets.length}{' '}
              {availableSets.length === 1 ? 'set' : 'sets'}
              {unsoldPlayers.length > 0 ? ` · ${unsoldPlayers.length} unsold` : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close auction queue"
            data-testid="btn-close-upcoming"
          >
            <X size={16} />
          </button>
        </div>

        <div className="segmented" role="tablist" aria-label="Auction queue view">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'next'}
            className={`segmented-option ${tab === 'next' ? 'active' : ''}`}
            data-testid="tab-upcoming-next"
            onClick={() => setTab('next')}
          >
            Next up ({upcomingPlayers.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sets'}
            className={`segmented-option ${tab === 'sets' ? 'active' : ''}`}
            data-testid="tab-upcoming-sets"
            onClick={() => setTab('sets')}
          >
            By set ({availableSets.length + (unsoldPlayers.length > 0 ? 1 : 0)})
          </button>
        </div>

        <div className="upcoming-search-wrap">
          <Search size={15} className="upcoming-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="upcoming-search-input"
            placeholder="Search player, role, or ex-team..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search upcoming players"
            data-testid="input-upcoming-search"
          />
        </div>

        {tab === 'next' ? (
          filteredNext.length === 0 ? (
            <p className="section-hint">
              {upcomingPlayers.length === 0
                ? 'No more players left in the main queue.'
                : 'No players match your search.'}
            </p>
          ) : (
            <div className="upcoming-list">
              {filteredNext.map(({ player, order }, idx) => {
                const prevItem = idx > 0 ? filteredNext[idx - 1].player : null;
                const showSetHeader = !prevItem || prevItem.set !== player.set;
                const setNote =
                  player.set === currentSet
                    ? ' · Current set'
                    : player.set === nextSet
                      ? ' · Next set'
                      : '';
                return (
                  <div key={player.id}>
                    {showSetHeader && (
                      <h3 className="drawer-group-title upcoming-set-divider">
                        {SET_LABELS[player.set]}
                        {setNote}
                      </h3>
                    )}
                    {renderPlayerRow(player, order)}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="upcoming-sets-view">
            <div className="upcoming-set-tabs" role="tablist" aria-label="Remaining sets">
              {availableSets.map((set) => {
                const count = upcomingPlayers.filter((p) => p.set === set).length;
                const isSelected = selectedSet === set;
                const tag =
                  set === currentSet ? ' (Now)' : set === nextSet ? ' (Next)' : '';
                return (
                  <button
                    key={set}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`upcoming-set-tab tabular ${isSelected ? 'active' : ''}`}
                    data-testid={`set-tab-${set}`}
                    onClick={() => setSelectedSet(set)}
                  >
                    {SET_LABELS[set]}
                    {tag} · {count}
                  </button>
                );
              })}
              {unsoldPlayers.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedSet === 'UNSOLD'}
                  className={`upcoming-set-tab tabular ${selectedSet === 'UNSOLD' ? 'active' : ''}`}
                  data-testid="set-tab-UNSOLD"
                  onClick={() => setSelectedSet('UNSOLD')}
                >
                  Unsold · {unsoldPlayers.length}
                </button>
              )}
            </div>

            {setPlayers.length === 0 ? (
              <p className="section-hint">No players match your search in this set.</p>
            ) : (
              <div className="upcoming-list">
                {setPlayers.map((p, idx) => renderPlayerRow(p, idx + 1))}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
