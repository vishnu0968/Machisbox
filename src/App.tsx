import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Gamepad2,
  LayoutGrid,
  Trees,
  Trophy,
  UserPlus,
  Volume2,
  VolumeX,
  Wifi,
  X,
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
  acceptFriendRequest,
  type FriendshipItem,
  removeFriendship,
  respondToRoomInvite,
  type RoomInviteItem,
  sendFriendRequest,
  subscribeFriendships,
  subscribeIncomingRoomInvites,
} from './services/friendService';
import {
  CardInventory,
  countInventory,
  MatchboxBrandId,
} from './shared/matchbox';
import { TashTable } from './components/TashTable';
import { preloadAllMatchboxCards } from './components/MatchboxCard';
import { CollectionView } from './components/CollectionView';
import { LeaderboardView } from './components/LeaderboardView';

const VillageSearch3D = React.lazy(() =>
  import('./components/VillageSearch3D').then((m) => ({ default: m.VillageSearch3D })),
);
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

  const [friendships, setFriendships] = useState<FriendshipItem[]>([]);
  const [incomingInvites, setIncomingInvites] = useState<RoomInviteItem[]>([]);
  const [inviteJoinRequest, setInviteJoinRequest] = useState<{ code: string; ts: number } | null>(
    null,
  );
  const [socialBusyId, setSocialBusyId] = useState<string | null>(null);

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

  // Preload & decode all 21 matchbox card images + sync persistent Player ID with Firestore
  useEffect(() => {
    preloadAllMatchboxCards();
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
    if (onlineMatchActive || view !== 'leaderboard') {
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
  }, [onlineMatchActive, view]);

  // Live subscriptions for Friendships (accepted + incoming/outgoing requests) and Room Invites
  useEffect(() => {
    if (!profile.uid) return;
    const unsubFriends = subscribeFriendships(profile.uid, setFriendships, () => undefined);
    const unsubInvites = subscribeIncomingRoomInvites(
      profile.uid,
      setIncomingInvites,
      () => undefined,
    );
    return () => {
      unsubFriends();
      unsubInvites();
    };
  }, [profile.uid]);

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
      const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!cleaned) return;
      commitProfileUpdate((prev) => ({ ...prev, displayName: cleaned }), true);
    },
    [commitProfileUpdate],
  );

  const handleSendFriendRequest = useCallback(
    async (targetUid: string, targetName: string) => {
      setSocialBusyId(targetUid);
      try {
        await sendFriendRequest({
          fromUid: profile.uid,
          fromName: profile.displayName,
          toUid: targetUid,
          toName: targetName,
        });
      } finally {
        setSocialBusyId(null);
      }
    },
    [profile.uid, profile.displayName],
  );

  const handleAcceptFriend = useCallback(
    async (pairId: string) => {
      setSocialBusyId(pairId);
      try {
        await acceptFriendRequest(pairId, profile.uid, profile.displayName);
      } finally {
        setSocialBusyId(null);
      }
    },
    [profile.uid, profile.displayName],
  );

  const handleRemoveFriend = useCallback(async (pairId: string) => {
    setSocialBusyId(pairId);
    try {
      await removeFriendship(pairId);
    } finally {
      setSocialBusyId(null);
    }
  }, []);

  const handleJoinFromInvite = useCallback(
    async (invite: RoomInviteItem) => {
      setSocialBusyId(invite.id);
      try {
        await respondToRoomInvite(invite.id, 'accepted');
      } catch {
        // still allow joining even if invite status write fails
      } finally {
        setSocialBusyId(null);
      }
      setInviteJoinRequest({ code: invite.roomCode, ts: Date.now() });
      setView('table');
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [],
  );

  const handleDeclineInvite = useCallback(async (inviteId: string) => {
    setSocialBusyId(inviteId);
    try {
      await respondToRoomInvite(inviteId, 'declined');
    } finally {
      setSocialBusyId(null);
    }
  }, []);

  const incomingFriendRequests = useMemo(
    () => friendships.filter((f) => f.isIncoming),
    [friendships],
  );
  const totalCards = useMemo(() => countInventory(profile.inventory), [profile.inventory]);

  return (
    <div className="min-h-dvh w-full max-w-full overflow-x-hidden club-backdrop text-[#F7F2E7] flex flex-col">
      {/* Unified Top Bar: 3-Zone Desktop Contract + Compact 48px Mobile Header */}
      <header className="h-12 md:h-16 border-b border-[#243930] bg-[#0D1814]/92 backdrop-blur-md px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 md:gap-8 sticky top-0 z-30">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => navigateTo('table')}
          className="text-base md:text-xl font-display font-extrabold tracking-tight text-[#F7F2E7] hover:text-[#FDE68A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Matchbox Deck
        </button>

        {/* Zone 2: Clean Single-Line Text Navigation (Desktop) */}
        <nav aria-label="Primary Navigation" className="hidden md:flex items-center gap-7 h-full">
          <button
            type="button"
            onClick={() => navigateTo('table')}
            className={`relative h-full px-1 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'table'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            <span>Play</span>
            {incomingFriendRequests.length + incomingInvites.length > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#E03E24] text-white text-[10px] font-mono-num font-bold flex items-center justify-center leading-none">
                {incomingFriendRequests.length + incomingInvites.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateTo('village')}
            className={`h-full px-1 text-sm font-semibold flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'village'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            <span>Village</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('collection')}
            className={`h-full px-1 text-sm font-semibold flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'collection'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            <span>Deck</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('leaderboard')}
            className={`h-full px-1 text-sm font-semibold flex items-center border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'leaderboard'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            <span>Ranks</span>
          </button>
        </nav>

        {/* Zone 3: Player Action Cluster */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />

          <button
            type="button"
            onClick={handleToggleMute}
            className="min-h-[36px] min-w-[36px] md:min-h-[40px] md:min-w-[40px] flex items-center justify-center rounded-lg bg-[#162620] border border-[#243930] hover:border-[#39584B] text-[#A1B0A8] hover:text-[#F7F2E7] transition-colors cursor-pointer"
            aria-label={muted ? 'Unmute Sound' : 'Mute Sound'}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => navigateTo('collection')}
            title={`Player ID: ${profile.uid}`}
            className="min-h-[36px] md:min-h-[40px] px-3 py-1.5 rounded-lg bg-[#162620] border border-[#243930] hover:border-[#F59E0B]/60 text-xs font-semibold text-[#F7F2E7] whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 transition-colors"
          >
            <span className="font-mono-num text-[#F59E0B] font-bold">{totalCards}</span>
            <span className="text-[#2E483D]" aria-hidden="true">·</span>
            <span className="text-[#F7F2E7] truncate max-w-[88px] sm:max-w-[120px]">
              {profile.displayName}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      {view === 'village' ? (
        <Suspense
          fallback={
            <div className="flex-1 flex items-center justify-center bg-[#0A1310] text-[#FDE68A] text-sm font-semibold">
              Loading 3D Village...
            </div>
          }
        >
          <VillageSearch3D
            totalCards={totalCards}
            onCollectCard={handleCollectVillageCard}
            onExit={() => navigateTo('table')}
          />
        </Suspense>
      ) : (
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 pb-20 md:pb-10 space-y-5">
          {/* Live Room Invites & Friend Request Alerts */}
          {!onlineMatchActive &&
            (incomingInvites.length > 0 || incomingFriendRequests.length > 0) && (
              <div className="space-y-2.5">
                {incomingInvites.map((invite) => (
                  <div
                    key={invite.id}
                    className="bg-[#152B22] text-[#F7F2E7] border border-[#F59E0B]/55 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md"
                  >
                    <div className="flex items-center gap-3">
                      <Wifi className="w-4 h-4 text-[#F59E0B] shrink-0" />
                      <div className="text-sm">
                        <span className="font-bold text-[#FDE68A]">{invite.fromName}</span> invited you to{' '}
                        <span className="font-semibold text-white">
                          {invite.ruleMode === 'memory' ? 'Memory Guess' : 'Classic Match'}
                        </span>{' '}
                        <span className="font-mono-num text-xs text-[#A1B0A8]">
                          · Room {invite.roomCode}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={socialBusyId === invite.id}
                        onClick={() => void handleJoinFromInvite(invite)}
                        className="min-h-[40px] px-4 py-2 rounded-lg bg-[#F59E0B] hover:bg-[#fbbf24] text-[#0A1310] text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        Accept &amp; Join
                      </button>
                      <button
                        type="button"
                        disabled={socialBusyId === invite.id}
                        onClick={() => void handleDeclineInvite(invite.id)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                        aria-label="Decline Invite"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}

                {incomingFriendRequests.map((req) => (
                  <div
                    key={req.id}
                    className="club-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 text-sm">
                      <UserPlus className="w-4 h-4 text-[#F59E0B] shrink-0" />
                      <span>
                        <span className="font-bold text-[#F7F2E7]">{req.friendName}</span> sent you a friend request
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={socialBusyId === req.id}
                        onClick={() => void handleAcceptFriend(req.id)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803d] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Accept</span>
                      </button>
                      <button
                        type="button"
                        disabled={socialBusyId === req.id}
                        onClick={() => void handleRemoveFriend(req.id)}
                        className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#192B24] hover:bg-[#223830] text-[#A1B0A8] text-xs font-semibold cursor-pointer"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

          {view === 'table' && (
            <TashTable
              playerId={profile.uid}
              playerName={profile.displayName}
              uid={profile.uid}
              inventory={profile.inventory}
              initialCategory={initialJoinCode ? 'online' : 'bots'}
              initialJoinCode={initialJoinCode}
              inviteJoinRequest={inviteJoinRequest}
              friendships={friendships}
              onUpdateName={handleUpdateName}
              onSendFriendRequest={handleSendFriendRequest}
              onAcceptFriendRequest={handleAcceptFriend}
              onRemoveFriendship={handleRemoveFriend}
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
              friendships={friendships}
              onSendFriendRequest={handleSendFriendRequest}
              onAcceptFriendRequest={handleAcceptFriend}
            />
          )}
        </main>
      )}

      {/* Mobile Thumb-Zone Bottom Tab Bar (Hidden on Desktop where Top Nav handles navigation) */}
      <OfflineIndicator />
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-15 bg-[#0D1814]/95 backdrop-blur-md border-t border-[#243930]"
      >
        <div className="max-w-lg mx-auto h-full grid grid-cols-4">
          <button
            type="button"
            onClick={() => navigateTo('table')}
            className={`relative flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'table'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
            }`}
          >
            <Gamepad2 className="w-5 h-5" />
            {(incomingFriendRequests.length + incomingInvites.length) > 0 && (
              <span className="absolute top-1.5 right-[calc(50%-20px)] min-w-[16px] h-4 px-1 rounded-full bg-[#E03E24] text-white text-[10px] font-bold flex items-center justify-center leading-none">
                {incomingFriendRequests.length + incomingInvites.length}
              </span>
            )}
            <span className="text-[11px] font-semibold whitespace-nowrap">Play</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTo('village')}
            className={`flex flex-col items-center justify-center gap-1 border-t-2 transition-colors cursor-pointer ${
              view === 'village'
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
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
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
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
                ? 'border-[#F59E0B] text-[#FDE68A]'
                : 'border-transparent text-[#A1B0A8] hover:text-[#F7F2E7]'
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
