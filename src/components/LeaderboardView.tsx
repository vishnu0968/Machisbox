import React, { useMemo, useState } from 'react';
import { Check, Trophy, UserCheck, UserPlus } from 'lucide-react';
import type { PlayerProfile } from '../services/playerService';
import type { FriendshipItem } from '../services/friendService';

interface LeaderboardViewProps {
  players: PlayerProfile[];
  loading: boolean;
  error: string | null;
  currentUid: string;
  localProfile: PlayerProfile;
  friendships: FriendshipItem[];
  onSendFriendRequest: (targetUid: string, targetName: string) => Promise<void>;
  onAcceptFriendRequest: (pairId: string) => Promise<void>;
}

type SortKey = 'wins' | 'totalCards' | 'biggestLoot';

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  players,
  loading,
  error,
  currentUid,
  localProfile,
  friendships,
  onSendFriendRequest,
  onAcceptFriendRequest,
}) => {
  const [sortBy, setSortBy] = useState<SortKey>('wins');
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const friendMap = useMemo(() => {
    const map = new Map<string, FriendshipItem>();
    for (const f of friendships) {
      map.set(f.friendUid, f);
    }
    return map;
  }, [friendships]);

  const sortedPlayers = useMemo(() => {
    const base = [...players];
    const exists = base.some((p) => p.uid === localProfile.uid);
    if (!exists) {
      base.push(localProfile);
    }
    return base.sort((a, b) => {
      if (b[sortBy] !== a[sortBy]) return b[sortBy] - a[sortBy];
      return b.totalCards - a.totalCards;
    });
  }, [players, sortBy, localProfile]);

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
                  <th className="py-3.5 px-4 font-semibold text-right">Friend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0ECE2] text-sm">
                {sortedPlayers.map((p, index) => {
                  const isMe = p.uid === currentUid || p.uid === localProfile.uid;
                  const rel = friendMap.get(p.uid);
                  const isBusy = busyUid === p.uid || (rel && busyUid === rel.id);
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
                      <td className="py-3.5 px-4 text-right">
                        {isMe ? (
                          <span className="text-xs text-[#9CA3AF]">—</span>
                        ) : rel?.status === 'accepted' ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0F4A33]">
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Friend</span>
                          </span>
                        ) : rel?.isIncoming ? (
                          <button
                            type="button"
                            disabled={Boolean(isBusy)}
                            onClick={async () => {
                              setBusyUid(rel.id);
                              try {
                                await onAcceptFriendRequest(rel.id);
                              } finally {
                                setBusyUid(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0F4A33] text-white text-xs font-semibold cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            <span>Accept</span>
                          </button>
                        ) : rel?.isOutgoing ? (
                          <span className="text-xs text-[#5A6270] font-medium">Requested</span>
                        ) : (
                          <button
                            type="button"
                            disabled={Boolean(isBusy)}
                            onClick={async () => {
                              setBusyUid(p.uid);
                              try {
                                await onSendFriendRequest(p.uid, p.displayName);
                              } finally {
                                setBusyUid(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F6F4EE] hover:bg-[#EAE5D9] text-[#14181F] text-xs font-semibold border border-[#E4DFD3] cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3 text-[#D9381E]" />
                            <span>Add</span>
                          </button>
                        )}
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
