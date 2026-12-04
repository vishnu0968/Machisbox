import React, { useMemo, useState } from 'react';
import { Check, Crown, Trophy, UserCheck, UserPlus } from 'lucide-react';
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

  const podiumPlayers = sortedPlayers.slice(0, 3);

  const renderFriendCell = (p: PlayerProfile, isMe: boolean) => {
    if (isMe) {
      return <span className="text-xs text-[#6E8077]">—</span>;
    }
    const rel = friendMap.get(p.uid);
    const isBusy = busyUid === p.uid || (rel && busyUid === rel.id);

    if (rel?.status === 'accepted') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#34D399]">
          <UserCheck className="w-3.5 h-3.5" />
          <span>Friend</span>
        </span>
      );
    }

    if (rel?.isIncoming) {
      return (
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
          className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] text-xs font-bold cursor-pointer transition-colors"
        >
          <Check className="w-3 h-3" />
          <span>Accept</span>
        </button>
      );
    }

    if (rel?.isOutgoing) {
      return <span className="text-xs text-[#A1B0A8] font-medium">Requested</span>;
    }

    return (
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
        className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#162620] hover:bg-[#1E332B] text-[#F7F2E7] text-xs font-semibold border border-[#2C453B] cursor-pointer transition-colors"
      >
        <UserPlus className="w-3 h-3 text-[#F59E0B]" />
        <span>Add</span>
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Sort Tabs */}
      <div className="club-panel rounded-2xl p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#162620] border border-[#2C453B] flex items-center justify-center">
            <Trophy className="w-5 h-5 text-[#F59E0B]" />
          </div>
          <div>
            <h1 className="text-2xl font-display font-bold text-[#F7F2E7]">
              Club Rankings
            </h1>
            <p className="text-xs text-[#A1B0A8] mt-0.5">
              Compete for top deck size, sweep records &amp; wins
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#0D1814] border border-[#243930] rounded-xl">
          <button
            type="button"
            onClick={() => setSortBy('wins')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              sortBy === 'wins'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Most Wins
          </button>
          <button
            type="button"
            onClick={() => setSortBy('totalCards')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              sortBy === 'totalCards'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Largest Deck
          </button>
          <button
            type="button"
            onClick={() => setSortBy('biggestLoot')}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              sortBy === 'biggestLoot'
                ? 'bg-[#E03E24] text-white'
                : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            Best Sweep
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-[#2C1215] border border-[#7F1D1D] text-[#FECACA] text-sm rounded-xl px-4 py-3">
          Unable to load cloud leaderboard right now: {error}
        </div>
      )}

      {/* Top 3 Champions Podium */}
      {!loading && podiumPlayers.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {podiumPlayers.map((p, idx) => {
            const isMe = p.uid === currentUid || p.uid === localProfile.uid;
            const rankNum = idx + 1;
            const borderCls =
              rankNum === 1
                ? 'border-[#F59E0B] bg-[#15251E]'
                : rankNum === 2
                  ? 'border-[#94A3B8]/60 bg-[#111E19]'
                  : 'border-[#D97706]/60 bg-[#111E19]';
            const rankColor =
              rankNum === 1
                ? 'text-[#F59E0B]'
                : rankNum === 2
                  ? 'text-[#CBD5E1]'
                  : 'text-[#FDBA74]';

            return (
              <div
                key={p.uid}
                className={`rounded-2xl border p-5 space-y-4 shadow-md ${borderCls}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Crown className={`w-4 h-4 shrink-0 ${rankColor}`} />
                    <span className={`font-mono-num text-sm font-extrabold ${rankColor}`}>
                      #{rankNum}
                    </span>
                  </div>
                  {renderFriendCell(p, isMe)}
                </div>

                <div>
                  <div className="font-display font-bold text-lg text-[#F7F2E7] truncate">
                    {p.displayName}
                    {isMe && (
                      <span className="ml-1.5 text-xs text-[#F59E0B] font-semibold">
                        (You)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#243930] text-xs">
                  <div>
                    <div className="text-[#A1B0A8]">Wins</div>
                    <div className="font-mono-num font-bold text-[#F7F2E7] text-sm mt-0.5">
                      {p.wins}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A1B0A8]">Deck</div>
                    <div className="font-mono-num font-bold text-[#34D399] text-sm mt-0.5">
                      {p.totalCards}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A1B0A8]">Sweep</div>
                    <div className="font-mono-num font-bold text-[#FDE68A] text-sm mt-0.5">
                      {p.biggestLoot}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full Rankings Table */}
      <div className="club-panel rounded-2xl overflow-hidden shadow-md">
        {loading ? (
          <div className="p-8 text-center text-sm text-[#A1B0A8]">
            Loading rankings...
          </div>
        ) : sortedPlayers.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#A1B0A8]">
            No records yet. Play your first match to claim the top spot!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#243930] bg-[#0D1814] text-xs text-[#A1B0A8]">
                  <th className="py-3.5 px-4 font-semibold">Rank</th>
                  <th className="py-3.5 px-4 font-semibold">Player</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Wins</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Deck Size</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Best Sweep</th>
                  <th className="py-3.5 px-4 font-semibold text-right">Friend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E3129] text-sm">
                {sortedPlayers.map((p, index) => {
                  const isMe = p.uid === currentUid || p.uid === localProfile.uid;
                  return (
                    <tr
                      key={p.uid}
                      className={
                        isMe ? 'bg-[#192D24]' : 'hover:bg-[#15241E] transition-colors'
                      }
                    >
                      <td className="py-3.5 px-4 font-mono-num font-bold text-[#F59E0B]">
                        #{index + 1}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-[#F7F2E7]">
                        {p.displayName}
                        {isMe && (
                          <span className="ml-2 text-xs text-[#F59E0B] font-semibold">
                            (You)
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-[#F7F2E7]">
                        {p.wins}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#34D399] font-bold">
                        {p.totalCards}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-[#CBD5CF]">
                        {p.biggestLoot}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {renderFriendCell(p, isMe)}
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

