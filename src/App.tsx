import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Gamepad2,
  LayoutGrid,
  Trees,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ensureCloudPlayerProfile,
  loadLocalProfile,
  type PlayerProfile,
  saveLocalProfile,
  subscribeLeaderboard,
  updateCloudPlayerProfile,
} from './services/playerService';
import {
  CardInventory,
  countInventory,
  MatchboxBrandId,
} from './shared/matchbox';
import { TashTable } from './components/TashTable';
import { VillageSearch3D } from './components/VillageSearch3D';
import { CollectionView } from './components/CollectionView';
import { LeaderboardView } from './components/LeaderboardView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ErrorBoundary } from './components/ErrorBoundary';
import { soundEngine } from './utils/sound';

type AppView = 'table' | 'village' | 'collection' | 'leaderboard';

function getRoomCodeFromUrl(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').trim().toUpperCase().slice(0, 8);
  } catch {
    return '';
  }
}

function MainApp() {
  const [view, setView] = useState<AppView>('table');
  const [muted, setMuted] = useState(() => soundEngine.isMuted());
  const [initialJoinCode] = useState(() => getRoomCodeFromUrl());

  const [profile, setProfile] = useState<PlayerProfile>(() => loadLocalProfile());
  const [leaderboard, setLeaderboard] = useState<PlayerProfile[]>([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);
  const [onlineMatchActive, setOnlineMatchActive] = useState(false);

  const cloudSyncTimerRef = useRef<number | null>(null);
  const localDirtyRef = useRef(false);

  const commitProfileUpdate = useCallback(
    (updater: (prev: PlayerProfile) => PlayerProfile, immediateCloud = false) => {
      localDirtyRef.current = true;
      setProfile((prev) => {
        const next = updater(prev);
        const normalized: PlayerProfile = {
          ...next,
          totalCards: countInventory(next.inventory),
        };
        saveLocalProfile(normalized);

        const uid = normalized.uid;
        if (cloudSyncTimerRef.current) {
          window.clearTimeout(cloudSyncTimerRef.current);
        }
        if (immediateCloud) {
          void updateCloudPlayerProfile(uid, normalized).catch((err) => {
            console.error(err);
          });
        } else {
          cloudSyncTimerRef.current = window.setTimeout(() => {
            void updateCloudPlayerProfile(uid, normalized).catch((err) => {
              console.error(err);
            });
          }, 600);
        }
        return normalized;
      });
    },
    [],
  );

  // Auto-register / sync the persistent Player ID with Firestore on initial app launch
  useEffect(() => {
    let cancelled = false;
    const initialLocal = loadLocalProfile();
    void ensureCloudPlayerProfile(initialLocal.uid, initialLocal)
      .then((cloudProfile) => {
        if (cancelled) return;
        if (!localDirtyRef.current) {
          setProfile(cloudProfile);
          saveLocalProfile(cloudProfile);
        }
      })
      .catch((err) => {
        console.error('Player profile cloud sync failed:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (onlineMatchActive) {
      return;
    }
    setLeaderboardLoading(true);
    const unsub = subscribeLeaderboard(
      (list) => {
        setLeaderboard(list);
        setLeaderboardLoading(false);
        setLeaderboardError(null);
      },
      (err) => {
        setLeaderboardLoading(false);
        setLeaderboardError(err.message);
      },
    );
    return () => unsub();
  }, [onlineMatchActive]);

  const navigateTo = useCallback((nextView: AppView) => {
    setView(nextView);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const handleToggleMute = () => {
    const next = !muted;
    soundEngine.setMuted(next);
    setMuted(next);
  };

  const handleSyncInventory = useCallback(
    (nextInv: CardInventory, syncCloud = true) => {
      if (!syncCloud) {
        localDirtyRef.current = true;
        setProfile((prev) => {
          const normalized: PlayerProfile = {
            ...prev,
            inventory: nextInv,
            totalCards: countInventory(nextInv),
          };
          saveLocalProfile(normalized);
          return normalized;
        });
        return;
      }
      commitProfileUpdate((prev) => ({
        ...prev,
        inventory: nextInv,
      }));
    },
    [commitProfileUpdate],
  );

  const handleRecordMatchEnd = useCallback(
    (won: boolean, biggestLoot: number) => {
      commitProfileUpdate(
        (prev) => ({
          ...prev,
          wins: prev.wins + (won ? 1 : 0),
          matchesPlayed: prev.matchesPlayed + 1,
          biggestLoot: Math.max(prev.biggestLoot, biggestLoot),
          winStreak: won ? prev.winStreak + 1 : 0,
        }),
        true,
      );
    },
    [commitProfileUpdate],
  );

  const handleCollectVillageCard = useCallback(
    (brand: MatchboxBrandId) => {
      commitProfileUpdate((prev) => ({
        ...prev,
        inventory: {
          ...prev.inventory,
          [brand]: (prev.inventory[brand] || 0) + 1,
        },
        villageCollected: prev.villageCollected + 1,
      }));
    },
    [commitProfileUpdate],
  );

  const handleUpdateName = useCallback(
    (name: string) => {
      commitProfileUpdate((prev) => ({ ...prev, displayName: name }), true);
    },
    [commitProfileUpdate],
  );

  const totalCards = useMemo(() => countInventory(profile.inventory), [profile.inventory]);

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-hidden bg-[#F6F4EE] text-[#14181F] flex flex-col">
      {/* Compact Game Header (56px) */}
      <header className="h-14 border-b border-[#E4DFD3] bg-white px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
        <button
          type="button"
          onClick={() => navigateTo('table')}
          className="text-lg font-display font-extrabold tracking-tight text-[#14181F] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Matchbox Deck
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />

          <button
            type="button"
            onClick={handleToggleMute}
            className="p-2 rounded-lg bg-[#F6F4EE] hover:bg-[#EAE5D9] text-[#5A6270] hover:text-[#14181F] transition-colors cursor-pointer"
            aria-label={muted ? 'Unmute Sound' : 'Mute Sound'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => navigateTo('collection')}
            title={`Player ID: ${profile.uid}`}
            className="px-3 py-1.5 rounded-lg bg-[#FAF9F5] border border-[#E4DFD3] hover:border-[#C9C1B0] text-xs font-semibold text-[#14181F] whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
          >
            <span className="font-mono-num text-[#0F4A33] font-bold">{totalCards}</span>
            <span className="text-[#5A6270] font-mono-num hidden sm:inline">
              ID: {profile.uid}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {view === 'village' ? (
        <VillageSearch3D
          totalCards={totalCards}
          onCollectCard={handleCollectVillageCard}
          onExit={() => navigateTo('table')}
        />
      ) : (
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-24">
          {view === 'table' && (
            <TashTable
              playerId={profile.uid}
              playerName={profile.displayName}
              uid={profile.uid}
              inventory={profile.inventory}
              initialCategory={initialJoinCode ? 'online' : 'bots'}
              initialJoinCode={initialJoinCode}
              onSyncInventory={handleSyncInventory}
              onRecordMatchEnd={handleRecordMatchEnd}
              onOpenVillage={() => navigateTo('village')}
              onMatchActiveChange={setOnlineMatchActive}
            />
          )}

          {view === 'collection' && (
            <CollectionView
              playerId={profile.uid}
              playerName={profile.displayName}
              inventory={profile.inventory}
              wins={profile.wins}
              matchesPlayed={profile.matchesPlayed}
              biggestLoot={profile.biggestLoot}
              villageCollected={profile.villageCollected}
              onUpdateName={handleUpdateName}
              onOpenVillage={() => navigateTo('village')}
            />
          )}

          {view === 'leaderboard' && (
            <LeaderboardView
              players={leaderboard}
              loading={leaderboardLoading}
              error={leaderboardError}
              currentUid={profile.uid}
              localProfile={profile}
            />
          )}
        </main>
      )}

      {/* Fixed Bottom Navigation Bar (64px) */}
      <OfflineIndicator />
      <nav
        aria-label="Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 h-16 bg-white border-t border-[#E4DFD3]"
      >
        <div className="max-w-2xl mx-auto h-full grid grid-cols-4">
          <button
            type="button"
            onClick={() => navigateTo('table')}
            className={`flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'table'
                ? 'border-[#D9381E] text-[#D9381E]'
                : 'border-transparent text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            <Gamepad2 className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Play</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('village')}
            className={`flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'village'
                ? 'border-[#D9381E] text-[#D9381E]'
                : 'border-transparent text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            <Trees className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Village</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('collection')}
            className={`flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'collection'
                ? 'border-[#D9381E] text-[#D9381E]'
                : 'border-transparent text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Deck</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('leaderboard')}
            className={`flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'leaderboard'
                ? 'border-[#D9381E] text-[#D9381E]'
                : 'border-transparent text-[#5A6270] hover:text-[#14181F]'
            }`}
          >
            <Trophy className="w-5 h-5" />
            <span className="text-[11px] font-semibold whitespace-nowrap">Ranks</span>
          </button>
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}
