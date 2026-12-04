import React, { useMemo, useState } from 'react';
import { Check, Copy, Pencil, Search, Trees, X } from 'lucide-react';
import {
  CardInventory,
  countInventory,
  MATCHBOX_BRANDS,
  MatchboxBrand,
} from '../shared/matchbox';
import { MatchboxCard } from './MatchboxCard';

interface CollectionViewProps {
  playerId: string;
  playerName: string;
  inventory: CardInventory;
  wins: number;
  matchesPlayed: number;
  biggestLoot: number;
  villageCollected: number;
  onUpdateName: (name: string) => void;
  onOpenVillage: () => void;
}

type RarityFilter = 'all' | 'Common' | 'Rare' | 'missing';

export const CollectionView: React.FC<CollectionViewProps> = ({
  playerId,
  playerName,
  inventory,
  wins,
  matchesPlayed,
  biggestLoot,
  villageCollected,
  onUpdateName,
  onOpenVillage,
}) => {
  const total = countInventory(inventory);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(playerName);
  const [copiedId, setCopiedId] = useState(false);
  const [filter, setFilter] = useState<RarityFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState<MatchboxBrand | null>(null);

  const handleSave = () => {
    const cleaned = draftName.trim().slice(0, 24);
    if (cleaned) {
      onUpdateName(cleaned);
    } else {
      setDraftName(playerName);
    }
    setEditing(false);
  };

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(playerId);
    } catch {
      // ignore clipboard restriction
    }
    setCopiedId(true);
    window.setTimeout(() => setCopiedId(false), 1600);
  };

  const commonBrandsCount = useMemo(
    () => MATCHBOX_BRANDS.filter((b) => b.rarity === 'Common').length,
    [],
  );
  const rareBrandsCount = useMemo(
    () => MATCHBOX_BRANDS.filter((b) => b.rarity === 'Rare').length,
    [],
  );
  const missingBrandsCount = useMemo(
    () => MATCHBOX_BRANDS.filter((b) => (inventory[b.id] || 0) === 0).length,
    [inventory],
  );
  const unlockedBrandsCount = MATCHBOX_BRANDS.length - missingBrandsCount;

  const filteredBrands = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MATCHBOX_BRANDS.filter((brand) => {
      const count = inventory[brand.id] || 0;
      if (filter === 'Common' && brand.rarity !== 'Common') return false;
      if (filter === 'Rare' && brand.rarity !== 'Rare') return false;
      if (filter === 'missing' && count > 0) return false;
      if (q) {
        return (
          brand.name.toLowerCase().includes(q) ||
          brand.label.toLowerCase().includes(q) ||
          brand.tagline.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [filter, query, inventory]);

  return (
    <div className="space-y-6">
      {/* Hero Profile Banner */}
      <div className="club-panel rounded-2xl p-5 sm:p-7 space-y-6 shadow-md">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2.5">
              {editing ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={24}
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSave();
                      if (e.key === 'Escape') {
                        setDraftName(playerName);
                        setEditing(false);
                      }
                    }}
                    autoFocus
                    className="bg-[#0D1814] border border-[#F59E0B] rounded-xl px-3 py-1.5 text-base font-display font-bold text-[#F7F2E7] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSave}
                    className="min-h-[38px] min-w-[38px] p-2 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] cursor-pointer flex items-center justify-center"
                    aria-label="Save Name"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  <h1 className="text-2xl sm:text-3xl font-display font-bold text-[#F7F2E7]">
                    {playerName}&apos;s Deck Vault
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(playerName);
                      setEditing(true);
                    }}
                    className="p-1.5 rounded-lg text-[#A1B0A8] hover:text-[#FDE68A] hover:bg-[#162620] cursor-pointer transition-colors"
                    aria-label="Edit Player Name"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono-num text-[#A1B0A8] bg-[#0D1814] border border-[#243930] rounded-lg px-2.5 py-1.5">
                Player ID: <span className="font-semibold text-[#FDE68A]">{playerId}</span>
              </span>
              <button
                type="button"
                onClick={() => void handleCopyId()}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-[#162620] border border-[#243930] hover:border-[#F59E0B]/50 text-[#A1B0A8] hover:text-[#F7F2E7] text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                aria-label="Copy Player ID"
              >
                {copiedId ? (
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId ? 'Copied' : 'Copy'}</span>
              </button>
              <span className="text-xs text-[#A1B0A8] font-mono-num ml-1">
                {unlockedBrandsCount}/21 Brands Unlocked
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenVillage}
            className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-lg"
          >
            <Trees className="w-4 h-4 text-[#FDE68A]" />
            <span>Explore 3D Village</span>
          </button>
        </div>

        {/* 4-Column Tabular Stat Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-[#243930]">
          <div className="bg-[#0D1814] border border-[#243930] rounded-xl px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[#A1B0A8] font-semibold">
              Total Cards
            </div>
            <div className="font-mono-num text-2xl font-extrabold text-[#F59E0B] mt-1">
              {total}
            </div>
          </div>

          <div className="bg-[#0D1814] border border-[#243930] rounded-xl px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[#A1B0A8] font-semibold">
              Matches Won
            </div>
            <div className="font-mono-num text-2xl font-extrabold text-[#F7F2E7] mt-1">
              {wins}
              <span className="text-sm font-medium text-[#6E8077]">/{matchesPlayed}</span>
            </div>
          </div>

          <div className="bg-[#0D1814] border border-[#243930] rounded-xl px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[#A1B0A8] font-semibold">
              Best Sweep
            </div>
            <div className="font-mono-num text-2xl font-extrabold text-[#F7F2E7] mt-1">
              {biggestLoot}
            </div>
          </div>

          <div className="bg-[#0D1814] border border-[#243930] rounded-xl px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-[#A1B0A8] font-semibold">
              Village Finds
            </div>
            <div className="font-mono-num text-2xl font-extrabold text-[#34D399] mt-1">
              {villageCollected}
            </div>
          </div>
        </div>
      </div>

      {/* Filter Tabs + Search Input */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="club-panel inline-flex flex-wrap items-center gap-1 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              filter === 'all'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            All ({MATCHBOX_BRANDS.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('Common')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              filter === 'Common'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Common ({commonBrandsCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('Rare')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              filter === 'Rare'
                ? 'bg-[#F59E0B] text-[#0A1310] font-bold'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Rare ({rareBrandsCount})
          </button>
          <button
            type="button"
            onClick={() => setFilter('missing')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              filter === 'missing'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Missing ({missingBrandsCount})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-[#A1B0A8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search brand name..."
            className="w-full min-h-[42px] bg-[#111E19] border border-[#243930] rounded-xl pl-9 pr-8 py-2 text-sm text-[#F7F2E7] placeholder:text-[#6E8077] focus:outline-none focus:border-[#F59E0B]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A1B0A8] hover:text-[#F7F2E7] cursor-pointer"
              aria-label="Clear Search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* All 21 Real Matchbox Cards Gallery */}
      {filteredBrands.length === 0 ? (
        <div className="club-panel rounded-2xl p-10 text-center space-y-2">
          <div className="text-base font-display font-bold text-[#F7F2E7]">
            No matching cards found
          </div>
          <p className="text-xs text-[#A1B0A8]">
            Try clearing your search filter or hunt for missing matchbox brands in the 3D Village.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {filteredBrands.map((brand) => {
            const count = inventory[brand.id] || 0;
            return (
              <button
                key={brand.id}
                type="button"
                onClick={() => setSelectedBrand(brand)}
                className="club-panel hover:border-[#F59E0B]/55 rounded-2xl p-5 flex flex-col items-center text-center space-y-3.5 shadow-sm transition-colors cursor-pointer group"
              >
                <MatchboxCard
                  brand={brand.id}
                  size="md"
                  className={
                    count === 0
                      ? 'opacity-35 grayscale'
                      : 'group-hover:-translate-y-1 transition-transform'
                  }
                />
                <div className="w-full">
                  <div className="font-display font-bold text-base text-[#F7F2E7] truncate">
                    {brand.name}
                  </div>
                  <div className="text-xs text-[#A1B0A8] mt-1 flex items-center justify-center gap-1.5">
                    <span
                      className={
                        brand.rarity === 'Rare' ? 'text-[#F59E0B] font-semibold' : ''
                      }
                    >
                      {brand.rarity}
                    </span>
                    <span aria-hidden="true" className="text-[#2E483D]">·</span>
                    <span className="font-mono-num font-bold text-[#FDE68A]">
                      {count} owned
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Card Detail Modal */}
      {selectedBrand && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4"
          onClick={() => setSelectedBrand(null)}
        >
          <div
            className="w-full max-w-sm club-panel border border-[#2E483D] rounded-2xl p-6 space-y-5 shadow-2xl text-center relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setSelectedBrand(null)}
              className="absolute top-4 right-4 p-1.5 rounded-lg bg-[#162620] text-[#A1B0A8] hover:text-[#F7F2E7] cursor-pointer"
              aria-label="Close Card Details"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="pt-2 flex justify-center">
              <div className="felt-table border-[4px] border-[#3B2216] rounded-2xl px-8 py-6 flex items-center justify-center">
                <MatchboxCard
                  brand={selectedBrand.id}
                  size="lg"
                  className={(inventory[selectedBrand.id] || 0) === 0 ? 'opacity-45 grayscale' : ''}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-xl font-display font-bold text-[#F7F2E7]">
                {selectedBrand.name}
              </h2>
              <p className="text-xs text-[#FDE68A] font-medium">
                {selectedBrand.label}
              </p>
              <p className="text-xs text-[#A1B0A8] pt-1">
                {selectedBrand.tagline}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs pt-1">
              <div className="bg-[#0D1814] border border-[#243930] rounded-xl p-3">
                <div className="text-[#A1B0A8]">Rarity</div>
                <div className={`font-bold mt-0.5 ${selectedBrand.rarity === 'Rare' ? 'text-[#F59E0B]' : 'text-[#F7F2E7]'}`}>
                  {selectedBrand.rarity}
                </div>
              </div>
              <div className="bg-[#0D1814] border border-[#243930] rounded-xl p-3">
                <div className="text-[#A1B0A8]">Owned in Stack</div>
                <div className="font-mono-num font-bold text-[#34D399] mt-0.5">
                  {inventory[selectedBrand.id] || 0} Cards
                </div>
              </div>
            </div>

            {(inventory[selectedBrand.id] || 0) === 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectedBrand(null);
                  onOpenVillage();
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Trees className="w-4 h-4 text-[#FDE68A]" />
                <span>Find This Card in Village</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

