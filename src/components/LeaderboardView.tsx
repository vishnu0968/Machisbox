import React, { useMemo, useState } from 'react';
import { Trophy } from 'lucide-react';
import type { PlayerProfile } from '../services/playerService';

interface LeaderboardViewProps {
  players: PlayerProfile[];
  loading: boolean;
  error: string | null;
  currentUid: string | null;
  localProfile: PlayerProfile;
  isSignedIn: boolean;
  onSignIn: () => void;
}

type SortKey = 'wins' | 'totalCards' | 'biggestLoot';

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  players,
  loading,
  error,
  currentUid,
  localProfile,
  isSignedIn,
  onSignIn,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('wins');

  const sortedPlayers = useMemo(() => {
    const base = [...players];
    if (!isSignedIn) {
      const exists = base.some((p) => p.uid === localProfile.uid);
      if (!exists) base.push(localProfile);
    }
    return base.sort((a, b) => {
      if (b[sortBy] !== a[sortBy]) return b[sortBy] - a[sortBy];
      return b.totalCards - a.totalCards;
    });
  }, [players, sortBy, isSignedIn, localProfile]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E4DFD3] rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2.5">
            <Trophy className="w-5 h-5 text-[#D97706]" />
            <h1 className="text-2xl font-display font-bold text-[#14181F]">
              Leaderboard
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F6F4EE] border border-[#E4DFD3] rounded-xl">
          <button
            type="button"
            onClick={() => setSortBy('wins')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              sortBy === 'wins'
                ? 'bg-[#D9381E] text-white'
                : 'text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            Most Wins
          </button>
          <button
            type="button"
            onClick={() => setSortBy('totalCards')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              sortBy === 'totalCards'
                ? 'bg-[#D9381E] text-white'
                : 'text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            Largest Deck
          </button>
          <button
            type="button"
            onClick={() => setSortBy('biggestLoot')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              sortBy === 'biggestLoot'
                ? 'bg-[#D9381E] text-white'
                : 'text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            Best Sweep
          </button>
        </div>
      </div>

      {!isSignedIn && (
        <div className="bg-white border border-[#E4DFD3] rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <p className="text-sm text-[#374151]">
            Sign in with Google to save your deck and rank globally.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 rounded-lg bg-[#D9381E] hover:bg-[#be2e17] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            Sign In with Google
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-3">
          Unable to load cloud leaderboard right now: {error}
        </div>
      )}

      <div className="bg-white border border-[#E4DFD3] rounded-2xl overflow-hidden shadow-xs">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#5A6270]">
            Loading rankings...
          </div>
        ) : sortedPlayers.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#5A6270]">
            No records yet. Play your first match to claim the top spot!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4DFD3] bg-[#FAF9F5] text-xs text-[#5A6270]">
                  <th className="py-3.5 px-4 font-semibold">Rank</th>
                  <th className="py-3.5 px-4 font-semibold">Player</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Wins</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Deck Size</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Best Sweep</th>
                  <th className="py-3.5 px-4 font-semibold text-right hidden sm:table-cell">
                    Village Finds
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0ECE2] text-sm">
                {sortedPlayers.map((p, index) => {
                  const isMe = p.uid === currentUid || (!isSignedIn && p.uid === localProfile.uid);
                  return (
                    <tr
                      key={p.uid}
                      className={isMe ? 'bg-[#FFF8EB]' : 'hover:bg-[#FAF9F5]'}
                    >
                      <td className="py-3.5 px-4 font-mono-num font-bold text-[#D97706]">
                        #{index + 1}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-[#14181F]">
                        {p.displayName}
                        {isMe && (
                          <span className="ml-2 text-xs text-[#D9381E] font-medium">
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-[#14181F]">
                        {p.wins}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#0F4A33] font-bold">
                        {p.totalCards}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#5A6270]">
                        {p.biggestLoot}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#5A6270] hidden sm:table-cell">
                        {p.villageCollected}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
