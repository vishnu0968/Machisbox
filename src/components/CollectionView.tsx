import React, { useState } from 'react';
import { Check, Copy, Pencil, Trees } from 'lucide-react';
import {
  CardInventory,
  countInventory,
  MATCHBOX_BRANDS,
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

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <div className="bg-white border border-[#E4DFD3] rounded-2xl p-6 sm:p-8 flex flex-wrap items-center justify-between gap-6 shadow-xs">
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            {editing ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={24}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  className="bg-[#F6F4EE] border border-[#D9381E] rounded-lg px-3 py-1.5 text-base font-display font-bold text-[#14181F] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSave}
                  className="p-2 rounded-lg bg-[#D9381E] text-white cursor-pointer"
                  aria-label="Save Name"
                >
                  <Check className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <>
                <h1 className="text-2xl sm:text-3xl font-display font-bold text-[#14181F]">
                  {playerName}&apos;s Collection
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(playerName);
                    setEditing(true);
                  }}
                  className="p-1.5 rounded-md text-[#5A6270] hover:text-[#14181F] hover:bg-[#F6F4EE] cursor-pointer"
                  aria-label="Edit Player Name"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm text-[#5A6270] font-mono-num">
            <span className="font-semibold text-[#14181F]">Total Cards: {total}</span>
            <span aria-hidden="true">·</span>
            <span>Wins: {wins}/{matchesPlayed}</span>
            <span aria-hidden="true">·</span>
            <span>Best Sweep: {biggestLoot}</span>
            <span aria-hidden="true">·</span>
            <span>Village Finds: {villageCollected}</span>
          </div>

          <div className="pt-1 flex items-center gap-2">
            <span className="text-xs font-mono-num text-[#5A6270] bg-[#FAF9F5] border border-[#E4DFD3] rounded-md px-2.5 py-1">
              Player ID: <span className="font-semibold text-[#0F4A33]">{playerId}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleCopyId()}
              className="p-1.5 rounded-md bg-[#FAF9F5] border border-[#E4DFD3] hover:border-[#C9C1B0] text-[#5A6270] hover:text-[#14181F] transition-colors cursor-pointer"
              aria-label="Copy Player ID"
            >
              {copiedId ? (
                <Check className="w-3.5 h-3.5 text-[#0F4A33]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenVillage}
          className="px-5 py-2.5 rounded-xl bg-[#0F4A33] hover:bg-[#0c3c29] text-white font-display font-bold text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Trees className="w-4 h-4 text-[#F59E0B]" />
          <span>Explore 3D Village</span>
        </button>
      </div>

      {/* All 21 Real Matchbox Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {MATCHBOX_BRANDS.map((brand) => {
          const count = inventory[brand.id] || 0;
          return (
            <div
              key={brand.id}
              className="bg-white border border-[#E4DFD3] rounded-2xl p-5 flex flex-col items-center text-center space-y-3.5 shadow-xs"
            >
              <MatchboxCard
                brand={brand.id}
                size="md"
                className={count === 0 ? 'opacity-40 grayscale' : ''}
              />
              <div>
                <div className="font-display font-bold text-base text-[#14181F]">
                  {brand.name}
                </div>
                <div className="text-xs text-[#5A6270] mt-0.5 flex items-center justify-center gap-1.5">
                  <span
                    className={
                      brand.rarity === 'Rare' ? 'text-[#B45309] font-semibold' : ''
                    }
                  >
                    {brand.rarity}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono-num font-bold text-[#0F4A33]">
                    {count} owned
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
