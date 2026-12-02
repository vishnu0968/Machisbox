import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  HelpCircle,
  LogOut,
  Pencil,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Trees,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import {
  BRAND_MAP,
  CardInventory,
  countInventory,
  createCustomCountInventory,
  deckToInventory,
  inventoryToShuffledDeck,
  MATCHBOX_BRANDS,
  MatchboxBrandId,
  MemoryBoardCard,
  MemoryGameState,
  PlayedCardEntry,
  PublicRoomState,
  RuleMode,
  shuffleArray,
} from '../shared/matchbox';
import {
  advanceOnlineMemoryTurn,
  askOnlineMemoryCard,
  createOnlineRoom,
  guessOnlineMemoryCard,
  hideOnlineMemoryCards,
  joinOnlineRoom,
  leaveOnlineRoom,
  playOnlineCard,
  setOnlineCardsPerPlayer,
  setOnlineRuleMode,
  startOnlineMatch,
  subscribeOnlineRoom,
  syncOnlineInventory,
  updateOnlineLobbyName,
} from '../services/roomService';
import {
  type FriendshipItem,
  sendFriendRequestByPlayerId,
  sendRoomInvite,
  subscribeSentRoomInvites,
} from '../services/friendService';
import { MatchboxCard } from './MatchboxCard';
import { soundEngine } from '../utils/sound';

export type PlayCategory = 'bots' | 'local' | 'online';

interface LocalSeat {
  id: string;
  name: string;
  isBot: boolean;
  deck: MatchboxBrandId[];
}

interface MatchRevealState {
  brand: MatchboxBrandId;
  matchedByName: string;
  previousCardByName?: string;
  lootedCount: number;
  wonGame: boolean;
}

interface FlyingCardState {
  uid: string;
  side: 'bottom' | 'top';
}

interface SweepVisualState {
  id: string;
  cards: PlayedCardEntry[];
  throwTopCardUid: string | null;
  throwFrom: 'bottom' | 'top';
  sweepTo: 'bottom' | 'top';
  winnerName: string;
  brand: MatchboxBrandId;
  lootCount: number;
  phase: 'throw' | 'hold' | 'sweep';
}

interface TashTableProps {
  playerId: string;
  playerName: string;
  uid: string;
  inventory: CardInventory;
  initialCategory?: PlayCategory;
  initialJoinCode?: string;
  inviteJoinRequest?: { code: string; ts: number } | null;
  friendships: FriendshipItem[];
  onUpdateName: (name: string) => void;
  onSendFriendRequest: (targetUid: string, targetName: string) => Promise<void>;
  onAcceptFriendRequest: (pairId: string) => Promise<void>;
  onRemoveFriendship: (pairId: string) => Promise<void>;
  onSyncInventory: (nextInv: CardInventory, syncCloud?: boolean) => void;
  onRecordMatchEnd: (won: boolean, biggestLoot: number) => void;
  onOpenVillage: () => void;
  onMatchActiveChange?: (active: boolean) => void;
}

const BOT_NAMES = ['Arthur', 'Leo', 'Maya'];

export const TashTable: React.FC<TashTableProps> = ({
  playerId,
  playerName,
  uid,
  inventory,
  initialCategory = 'bots',
  initialJoinCode = '',
  inviteJoinRequest = null,
  friendships,
  onUpdateName,
  onSendFriendRequest,
  onAcceptFriendRequest,
  onRemoveFriendship,
  onSyncInventory,
  onRecordMatchEnd,
  onOpenVillage,
  onMatchActiveChange,
}) => {
  const totalMyCards = useMemo(() => countInventory(inventory), [inventory]);

  const [category, setCategory] = useState<PlayCategory>(
    initialJoinCode ? 'online' : initialCategory,
  );
  const [ruleMode, setRuleMode] = useState<RuleMode>('classic');
  const [memoryCardsPerPlayer, setMemoryCardsPerPlayer] = useState<number>(15);
  const [botCount, setBotCount] = useState<1 | 3>(1);
  const [localPlayerCount, setLocalPlayerCount] = useState<2 | 3 | 4>(2);
  const [friendStartCards, setFriendStartCards] = useState<number>(33);
  const [friendNames, setFriendNames] = useState<string[]>([
    'Player 2',
    'Player 3',
    'Player 4',
  ]);

  // Inline player name editing
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(playerName);

  // Local / Bots match state
  const [localStatus, setLocalStatus] = useState<'setup' | 'playing' | 'finished'>('setup');
  const [seats, setSeats] = useState<LocalSeat[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [centerPile, setCenterPile] = useState<PlayedCardEntry[]>([]);
  const [localMemory, setLocalMemory] = useState<MemoryGameState | null>(null);
  const [memoryCountdownSecs, setMemoryCountdownSecs] = useState<number>(0);
  const [localMatchReveal, setLocalMatchReveal] = useState<MatchRevealState | null>(null);
  const [localBotPause, setLocalBotPause] = useState(false);
  const [localFlyingCard, setLocalFlyingCard] = useState<FlyingCardState | null>(null);
  const [localSweep, setLocalSweep] = useState<SweepVisualState | null>(null);
  const [banner, setBanner] = useState<{
    type: 'play' | 'match' | 'penalty' | 'win' | 'info';
    text: string;
  } | null>(null);
  const [localWinner, setLocalWinner] = useState<{ id: string; name: string } | null>(null);
  const biggestLootThisMatchRef = useRef(0);
  const matchResultRecordedRef = useRef(false);
  const localRevealTimerRef = useRef<number | null>(null);
  const localFlyTimerRef = useRef<number | null>(null);
  const localSweepTimersRef = useRef<number[]>([]);

  // Online Firestore room state
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('matchbox_active_room');
    } catch {
      return null;
    }
  });
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState(initialJoinCode.toUpperCase());
  const [onlineRoom, setOnlineRoom] = useState<PublicRoomState | null>(null);
  const [onlineTopCard, setOnlineTopCard] = useState<MatchboxBrandId | null>(null);
  const [onlineMatchReveal, setOnlineMatchReveal] = useState<MatchRevealState | null>(null);
  const [onlineFlyingCard, setOnlineFlyingCard] = useState<FlyingCardState | null>(null);
  const [onlineSweep, setOnlineSweep] = useState<SweepVisualState | null>(null);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const onlineRecordedRef = useRef(false);
  const onlineBiggestLootRef = useRef(0);
  const optimisticThrowAtRef = useRef(0);
  const moveLockRef = useRef(false);
  const onlineRevealTimerRef = useRef<number | null>(null);
  const onlineFlyTimerRef = useRef<number | null>(null);
  const onlineSweepTimersRef = useRef<number[]>([]);
  const onlinePrevPileRef = useRef<PlayedCardEntry[]>([]);
  const onlineLastHandledSweepTsRef = useRef<number>(0);

  // Friends & Invites local UI states
  const [invitedFriendUids, setInvitedFriendUids] = useState<Set<string>>(new Set());
  const [friendActionBusy, setFriendActionBusy] = useState<string | null>(null);
  const [friendIdInput, setFriendIdInput] = useState('');
  const [friendStatusMsg, setFriendStatusMsg] = useState<string | null>(null);

  const onSyncRef = useRef(onSyncInventory);
  onSyncRef.current = onSyncInventory;
  const onRecordRef = useRef(onRecordMatchEnd);
  onRecordRef.current = onRecordMatchEnd;

  const friendMap = useMemo(() => {
    const map = new Map<string, FriendshipItem>();
    for (const f of friendships) {
      map.set(f.friendUid, f);
    }
    return map;
  }, [friendships]);

  const acceptedFriends = useMemo(
    () => friendships.filter((f) => f.status === 'accepted'),
    [friendships],
  );
  const incomingFriendRequests = useMemo(
    () => friendships.filter((f) => f.isIncoming),
    [friendships],
  );

  useEffect(() => {
    const isActive = category === 'online' && onlineRoom?.status === 'playing';
    onMatchActiveChange?.(isActive);
    return () => {
      onMatchActiveChange?.(false);
    };
  }, [category, onlineRoom?.status, onMatchActiveChange]);

  const clearLocalAnimTimers = useCallback(() => {
    if (localRevealTimerRef.current !== null) {
      window.clearTimeout(localRevealTimerRef.current);
      localRevealTimerRef.current = null;
    }
    if (localFlyTimerRef.current !== null) {
      window.clearTimeout(localFlyTimerRef.current);
      localFlyTimerRef.current = null;
    }
    for (const t of localSweepTimersRef.current) window.clearTimeout(t);
    localSweepTimersRef.current = [];
  }, []);

  const clearOnlineAnimTimers = useCallback(() => {
    if (onlineRevealTimerRef.current !== null) {
      window.clearTimeout(onlineRevealTimerRef.current);
      onlineRevealTimerRef.current = null;
    }
    if (onlineFlyTimerRef.current !== null) {
      window.clearTimeout(onlineFlyTimerRef.current);
      onlineFlyTimerRef.current = null;
    }
    for (const t of onlineSweepTimersRef.current) window.clearTimeout(t);
    onlineSweepTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearLocalAnimTimers();
      clearOnlineAnimTimers();
    };
  }, [clearLocalAnimTimers, clearOnlineAnimTimers]);

  const triggerLocalFly = useCallback((uidVal: string, side: 'bottom' | 'top') => {
    if (localFlyTimerRef.current !== null) {
      window.clearTimeout(localFlyTimerRef.current);
    }
    setLocalFlyingCard({ uid: uidVal, side });
    localFlyTimerRef.current = window.setTimeout(() => {
      setLocalFlyingCard(null);
    }, 280);
  }, []);

  const triggerOnlineFly = useCallback((uidVal: string, side: 'bottom' | 'top') => {
    if (onlineFlyTimerRef.current !== null) {
      window.clearTimeout(onlineFlyTimerRef.current);
    }
    setOnlineFlyingCard({ uid: uidVal, side });
    onlineFlyTimerRef.current = window.setTimeout(() => {
      setOnlineFlyingCard(null);
    }, 280);
  }, []);

  const startLocalSweep = useCallback(
    (
      sweep: Omit<SweepVisualState, 'phase'>,
      wonGame: boolean,
      revealAfter: MatchRevealState | null,
    ) => {
      clearLocalAnimTimers();
      setLocalFlyingCard(null);
      setLocalMatchReveal(null);
      setLocalBotPause(true);

      const hasThrow = Boolean(sweep.throwTopCardUid);
      const holdStartMs = hasThrow ? 260 : 0;
      const sweepStartMs = hasThrow ? 760 : 280;
      const doneMs = sweepStartMs + 430;

      setLocalSweep({ ...sweep, phase: hasThrow ? 'throw' : 'hold' });

      if (hasThrow) {
        localSweepTimersRef.current.push(
          window.setTimeout(() => {
            setLocalSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'hold' } : prev));
          }, holdStartMs),
        );
      }

      localSweepTimersRef.current.push(
        window.setTimeout(() => {
          setLocalSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'sweep' } : prev));
        }, sweepStartMs),
      );

      localSweepTimersRef.current.push(
        window.setTimeout(() => {
          setLocalSweep(null);
          setLocalBotPause(false);
          if (wonGame && revealAfter) {
            setLocalMatchReveal(revealAfter);
          }
        }, doneMs),
      );
    },
    [clearLocalAnimTimers],
  );

  const startOnlineSweep = useCallback(
    (
      sweep: Omit<SweepVisualState, 'phase'>,
      wonGame: boolean,
      revealAfter: MatchRevealState | null,
    ) => {
      clearOnlineAnimTimers();
      setOnlineFlyingCard(null);
      setOnlineMatchReveal(null);

      const hasThrow = Boolean(sweep.throwTopCardUid);
      const holdStartMs = hasThrow ? 260 : 0;
      const sweepStartMs = hasThrow ? 760 : 280;
      const doneMs = sweepStartMs + 430;

      setOnlineSweep({ ...sweep, phase: hasThrow ? 'throw' : 'hold' });

      if (hasThrow) {
        onlineSweepTimersRef.current.push(
          window.setTimeout(() => {
            setOnlineSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'hold' } : prev));
          }, holdStartMs),
        );
      }

      onlineSweepTimersRef.current.push(
        window.setTimeout(() => {
          setOnlineSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'sweep' } : prev));
        }, sweepStartMs),
      );

      onlineSweepTimersRef.current.push(
        window.setTimeout(() => {
          setOnlineSweep(null);
          if (wonGame && revealAfter) {
            setOnlineMatchReveal(revealAfter);
          }
        }, doneMs),
      );
    },
    [clearOnlineAnimTimers],
  );

  const saveEditedName = () => {
    const cleaned = draftName.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (cleaned) {
      onUpdateName(cleaned);
      if (onlineRoom?.code && onlineRoom.status === 'lobby' && uid) {
        void updateOnlineLobbyName(onlineRoom.code, uid, cleaned).catch(() => undefined);
      }
    } else {
      setDraftName(playerName);
    }
    setEditingName(false);
  };

  const onlineReady = Boolean(uid);

  const handleOnlineAction = useCallback(async (action: () => Promise<void>) => {
    setOnlineError(null);
    setOnlineBusy(true);
    try {
      await action();
    } catch (err) {
      setOnlineError(err instanceof Error ? err.message : 'Action failed. Please try again.');
    } finally {
      setOnlineBusy(false);
    }
  }, []);

  // Auto-join room when user clicks "Accept & Join" on an incoming friend room invite
  useEffect(() => {
    if (!inviteJoinRequest || !uid) return;
    setCategory('online');
    setJoinCodeInput(inviteJoinRequest.code);
    void handleOnlineAction(async () => {
      const code = await joinOnlineRoom({
        code: inviteJoinRequest.code,
        uid,
        playerName,
        inventory,
      });
      try {
        sessionStorage.setItem('matchbox_active_room', code);
      } catch {
        // ignore
      }
      setActiveRoomCode(code);
    });
  }, [inviteJoinRequest, uid, playerName, inventory, handleOnlineAction]);

  // Subscribe to sent invites while inside an online room lobby
  useEffect(() => {
    if (!onlineRoom?.code || onlineRoom.status !== 'lobby') {
      setInvitedFriendUids(new Set());
      return;
    }
    return subscribeSentRoomInvites(onlineRoom.code, setInvitedFriendUids);
  }, [onlineRoom?.code, onlineRoom?.status]);

  const handleOnlinePlayMove = useCallback(() => {
    if (!uid || !onlineRoom || onlineRoom.status !== 'playing') return;
    if (onlineRoom.ruleMode !== 'classic') return;
    const currentTurnPlayer = onlineRoom.players[onlineRoom.currentTurnIndex];
    if (!currentTurnPlayer || currentTurnPlayer.id !== uid) return;
    if (currentTurnPlayer.cardCount <= 0 || moveLockRef.current) return;

    moveLockRef.current = true;
    window.setTimeout(() => {
      moveLockRef.current = false;
    }, 90);

    setOnlineError(null);
    const cardBrand = onlineTopCard;
    if (cardBrand) {
      const prevPile = onlineRoom.centerPile;
      const prevTop = prevPile.length > 0 ? prevPile[prevPile.length - 1] : null;
      const isClassicMatch = prevTop !== null && prevTop.brand === cardBrand;

      const optUid = `opt_${Date.now()}`;
      const me = onlineRoom.players[onlineRoom.currentTurnIndex];
      const optimisticEntry: PlayedCardEntry = {
        uid: optUid,
        brand: cardBrand,
        playedById: uid,
        playedByName: me?.name || playerName,
        rotation: 0,
        offsetX: 0,
        offsetY: 0,
      };

      optimisticThrowAtRef.current = Date.now();
      if (isClassicMatch) {
        soundEngine.playMatchSweep();
        onlineLastHandledSweepTsRef.current = Date.now();
        const combined = [...prevPile, optimisticEntry].slice(-18);
        const anyoneElseAlive = onlineRoom.players.some(
          (p, idx) => idx !== onlineRoom.currentTurnIndex && p.cardCount > 0,
        );
        const wonGame = !anyoneElseAlive;
        startOnlineSweep(
          {
            id: optUid,
            cards: combined,
            throwTopCardUid: optUid,
            throwFrom: 'bottom',
            sweepTo: 'bottom',
            winnerName: me?.name || playerName,
            brand: cardBrand,
            lootCount: prevPile.length + 1,
          },
          wonGame,
          wonGame
            ? {
                brand: cardBrand,
                matchedByName: me?.name || playerName,
                previousCardByName: prevTop.playedByName,
                lootedCount: prevPile.length + 1,
                wonGame: true,
              }
            : null,
        );
      } else {
        soundEngine.playCardSlap();
        triggerOnlineFly(optUid, 'bottom');
        if (onlineMatchReveal && !onlineMatchReveal.wonGame) {
          setOnlineMatchReveal(null);
        }
      }

      setOnlineRoom((prev) => {
        if (!prev || prev.status !== 'playing') return prev;
        if (prev.players[prev.currentTurnIndex]?.id !== uid) return prev;
        const currMe = prev.players[prev.currentTurnIndex];
        if (!currMe || currMe.cardCount <= 0) return prev;

        const nextPlayers = prev.players.map((p, idx) =>
          idx === prev.currentTurnIndex ? { ...p, cardCount: Math.max(0, p.cardCount - 1) } : p,
        );
        const nextPile = [...prev.centerPile, optimisticEntry].slice(-18);

        if (isClassicMatch) {
          onlinePrevPileRef.current = [];
          return {
            ...prev,
            players: nextPlayers.map((p, idx) =>
              idx === prev.currentTurnIndex ? { ...p, cardCount: p.cardCount + nextPile.length } : p,
            ),
            centerPile: [],
          };
        }

        onlinePrevPileRef.current = nextPile;
        let nextTurn = prev.currentTurnIndex;
        for (let offset = 1; offset <= nextPlayers.length; offset++) {
          const cand = (prev.currentTurnIndex + offset) % nextPlayers.length;
          if (nextPlayers[cand].cardCount > 0) {
            nextTurn = cand;
            break;
          }
        }

        return {
          ...prev,
          players: nextPlayers,
          currentTurnIndex: nextTurn,
          centerPile: nextPile,
        };
      });
    }

    void playOnlineCard(onlineRoom.code, uid).catch((err) => {
      setOnlineError(err instanceof Error ? err.message : 'Move failed. Please try again.');
    });
  }, [
    uid,
    onlineRoom,
    onlineTopCard,
    playerName,
    onlineMatchReveal,
    startOnlineSweep,
    triggerOnlineFly,
  ]);

  useEffect(() => {
    if (category !== 'online' || !uid || !activeRoomCode) {
      if (!activeRoomCode || !uid) {
        setOnlineRoom(null);
        onlinePrevPileRef.current = [];
      }
      return;
    }

    const unsub = subscribeOnlineRoom(
      activeRoomCode,
      uid,
      (result) => {
        if (!result) {
          setOnlineRoom(null);
          setActiveRoomCode(null);
          setOnlineMatchReveal(null);
          setOnlineSweep(null);
          onlinePrevPileRef.current = [];
          try {
            sessionStorage.removeItem('matchbox_active_room');
          } catch {
            // ignore
          }
          return;
        }

        setOnlineError(null);
        setOnlineTopCard(result.myTopCard);
        setOnlineRoom((prev) => {
          const next = result.room;
          const prevPile = prev?.centerPile.length
            ? prev.centerPile
            : onlinePrevPileRef.current;

          if (next.centerPile.length > 0) {
            onlinePrevPileRef.current = next.centerPile;
          }

          const newEvent =
            next.lastEvent && prev?.lastEvent?.timestamp !== next.lastEvent.timestamp
              ? next.lastEvent
              : null;

          if (newEvent) {
            const justThrewLocally = Date.now() - optimisticThrowAtRef.current < 900;

            if (newEvent.type === 'match' || (newEvent.type === 'win' && newEvent.matchedBrand)) {
              const isWin = newEvent.type === 'win';
              if (isWin) {
                soundEngine.playVictoryFanfare();
              } else if (!(newEvent.winnerId === uid && justThrewLocally)) {
                soundEngine.playMatchSweep();
              }

              if (
                newEvent.winnerId === uid &&
                (newEvent.lootedCount || 0) > onlineBiggestLootRef.current
              ) {
                onlineBiggestLootRef.current = newEvent.lootedCount || 0;
              }

              const alreadyStartedOptimistically =
                justThrewLocally &&
                newEvent.actorId === uid &&
                next.ruleMode === 'classic' &&
                Date.now() - onlineLastHandledSweepTsRef.current < 1100;

              if (
                next.ruleMode === 'classic' &&
                newEvent.matchedBrand &&
                !alreadyStartedOptimistically
              ) {
                const throwUid = `match_${newEvent.timestamp}`;
                const cardsToSweep: PlayedCardEntry[] = [
                  ...prevPile,
                  {
                    uid: throwUid,
                    brand: newEvent.matchedBrand,
                    playedById: newEvent.actorId || newEvent.winnerId || 'opp',
                    playedByName: newEvent.actorName || newEvent.winnerName || 'Player',
                    rotation: 0,
                    offsetX: 0,
                    offsetY: 0,
                  },
                ].slice(-18);

                const throwFrom: 'bottom' | 'top' =
                  (newEvent.actorId || newEvent.winnerId) === uid ? 'bottom' : 'top';
                const sweepTo: 'bottom' | 'top' =
                  newEvent.winnerId === uid ? 'bottom' : 'top';

                startOnlineSweep(
                  {
                    id: `sweep_${newEvent.timestamp}`,
                    cards: cardsToSweep,
                    throwTopCardUid: throwUid,
                    throwFrom,
                    sweepTo,
                    winnerName: newEvent.winnerName || newEvent.actorName || 'Player',
                    brand: newEvent.matchedBrand,
                    lootCount: newEvent.lootedCount || cardsToSweep.length,
                  },
                  isWin,
                  isWin
                    ? {
                        brand: newEvent.matchedBrand,
                        matchedByName:
                          newEvent.actorName || newEvent.winnerName || 'Player',
                        previousCardByName: newEvent.previousCardByName,
                        lootedCount: newEvent.lootedCount || 0,
                        wonGame: true,
                      }
                    : null,
                );
              }
              onlinePrevPileRef.current = next.centerPile;
            } else if (newEvent.type === 'penalty') {
              soundEngine.playPenaltyBuzz();
            } else if (newEvent.type === 'play') {
              if (!justThrewLocally) {
                soundEngine.playCardSlap();
              }
              setOnlineMatchReveal(null);
              if (next.ruleMode === 'classic' && next.centerPile.length > 0) {
                const topEntry = next.centerPile[next.centerPile.length - 1];
                if (!justThrewLocally || topEntry.playedById !== uid) {
                  triggerOnlineFly(
                    topEntry.uid,
                    topEntry.playedById === uid ? 'bottom' : 'top',
                  );
                }
              }
            } else if (newEvent.type === 'win') {
              soundEngine.playVictoryFanfare();
            } else if (newEvent.type === 'info') {
              setOnlineMatchReveal(null);
              setOnlineSweep(null);
            }
          } else if (
            next.ruleMode === 'classic' &&
            next.centerPile.length > prevPile.length &&
            next.centerPile.length > 0
          ) {
            const topEntry = next.centerPile[next.centerPile.length - 1];
            if (topEntry.playedById !== uid) {
              triggerOnlineFly(topEntry.uid, 'top');
            }
          }

          if (next.status === 'lobby') {
            setOnlineMatchReveal(null);
            setOnlineSweep(null);
            onlinePrevPileRef.current = [];
          }
          return next;
        });

        if (result.room.status === 'playing' || result.room.status === 'finished') {
          const persistCloud =
            result.room.status === 'finished' || result.room.lastEvent?.type === 'match';
          onSyncRef.current(result.myInventory, persistCloud);
        }

        if (result.room.status === 'playing') {
          onlineRecordedRef.current = false;
        } else if (result.room.status === 'finished' && !onlineRecordedRef.current) {
          onlineRecordedRef.current = true;
          onRecordRef.current(result.room.winnerId === uid, onlineBiggestLootRef.current);
          onlineBiggestLootRef.current = 0;
        }
      },
      (err) => {
        setOnlineError(err.message);
      },
    );

    return () => unsub();
  }, [category, uid, activeRoomCode, startOnlineSweep, triggerOnlineFly]);

  useEffect(() => {
    if (category === 'online' && uid && onlineRoom?.code && onlineRoom.status === 'lobby') {
      void syncOnlineInventory(onlineRoom.code, uid, inventory).catch(() => undefined);
    }
  }, [category, uid, onlineRoom?.code, onlineRoom?.status, inventory]);

  // Memory countdown + online reveal/result auto-progression (host drives cleanly)
  const activeRevealEndsAt = useMemo(() => {
    if (category === 'online' && onlineRoom?.ruleMode === 'memory') {
      return onlineRoom.status === 'playing' && onlineRoom.memoryState?.phase === 'reveal'
        ? onlineRoom.memoryState.revealEndsAt
        : 0;
    }
    if (category !== 'online' && ruleMode === 'memory') {
      return localStatus === 'playing' && localMemory?.phase === 'reveal'
        ? localMemory.revealEndsAt
        : 0;
    }
    return 0;
  }, [
    category,
    onlineRoom?.ruleMode,
    onlineRoom?.status,
    onlineRoom?.memoryState?.phase,
    onlineRoom?.memoryState?.revealEndsAt,
    ruleMode,
    localStatus,
    localMemory?.phase,
    localMemory?.revealEndsAt,
  ]);

  const handleLocalMemoryHide = useCallback(() => {
    setLocalMemory((prev) => {
      if (!prev || prev.phase !== 'reveal') return prev;
      const asker = seats[prev.askerIndex];
      const guesser = seats[prev.guesserIndex];
      setBanner({
        type: 'info',
        text: `Cards flipped! ${asker?.name || 'Player 1'} picks a card to test ${guesser?.name || 'Opponent'}.`,
      });
      return {
        ...prev,
        phase: 'ask',
        selectedCardIdx: null,
        guessedBrand: null,
        lastWasCorrect: null,
        board: prev.board.map((c) => ({ ...c, faceUp: false })),
      };
    });
  }, [seats]);

  useEffect(() => {
    if (!activeRevealEndsAt) {
      setMemoryCountdownSecs(0);
      return;
    }
    const tick = () => {
      const remMs = Math.max(0, activeRevealEndsAt - Date.now());
      setMemoryCountdownSecs(Math.ceil(remMs / 1000));
      if (remMs <= 0) {
        if (category === 'online' && onlineRoom?.hostId === playerId && uid) {
          void hideOnlineMemoryCards(onlineRoom.code, uid).catch(() => undefined);
        } else if (category !== 'online') {
          handleLocalMemoryHide();
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [activeRevealEndsAt, category, onlineRoom?.hostId, onlineRoom?.code, playerId, uid, handleLocalMemoryHide]);

  // Auto-advance online Memory result showcase after 1.6s (Host triggers)
  useEffect(() => {
    if (
      category !== 'online' ||
      !onlineRoom ||
      onlineRoom.status !== 'playing' ||
      onlineRoom.ruleMode !== 'memory' ||
      onlineRoom.memoryState?.phase !== 'result' ||
      onlineRoom.hostId !== playerId ||
      !uid
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void advanceOnlineMemoryTurn(onlineRoom.code, uid).catch(() => undefined);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [
    category,
    onlineRoom?.status,
    onlineRoom?.ruleMode,
    onlineRoom?.memoryState?.phase,
    onlineRoom?.memoryState?.selectedCardIdx,
    onlineRoom?.hostId,
    onlineRoom?.code,
    playerId,
    uid,
  ]);

  const startOfflineMatch = () => {
    if (totalMyCards <= 0) {
      setBanner({
        type: 'penalty',
        text: 'Your deck has 0 cards left. Visit the 3D Village to collect more cards first.',
      });
      return;
    }

    const myDeck = inventoryToShuffledDeck(inventory);

    if (ruleMode === 'memory') {
      if (myDeck.length < 5) {
        setBanner({
          type: 'penalty',
          text: 'Need at least 5 cards in your deck for Memory Guess. Search the 3D Village first.',
        });
        return;
      }

      const effectiveStake = Math.max(5, Math.min(memoryCardsPerPlayer, myDeck.length, 30));
      const initialSeats: LocalSeat[] = [
        { id: playerId, name: playerName, isBot: false, deck: myDeck },
      ];

      if (category === 'bots') {
        for (let i = 0; i < botCount; i++) {
          const oppDeck = shuffleArray(
            inventoryToShuffledDeck(createCustomCountInventory(Math.max(effectiveStake, 30))),
          );
          initialSeats.push({
            id: `bot_${i}`,
            name: BOT_NAMES[i],
            isBot: true,
            deck: oppDeck,
          });
        }
      } else {
        for (let i = 0; i < localPlayerCount - 1; i++) {
          const oppDeck = shuffleArray(
            inventoryToShuffledDeck(createCustomCountInventory(Math.max(effectiveStake, 30))),
          );
          initialSeats.push({
            id: `local_${i + 2}`,
            name: friendNames[i]?.trim() || `Player ${i + 2}`,
            isBot: false,
            deck: oppDeck,
          });
        }
      }

      const pool: MatchboxBrandId[] = [];
      const scores: Record<string, number> = {};
      for (const s of initialSeats) {
        pool.push(...s.deck.splice(0, effectiveStake));
        scores[s.id] = 0;
      }

      const board: MemoryBoardCard[] = shuffleArray(pool).map((brand, idx) => ({
        idx,
        brand,
        faceUp: true,
        claimedById: null,
      }));
      const revealMs = Math.min(18000, Math.max(7000, board.length * 350));

      clearLocalAnimTimers();
      biggestLootThisMatchRef.current = 0;
      matchResultRecordedRef.current = false;
      setLocalMatchReveal(null);
      setLocalSweep(null);
      setLocalFlyingCard(null);
      setLocalBotPause(false);
      setSeats(initialSeats);
      setTurnIndex(0);
      setCenterPile([]);
      setLocalWinner(null);
      setLocalMemory({
        phase: 'reveal',
        cardsPerPlayer: effectiveStake,
        revealEndsAt: Date.now() + revealMs,
        board,
        askerIndex: 0,
        guesserIndex: initialSeats.length > 1 ? 1 : 0,
        selectedCardIdx: null,
        guessedBrand: null,
        lastWasCorrect: null,
        lastWinnerId: null,
        lastWinnerName: null,
        scores,
      });
      setBanner({
        type: 'info',
        text: `Memory Guess! Study all ${board.length} cards (${effectiveStake} each) before they flip.`,
      });
      setLocalStatus('playing');
      onSyncRef.current(deckToInventory(initialSeats[0].deck));
      return;
    }

    const initialSeats: LocalSeat[] = [
      { id: playerId, name: playerName, isBot: false, deck: myDeck },
    ];

    if (category === 'bots') {
      for (let i = 0; i < botCount; i++) {
        const botCards = Math.max(15, Math.min(60, friendStartCards));
        const botDeck = shuffleArray(
          inventoryToShuffledDeck(createCustomCountInventory(botCards)),
        );
        initialSeats.push({
          id: `bot_${i}`,
          name: BOT_NAMES[i],
          isBot: true,
          deck: botDeck,
        });
      }
    } else {
      for (let i = 0; i < localPlayerCount - 1; i++) {
        const fDeck = shuffleArray(
          inventoryToShuffledDeck(createCustomCountInventory(friendStartCards)),
        );
        initialSeats.push({
          id: `local_${i + 2}`,
          name: friendNames[i]?.trim() || `Player ${i + 2}`,
          isBot: false,
          deck: fDeck,
        });
      }
    }

    clearLocalAnimTimers();
    biggestLootThisMatchRef.current = 0;
    matchResultRecordedRef.current = false;
    setLocalMatchReveal(null);
    setLocalSweep(null);
    setLocalFlyingCard(null);
    setLocalBotPause(false);
    setLocalMemory(null);
    setSeats(initialSeats);
    setTurnIndex(0);
    setCenterPile([]);
    setLocalWinner(null);
    setBanner({
      type: 'info',
      text: `Match started. ${initialSeats[0].name} plays first.`,
    });
    setLocalStatus('playing');
  };

  const executeLocalPlay = useCallback(
    (seatIdx: number) => {
      if (localStatus !== 'playing' || ruleMode !== 'classic' || localBotPause) return;
      if (seatIdx !== turnIndex) return;

      const actor = seats[seatIdx];
      if (!actor || actor.deck.length === 0) return;

      const nextSeats = seats.map((s) => ({ ...s, deck: [...s.deck] }));
      const activeActor = nextSeats[seatIdx];
      const thrown = activeActor.deck.shift()!;
      const throwSide: 'bottom' | 'top' = activeActor.id === playerId ? 'bottom' : 'top';

      const prevTop = centerPile.length > 0 ? centerPile[centerPile.length - 1] : null;
      const entry: PlayedCardEntry = {
        uid: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        brand: thrown,
        playedById: activeActor.id,
        playedByName: activeActor.name,
        rotation: 0,
        offsetX: 0,
        offsetY: 0,
      };
      const updatedPile = [...centerPile, entry];
      const isMatch = prevTop !== null && prevTop.brand === thrown;

      if (isMatch) {
        soundEngine.playMatchSweep();
        const lootCount = updatedPile.length;
        activeActor.deck.push(...updatedPile.map((c) => c.brand));
        setCenterPile([]);

        if (activeActor.id === playerId && lootCount > biggestLootThisMatchRef.current) {
          biggestLootThisMatchRef.current = lootCount;
        }

        const alive = nextSeats.filter((s) => s.deck.length > 0);
        const wonGame = alive.length === 1;
        startLocalSweep(
          {
            id: entry.uid,
            cards: updatedPile,
            throwTopCardUid: entry.uid,
            throwFrom: throwSide,
            sweepTo: throwSide,
            winnerName: activeActor.name,
            brand: thrown,
            lootCount,
          },
          wonGame,
          wonGame
            ? {
                brand: thrown,
                matchedByName: activeActor.name,
                previousCardByName: prevTop.playedByName,
                lootedCount: lootCount,
                wonGame: true,
              }
            : null,
        );

        if (wonGame) {
          soundEngine.playVictoryFanfare();
          setLocalWinner({ id: alive[0].id, name: alive[0].name });
          setLocalStatus('finished');
          setBanner({
            type: 'win',
            text: `${alive[0].name} matched ${BRAND_MAP[thrown].name} (+${lootCount}) and won with ${alive[0].deck.length} cards!`,
          });
        } else {
          setBanner({
            type: 'match',
            text: `MATCH! ${activeActor.name} matched ${prevTop.playedByName}'s ${BRAND_MAP[thrown].name} and swept ${lootCount} cards!`,
          });
          setTurnIndex(seatIdx);
        }
      } else {
        soundEngine.playCardSlap();
        triggerLocalFly(entry.uid, throwSide);
        setLocalMatchReveal(null);
        const alive = nextSeats.filter((s) => s.deck.length > 0);
        if (alive.length === 1) {
          const champ = alive[0];
          champ.deck.push(...updatedPile.map((c) => c.brand));
          setCenterPile([]);
          soundEngine.playVictoryFanfare();
          setLocalWinner({ id: champ.id, name: champ.name });
          setLocalStatus('finished');
          setBanner({
            type: 'win',
            text: `${champ.name} won the match with ${champ.deck.length} cards!`,
          });
        } else {
          setCenterPile(updatedPile);
          setBanner({
            type: 'play',
            text: `${activeActor.name} played ${BRAND_MAP[thrown].name}`,
          });
          for (let offset = 1; offset <= nextSeats.length; offset++) {
            const cand = (seatIdx + offset) % nextSeats.length;
            if (nextSeats[cand].deck.length > 0) {
              setTurnIndex(cand);
              break;
            }
          }
        }
      }

      setSeats(nextSeats);

      const mySeat = nextSeats.find((s) => s.id === playerId);
      if (mySeat) {
        onSyncRef.current(deckToInventory(mySeat.deck));
      }
    },
    [
      seats,
      localStatus,
      localBotPause,
      turnIndex,
      centerPile,
      ruleMode,
      playerId,
      startLocalSweep,
      triggerLocalFly,
    ],
  );

  const handleLocalMemoryAsk = useCallback(
    (cardIdx: number) => {
      if (localStatus !== 'playing' || ruleMode !== 'memory' || !localMemory) return;
      if (localMemory.phase !== 'ask') return;
      const card = localMemory.board[cardIdx];
      if (!card || card.claimedById !== null) return;

      const asker = seats[localMemory.askerIndex];
      const guesser = seats[localMemory.guesserIndex];
      setTurnIndex(localMemory.guesserIndex);
      setLocalMemory((prev) =>
        prev
          ? {
              ...prev,
              phase: 'guess',
              selectedCardIdx: cardIdx,
              guessedBrand: null,
              lastWasCorrect: null,
            }
          : prev,
      );
      setBanner({
        type: 'play',
        text: `${asker?.name || 'Asker'} points to Card #${cardIdx + 1}: "${guesser?.name || 'Opponent'}, ye kaunsa card hai?"`,
      });
    },
    [localStatus, ruleMode, localMemory, seats],
  );

  const handleLocalMemoryNextTurn = useCallback(() => {
    setLocalMemory((prev) => {
      if (!prev || prev.phase !== 'result') return prev;
      const remaining = prev.board.filter((c) => c.claimedById === null).length;
      if (remaining === 0) return prev;
      const total = seats.length || 2;
      const nextAsker = prev.guesserIndex % total;
      const nextGuesser = (nextAsker + 1) % total;
      setTurnIndex(nextAsker);
      setBanner({
        type: 'info',
        text: `Turn swap! ${seats[nextAsker]?.name || 'Next'} asks ${seats[nextGuesser]?.name || 'Opponent'} now.`,
      });
      return {
        ...prev,
        phase: 'ask',
        askerIndex: nextAsker,
        guesserIndex: nextGuesser,
        selectedCardIdx: null,
        guessedBrand: null,
        lastWasCorrect: null,
      };
    });
  }, [seats]);

  const handleLocalMemoryGuess = useCallback(
    (guessedBrand: MatchboxBrandId) => {
      if (localStatus !== 'playing' || ruleMode !== 'memory' || !localMemory) return;
      if (localMemory.phase !== 'guess' || localMemory.selectedCardIdx === null) return;

      const idx = localMemory.selectedCardIdx;
      const targetCard = localMemory.board[idx];
      if (!targetCard || targetCard.claimedById !== null) return;

      const askerSeatIdx = localMemory.askerIndex;
      const guesserSeatIdx = localMemory.guesserIndex;
      const asker = seats[askerSeatIdx];
      const guesser = seats[guesserSeatIdx];
      if (!asker || !guesser) return;

      const wasCorrect = targetCard.brand === guessedBrand;
      const roundWinnerSeatIdx = wasCorrect ? guesserSeatIdx : askerSeatIdx;
      const roundWinner = seats[roundWinnerSeatIdx];

      const nextSeats = seats.map((s, sIdx) =>
        sIdx === roundWinnerSeatIdx ? { ...s, deck: [...s.deck, targetCard.brand] } : s,
      );
      const nextScores = {
        ...localMemory.scores,
        [roundWinner.id]: (localMemory.scores[roundWinner.id] || 0) + 1,
      };
      if (roundWinner.id === playerId) {
        biggestLootThisMatchRef.current = Math.max(
          biggestLootThisMatchRef.current,
          nextScores[playerId] || 0,
        );
      }

      const nextBoard = localMemory.board.map((c) =>
        c.idx === idx ? { ...c, faceUp: true, claimedById: roundWinner.id } : c,
      );
      const remaining = nextBoard.filter((c) => c.claimedById === null).length;

      if (wasCorrect) {
        soundEngine.playMatchSweep();
      } else {
        soundEngine.playCardSlap();
      }

      setSeats(nextSeats);
      onSyncRef.current(deckToInventory(nextSeats[0].deck));

      const actualName = BRAND_MAP[targetCard.brand].name;
      const guessName = BRAND_MAP[guessedBrand].name;

      setLocalMemory({
        ...localMemory,
        phase: 'result',
        board: nextBoard,
        guessedBrand,
        lastWasCorrect: wasCorrect,
        lastWinnerId: roundWinner.id,
        lastWinnerName: roundWinner.name,
        scores: nextScores,
      });

      if (remaining === 0) {
        let best = -1;
        let leaders: LocalSeat[] = [];
        for (const s of nextSeats) {
          const sc = nextScores[s.id] || 0;
          if (sc > best) {
            best = sc;
            leaders = [s];
          } else if (sc === best) {
            leaders.push(s);
          }
        }
        soundEngine.playVictoryFanfare();
        if (leaders.length === 1) {
          setLocalWinner({ id: leaders[0].id, name: leaders[0].name });
          setBanner({
            type: 'win',
            text: `${leaders[0].name} won Memory Guess (${best}/${nextBoard.length} cards)!`,
          });
        } else {
          setLocalWinner({ id: 'draw', name: 'Draw' });
          setBanner({
            type: 'win',
            text: `Memory Guess Draw! ${best} cards each.`,
          });
        }
        setLocalStatus('finished');
      } else {
        setBanner({
          type: 'match',
          text: wasCorrect
            ? `SAHI JAWAB! ${guesser.name} guessed ${actualName} -> Card goes to ${guesser.name}!`
            : `GALAT JAWAB! ${guesser.name} guessed ${guessName}, real card was ${actualName} -> Goes to ${asker.name}!`,
        });
      }
    },
    [localStatus, ruleMode, localMemory, seats, playerId],
  );

  // Auto-advance local Memory result showcase after 1.5s
  useEffect(() => {
    if (
      category === 'online' ||
      localStatus !== 'playing' ||
      ruleMode !== 'memory' ||
      localMemory?.phase !== 'result'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      handleLocalMemoryNextTurn();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [
    category,
    localStatus,
    ruleMode,
    localMemory?.phase,
    localMemory?.selectedCardIdx,
    handleLocalMemoryNextTurn,
  ]);

  useEffect(() => {
    if (localStatus === 'finished' && localWinner && !matchResultRecordedRef.current) {
      matchResultRecordedRef.current = true;
      onRecordRef.current(localWinner.id === playerId, biggestLootThisMatchRef.current);
    }
  }, [localStatus, localWinner, playerId]);

  // Bot Play AI (Classic)
  useEffect(() => {
    if (
      category !== 'bots' ||
      localStatus !== 'playing' ||
      ruleMode !== 'classic' ||
      localBotPause
    ) {
      return;
    }
    const active = seats[turnIndex];
    if (!active || !active.isBot) return;

    const timer = window.setTimeout(() => {
      executeLocalPlay(turnIndex);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [category, localStatus, ruleMode, localBotPause, seats, turnIndex, executeLocalPlay]);

  // Bot AI (Memory Guess: ask or guess)
  useEffect(() => {
    if (
      category !== 'bots' ||
      localStatus !== 'playing' ||
      ruleMode !== 'memory' ||
      !localMemory
    ) {
      return;
    }

    if (localMemory.phase === 'ask') {
      const asker = seats[localMemory.askerIndex];
      if (!asker?.isBot) return;
      const unclaimed = localMemory.board.filter((c) => c.claimedById === null);
      if (unclaimed.length === 0) return;

      const timer = window.setTimeout(() => {
        const picked = unclaimed[Math.floor(Math.random() * unclaimed.length)];
        handleLocalMemoryAsk(picked.idx);
      }, 850);
      return () => window.clearTimeout(timer);
    }

    if (localMemory.phase === 'guess' && localMemory.selectedCardIdx !== null) {
      const guesser = seats[localMemory.guesserIndex];
      if (!guesser?.isBot) return;
      const target = localMemory.board[localMemory.selectedCardIdx];
      if (!target) return;

      const remainingCount = localMemory.board.filter((c) => c.claimedById === null).length;
      const accuracy = remainingCount <= 8 ? 0.72 : 0.56;
      const poolBrands = Array.from(new Set(localMemory.board.map((c) => c.brand)));
      const wrongOptions = poolBrands.filter((b) => b !== target.brand);

      const timer = window.setTimeout(() => {
        const chooseRight = Math.random() < accuracy || wrongOptions.length === 0;
        const choice = chooseRight
          ? target.brand
          : wrongOptions[Math.floor(Math.random() * wrongOptions.length)];
        handleLocalMemoryGuess(choice);
      }, 950);
      return () => window.clearTimeout(timer);
    }
  }, [
    category,
    localStatus,
    ruleMode,
    localMemory,
    seats,
    handleLocalMemoryAsk,
    handleLocalMemoryGuess,
  ]);

  const copyInvite = async (code: string) => {
    const isNative = Boolean(
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.(),
    );
    const shareText = isNative
      ? `Join my Matchbox Deck room! Code: ${code}`
      : `${window.location.origin}/?room=${code}`;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleAddFriendById = async () => {
    if (!friendIdInput.trim()) return;
    setFriendStatusMsg(null);
    setFriendActionBusy('by_id');
    try {
      const res = await sendFriendRequestByPlayerId({
        fromUid: uid,
        fromName: playerName,
        targetPlayerId: friendIdInput,
      });
      setFriendIdInput('');
      if (res.outcome === 'sent') {
        setFriendStatusMsg(`Friend request sent to ${res.targetName}.`);
      } else if (res.outcome === 'accepted') {
        setFriendStatusMsg(`You and ${res.targetName} are now friends!`);
      } else if (res.outcome === 'already_friends') {
        setFriendStatusMsg(`Already friends with ${res.targetName}.`);
      } else {
        setFriendStatusMsg(`Request already pending for ${res.targetName}.`);
      }
    } catch (err) {
      setFriendStatusMsg(err instanceof Error ? err.message : 'Could not send friend request.');
    } finally {
      setFriendActionBusy(null);
    }
  };

  const renderFriendButton = (targetUid: string, targetName: string, darkBg = false) => {
    if (targetUid === playerId) return null;
    const rel = friendMap.get(targetUid);
    const busy = friendActionBusy === targetUid || (rel && friendActionBusy === rel.id);

    if (rel?.status === 'accepted') {
      return (
        <span
          className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md ${
            darkBg ? 'bg-[#0F4A33]/80 text-[#A7F3D0]' : 'bg-[#ECFDF5] text-[#0F4A33]'
          }`}
        >
          <UserCheck className="w-3 h-3" />
          <span>Friend</span>
        </span>
      );
    }

    if (rel?.isIncoming) {
      return (
        <button
          type="button"
          disabled={Boolean(busy)}
          onClick={async () => {
            setFriendActionBusy(rel.id);
            try {
              await onAcceptFriendRequest(rel.id);
            } finally {
              setFriendActionBusy(null);
            }
          }}
          className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-md bg-[#F59E0B] text-[#14181F] cursor-pointer"
        >
          <Check className="w-3 h-3" />
          <span>Accept Friend</span>
        </button>
      );
    }

    if (rel?.isOutgoing) {
      return (
        <span
          className={`text-[11px] font-medium px-2 py-0.5 rounded-md ${
            darkBg ? 'bg-white/10 text-white/75' : 'bg-[#F6F4EE] text-[#5A6270]'
          }`}
        >
          Requested
        </span>
      );
    }

    return (
      <button
        type="button"
        disabled={Boolean(busy)}
        onClick={async () => {
          setFriendActionBusy(targetUid);
          try {
            await onSendFriendRequest(targetUid, targetName);
          } finally {
            setFriendActionBusy(null);
          }
        }}
        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-md border transition-colors cursor-pointer ${
          darkBg
            ? 'bg-white/10 hover:bg-white/20 border-white/20 text-[#FDE68A]'
            : 'bg-white hover:bg-[#F6F4EE] border-[#E4DFD3] text-[#14181F]'
        }`}
      >
        <UserPlus className="w-3 h-3" />
        <span>Add Friend</span>
      </button>
    );
  };

  const renderMatchRevealShowcase = (reveal: MatchRevealState) => {
    const brandInfo = BRAND_MAP[reveal.brand] || BRAND_MAP.nandi_red;
    return (
      <div className="flex flex-col items-center justify-center gap-3 animate-match-flash">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F59E0B] text-[#14181F] text-xs font-extrabold shadow-lg">
          <Sparkles className="w-3.5 h-3.5" />
          <span>
            {reveal.wonGame
              ? `MATCH WIN! +${reveal.lootedCount} CARDS`
              : `MATCHED! +${reveal.lootedCount} CARDS`}
          </span>
        </div>

        <div className="flex items-center justify-center gap-3 sm:gap-5">
          <div className="flex flex-col items-center gap-1.5">
            <MatchboxCard brand={reveal.brand} size="md" highlighted />
            <span className="text-[11px] font-semibold text-white/85 bg-black/45 px-2 py-0.5 rounded max-w-[100px] truncate">
              {reveal.previousCardByName || 'Pile Top'}
            </span>
          </div>

          <span className="text-sm font-display font-extrabold text-[#FDE68A]">=</span>

          <div className="flex flex-col items-center gap-1.5">
            <MatchboxCard brand={reveal.brand} size="md" highlighted />
            <span className="text-[11px] font-bold text-[#FDE68A] bg-black/55 border border-[#F59E0B]/50 px-2 py-0.5 rounded max-w-[110px] truncate">
              {reveal.matchedByName}
            </span>
          </div>
        </div>

        <div className="text-xs font-semibold text-[#FDE68A] text-center">
          {reveal.matchedByName} matched {brandInfo.name}
        </div>
      </div>
    );
  };

  const renderMemoryBoard = (params: {
    ms: MemoryGameState;
    playersList: { id: string; name: string; isBot?: boolean }[];
    status: 'playing' | 'finished';
    isOnline: boolean;
    canControlHide: boolean;
    onHide: () => void;
    onAsk: (idx: number) => void;
    onGuess: (brand: MatchboxBrandId) => void;
    onNext: () => void;
  }) => {
    const {
      ms,
      playersList,
      status,
      isOnline,
      canControlHide,
      onHide,
      onAsk,
      onGuess,
      onNext,
    } = params;
    const asker = playersList[ms.askerIndex];
    const guesser = playersList[ms.guesserIndex];
    const isPassAndPlay = !isOnline && category === 'local';
    const iAmAsker =
      status === 'playing' &&
      (isPassAndPlay ? !asker?.isBot : asker?.id === playerId);
    const iAmGuesser =
      status === 'playing' &&
      (isPassAndPlay ? !guesser?.isBot : guesser?.id === playerId);

    const remainingCount = ms.board.filter((c) => c.claimedById === null).length;
    const colsClass =
      ms.board.length <= 16
        ? 'grid-cols-4'
        : ms.board.length <= 25
          ? 'grid-cols-5'
          : 'grid-cols-5 sm:grid-cols-6';

    const matchBrands = MATCHBOX_BRANDS.filter((b) =>
      ms.board.some((c) => c.brand === b.id),
    );
    const nameOf = (pid: string | null) =>
      playersList.find((p) => p.id === pid)?.name || 'Player';

    return (
      <div className="space-y-4">
        {/* Phase Instruction & Controls */}
        <div className="bg-black/35 border border-white/15 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm">
            {ms.phase === 'reveal' ? (
              <Eye className="w-4 h-4 text-[#FDE68A] shrink-0" />
            ) : (
              <HelpCircle className="w-4 h-4 text-[#F59E0B] shrink-0" />
            )}
            <div>
              {status === 'finished' ? (
                <span className="font-bold text-[#FDE68A]">
                  Match Complete · {ms.board.length} cards played
                </span>
              ) : ms.phase === 'reveal' ? (
                <span className="font-bold text-[#FDE68A]">
                  Look &amp; Remember ({ms.board.length} Cards) · Flipping in{' '}
                  <span className="font-mono-num">{Math.max(1, memoryCountdownSecs)}s</span>
                </span>
              ) : ms.phase === 'ask' ? (
                <span>
                  <span className="font-bold text-[#FDE68A]">{asker?.name}</span> asks{' '}
                  <span className="font-bold text-white">{guesser?.name}</span>:{' '}
                  <span className="text-white/85">
                    {iAmAsker ? 'Tap any face-down card on the board!' : 'Choosing a card...'}
                  </span>
                </span>
              ) : ms.phase === 'guess' ? (
                <span>
                  <span className="font-bold text-[#FDE68A]">{guesser?.name}</span>: Card #
                  {(ms.selectedCardIdx ?? 0) + 1} kaunsa card hai?{' '}
                  <span className="text-white/85">
                    {iAmGuesser ? 'Pick the matching card below!' : 'Waiting for answer...'}
                  </span>
                </span>
              ) : (
                <span className="font-bold text-[#FDE68A]">
                  {ms.lastWasCorrect
                    ? `Correct Guess! Card goes to ${ms.lastWinnerName}`
                    : `Wrong Guess! Card goes to ${ms.lastWinnerName}`}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="font-mono-num text-white/75">
              Left: {remainingCount}/{ms.board.length}
            </span>
            {status === 'playing' && ms.phase === 'reveal' && canControlHide && (
              <button
                type="button"
                onClick={onHide}
                className="px-3 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#d97706] text-[#14181F] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Flip Now</span>
              </button>
            )}
            {status === 'playing' && ms.phase === 'result' && (
              <button
                type="button"
                onClick={onNext}
                className="px-3 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#d97706] text-[#14181F] font-bold cursor-pointer"
              >
                Next Turn
              </button>
            )}
          </div>
        </div>

        {/* Memory Card Grid — static slots so cards flip in place without shifting */}
        <div className={`grid ${colsClass} gap-1.5 sm:gap-2.5 max-w-2xl mx-auto`}>
          {ms.board.map((card) => {
            const isSelected =
              (ms.phase === 'guess' || ms.phase === 'result') &&
              ms.selectedCardIdx === card.idx;
            const isJustWon = ms.phase === 'result' && isSelected;
            const isClaimedEarlier = card.claimedById !== null && !isJustWon;
            const canAskTap =
              status === 'playing' &&
              ms.phase === 'ask' &&
              iAmAsker &&
              card.claimedById === null;

            if (isClaimedEarlier) {
              return (
                <div
                  key={card.idx}
                  className="w-full aspect-[5/7] rounded-md border border-white/10 bg-black/25 flex flex-col items-center justify-center p-1 text-center select-none"
                >
                  <span className="text-[9px] font-bold text-[#FDE68A]/80 truncate max-w-full">
                    {nameOf(card.claimedById)}
                  </span>
                  <span className="text-[8px] text-white/45 font-mono-num">
                    #{card.idx + 1}
                  </span>
                </div>
              );
            }

            return (
              <div
                key={card.idx}
                onClick={canAskTap ? () => onAsk(card.idx) : undefined}
                className={`relative rounded-md transition-transform duration-300 ${
                  canAskTap
                    ? 'cursor-pointer hover:-translate-y-0.5 hover:ring-2 hover:ring-[#F59E0B]'
                    : ''
                } ${isSelected ? 'ring-2 ring-[#F59E0B] scale-[1.04] z-10' : ''}`}
              >
                <MatchboxCard
                  brand={card.brand}
                  faceDown={!card.faceUp}
                  size="grid"
                  highlighted={isSelected}
                />

                {ms.phase === 'guess' && isSelected && (
                  <div className="absolute inset-0 bg-[#14181F]/55 rounded-md flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xl font-display font-extrabold text-[#F59E0B] drop-shadow">
                      ?
                    </span>
                    <span className="text-[9px] font-mono-num font-bold text-white">
                      #{card.idx + 1}
                    </span>
                  </div>
                )}

                {isJustWon && card.claimedById && (
                  <div className="absolute bottom-1 inset-x-1 bg-[#14181F]/85 text-[#FDE68A] text-[9px] font-bold text-center rounded px-1 py-0.5 truncate pointer-events-none">
                    +1 {nameOf(card.claimedById)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Brand Guesser Picker Tray */}
        {status === 'playing' && ms.phase === 'guess' && (
          <div className="bg-black/40 border border-[#F59E0B]/50 rounded-xl p-3 sm:p-4 space-y-2.5">
            <div className="text-xs font-bold text-[#FDE68A] flex items-center justify-between gap-2">
              <span>
                {iAmGuesser
                  ? `${guesser?.name}: Choose which card is at #${(ms.selectedCardIdx ?? 0) + 1}`
                  : `Waiting for ${guesser?.name} to guess Card #${(ms.selectedCardIdx ?? 0) + 1}...`}
              </span>
              {ms.guessedBrand && (
                <span>Guessed: {BRAND_MAP[ms.guessedBrand].name}</span>
              )}
            </div>

            {iAmGuesser && (
              <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 gap-2 max-h-56 overflow-y-auto pr-1">
                {matchBrands.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => onGuess(b.id)}
                    className="bg-black/45 hover:bg-[#F59E0B]/25 border border-white/15 hover:border-[#F59E0B] rounded-lg p-1.5 flex flex-col items-center gap-1 transition-colors cursor-pointer"
                  >
                    <img
                      src={b.image}
                      alt={b.name}
                      className="w-9 h-12 object-contain rounded-xs"
                    />
                    <span className="text-[10px] font-semibold text-white text-center leading-tight line-clamp-1">
                      {b.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const isOnlinePlaying = category === 'online' && onlineRoom !== null;
  const activePile = isOnlinePlaying ? onlineRoom.centerPile : centerPile;
  const activeTopCard = activePile.length > 0 ? activePile[activePile.length - 1] : null;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space' || e.code === 'Enter') {
        if (isOnlinePlaying && onlineRoom?.status === 'playing' && onlineRoom.ruleMode === 'classic' && uid) {
          const isMyTurn = onlineRoom.players[onlineRoom.currentTurnIndex]?.id === uid;
          if (isMyTurn) {
            e.preventDefault();
            handleOnlinePlayMove();
          }
        } else if (!isOnlinePlaying && localStatus === 'playing' && ruleMode === 'classic') {
          if (turnIndex === 0) {
            e.preventDefault();
            executeLocalPlay(0);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isOnlinePlaying,
    onlineRoom,
    uid,
    handleOnlinePlayMove,
    localStatus,
    ruleMode,
    turnIndex,
    executeLocalPlay,
  ]);

  const renderPlayableTable = () => {
    if (isOnlinePlaying) {
      const room = onlineRoom;
      const mySeat = room.players.find((p) => p.id === playerId);
      const isMyTurn =
        room.status === 'playing' &&
        room.ruleMode === 'classic' &&
        room.players[room.currentTurnIndex]?.id === playerId &&
        !onlineSweep;
      const opponents = room.players.filter((p) => p.id !== playerId);
      const showOnlineReveal = onlineMatchReveal && activePile.length === 0 && !onlineSweep;

      return (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-[#E4DFD3] rounded-xl px-4 py-3 shadow-xs">
            <div className="flex items-center gap-3 text-sm">
              <span className="text-[#5A6270] font-medium">Room Code</span>
              <span className="font-mono-num font-bold text-lg tracking-widest text-[#0F4A33]">
                {room.code}
              </span>
              <button
                type="button"
                onClick={() => void copyInvite(room.code)}
                className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F6F4EE] hover:bg-[#EAE5D9] text-xs font-semibold text-[#14181F] transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-[#0F4A33]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs text-[#5A6270]">
              <span>
                Rule:{' '}
                {room.ruleMode === 'memory'
                  ? `Memory Guess (${room.cardsPerPlayer || 15} each)`
                  : 'Classic Match-to-Win'}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  const codeToLeave = room.code;
                  setOnlineRoom(null);
                  setActiveRoomCode(null);
                  setOnlineMatchReveal(null);
                  try {
                    sessionStorage.removeItem('matchbox_active_room');
                  } catch {
                    // ignore
                  }
                  if (uid) {
                    void leaveOnlineRoom(codeToLeave, uid).catch(() => undefined);
                  }
                }}
                className="flex items-center gap-1 text-[#D9381E] hover:underline font-semibold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave Room</span>
              </button>
            </div>
          </div>

          {onlineError && (
            <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-2.5">
              {onlineError}
            </div>
          )}

          {room.status === 'lobby' && (
            <div className="bg-white border border-[#E4DFD3] rounded-2xl p-6 space-y-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-xl font-display font-bold text-[#14181F]">
                    Room Lobby ({room.players.length}/4 Players)
                  </h3>
                  <p className="text-sm text-[#5A6270] mt-1">
                    Invite friends directly below or share code{' '}
                    <span className="font-mono-num text-[#0F4A33] font-bold">{room.code}</span>.
                  </p>
                </div>

                {room.hostId === playerId ? (
                  <div className="flex items-center gap-1 bg-[#F6F4EE] p-1 rounded-lg border border-[#E4DFD3]">
                    <button
                      type="button"
                      disabled={onlineBusy || !uid}
                      onClick={() =>
                        uid &&
                        void handleOnlineAction(() =>
                          setOnlineRuleMode(room.code, uid, 'classic'),
                        )
                      }
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        room.ruleMode === 'classic'
                          ? 'bg-[#D9381E] text-white'
                          : 'text-[#5A6270] hover:text-[#14181F]'
                      }`}
                    >
                      Classic Match
                    </button>
                    <button
                      type="button"
                      disabled={onlineBusy || !uid}
                      onClick={() =>
                        uid &&
                        void handleOnlineAction(() =>
                          setOnlineRuleMode(room.code, uid, 'memory', memoryCardsPerPlayer),
                        )
                      }
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        room.ruleMode === 'memory'
                          ? 'bg-[#D9381E] text-white'
                          : 'text-[#5A6270] hover:text-[#14181F]'
                      }`}
                    >
                      Memory Guess
                    </button>
                  </div>
                ) : (
                  <span className="px-3 py-1.5 rounded-lg bg-[#F6F4EE] border border-[#E4DFD3] text-xs font-semibold text-[#14181F]">
                    {room.ruleMode === 'memory'
                      ? `Memory Guess (${room.cardsPerPlayer || 15} each)`
                      : 'Classic Match'}
                  </span>
                )}
              </div>

              {room.ruleMode === 'memory' && (
                <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-[#14181F]">
                      Memory Cards Per Player: {room.cardsPerPlayer || 15} (
                      {(room.cardsPerPlayer || 15) * room.players.length} total on board)
                    </div>
                    <div className="text-[11px] text-[#5A6270] mt-0.5">
                      Each player puts equal cards face-up, then they flip in place for asking &amp; guessing.
                    </div>
                  </div>
                  {room.hostId === playerId && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {([10, 15, 20, 25] as const).map((cnt) => (
                        <button
                          key={cnt}
                          type="button"
                          disabled={onlineBusy || !uid}
                          onClick={() => {
                            setMemoryCardsPerPlayer(cnt);
                            if (uid) {
                              void handleOnlineAction(() =>
                                setOnlineCardsPerPlayer(room.code, uid, cnt),
                              );
                            }
                          }}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            room.cardsPerPlayer === cnt
                              ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                              : 'bg-white text-[#5A6270] border-[#E4DFD3]'
                          }`}
                        >
                          {cnt}
                        </button>
                      ))}
                      <input
                        type="range"
                        min={5}
                        max={30}
                        value={room.cardsPerPlayer || 15}
                        disabled={onlineBusy || !uid}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setMemoryCardsPerPlayer(val);
                          if (uid) {
                            void setOnlineCardsPerPlayer(room.code, uid, val).catch(() => undefined);
                          }
                        }}
                        className="w-24 accent-[#D9381E] ml-1"
                        aria-label="Cards per player"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                {room.players.map((p) => (
                  <div
                    key={p.id}
                    className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#14181F] flex items-center gap-1.5">
                          <span className="truncate max-w-[110px]">{p.name}</span>
                          {p.id === room.hostId && (
                            <span className="text-[11px] text-[#D97706] font-mono-num font-bold">
                              HOST
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#5A6270] font-mono-num mt-0.5">
                          {p.cardCount} Cards
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          p.connected ? 'text-[#0F4A33]' : 'text-[#9CA3AF]'
                        }`}
                      >
                        {p.connected ? 'Ready' : 'Offline'}
                      </span>
                    </div>

                    {p.id !== playerId && (
                      <div className="pt-1 border-t border-[#ECE7DC]">
                        {renderFriendButton(p.id, p.name)}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Host: One-Tap Invite Friends Panel */}
              {room.hostId === playerId && (
                <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#14181F] flex items-center gap-1.5">
                      <Send className="w-4 h-4 text-[#D9381E]" />
                      <span>Invite Friends (No Room Code Needed)</span>
                    </span>
                    <span className="text-xs text-[#5A6270]">
                      {acceptedFriends.length} {acceptedFriends.length === 1 ? 'Friend' : 'Friends'}
                    </span>
                  </div>

                  {acceptedFriends.length === 0 ? (
                    <p className="text-xs text-[#5A6270]">
                      No saved friends yet. Add opponents right after a match or from the Ranks tab to invite them here in 1 tap.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
                      {acceptedFriends.map((f) => {
                        const alreadySeated = room.players.some((p) => p.id === f.friendUid);
                        const alreadyInvited = invitedFriendUids.has(f.friendUid);
                        const busy = friendActionBusy === `inv_${f.friendUid}`;
                        return (
                          <div
                            key={f.id}
                            className="bg-white border border-[#E4DFD3] rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-semibold text-[#14181F] truncate">
                              {f.friendName}
                            </span>
                            {alreadySeated ? (
                              <span className="text-[11px] font-semibold text-[#0F4A33]">
                                In Room
                              </span>
                            ) : alreadyInvited ? (
                              <span className="text-[11px] font-semibold text-[#D97706]">
                                Invited ✓
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={busy || room.players.length >= 4}
                                onClick={async () => {
                                  setFriendActionBusy(`inv_${f.friendUid}`);
                                  try {
                                    await sendRoomInvite({
                                      roomCode: room.code,
                                      fromUid: uid,
                                      fromName: playerName,
                                      toUid: f.friendUid,
                                      toName: f.friendName,
                                      ruleMode: room.ruleMode,
                                    });
                                  } finally {
                                    setFriendActionBusy(null);
                                  }
                                }}
                                className="px-2.5 py-1 rounded-md bg-[#0F4A33] hover:bg-[#0c3c29] disabled:opacity-45 text-white text-[11px] font-semibold cursor-pointer"
                              >
                                Invite
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {room.hostId === playerId ? (
                  <button
                    type="button"
                    onClick={() =>
                      uid && void handleOnlineAction(() => startOnlineMatch(room.code, uid))
                    }
                    disabled={onlineBusy || room.players.length < 2 || !uid}
                    className="px-5 py-2.5 rounded-xl bg-[#D9381E] hover:bg-[#be2e17] disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Match</span>
                  </button>
                ) : (
                  <p className="text-sm font-medium text-[#5A6270]">
                    Waiting for host to start the match...
                  </p>
                )}

                <button
                  type="button"
                  onClick={onOpenVillage}
                  className="px-4 py-2.5 rounded-xl bg-[#0F4A33] hover:bg-[#0c3c29] text-white text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <Trees className="w-4 h-4 text-[#F59E0B]" />
                  <span>Go for Card Search in Village</span>
                </button>
              </div>
            </div>
          )}

          {room.status !== 'lobby' && (() => {
            const onlineMem = room.ruleMode === 'memory' ? room.memoryState : null;
            const mySeatIdx = room.players.findIndex((p) => p.id === playerId);
            return (
              <div className="felt-table border-[6px] border-[#3D2417] rounded-2xl p-4 sm:p-6 shadow-xl space-y-5 text-white">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {opponents.map((opp) => {
                    const oppIdx = room.players.findIndex((p) => p.id === opp.id);
                    const isTurn = onlineMem
                      ? room.status === 'playing' &&
                        ((onlineMem.phase === 'ask' && onlineMem.askerIndex === oppIdx) ||
                          (onlineMem.phase === 'guess' && onlineMem.guesserIndex === oppIdx))
                      : room.status === 'playing' &&
                        room.players[room.currentTurnIndex]?.id === opp.id;

                    const oppSubtitle = onlineMem
                      ? onlineMem.phase === 'reveal'
                        ? 'Studying cards...'
                        : onlineMem.askerIndex === oppIdx
                          ? onlineMem.phase === 'ask'
                            ? 'Picking card to ask...'
                            : 'Asking'
                          : onlineMem.guesserIndex === oppIdx
                            ? onlineMem.phase === 'guess'
                              ? 'Guessing card...'
                              : 'Guesser'
                            : 'Waiting'
                      : isTurn
                        ? 'Playing turn...'
                        : opp.cardCount === 0
                          ? 'Out of cards'
                          : 'Waiting';

                    const oppValue = onlineMem
                      ? onlineMem.scores[opp.id] || 0
                      : opp.cardCount;
                    const oppLabel = onlineMem ? 'Won' : 'Cards';

                    return (
                      <div
                        key={opp.id}
                        className={`rounded-xl px-4 py-3 border transition-colors space-y-2 ${
                          isTurn
                            ? 'bg-black/45 border-[#F59E0B]'
                            : 'bg-black/25 border-white/15'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-sm font-semibold text-white flex items-center gap-2">
                              <span>{opp.name}</span>
                              {!opp.connected && (
                                <span className="text-[10px] text-white/60">(Offline)</span>
                              )}
                            </div>
                            <div className="text-xs text-white/75 mt-0.5">{oppSubtitle}</div>
                          </div>
                          <div className="text-right">
                            <div className="font-mono-num text-xl font-bold text-[#F59E0B]">
                              {oppValue}
                            </div>
                            <div className="text-[10px] text-white/70 uppercase">{oppLabel}</div>
                          </div>
                        </div>
                        <div className="pt-1 border-t border-white/10">
                          {renderFriendButton(opp.id, opp.name, true)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {room.lastEvent && (
                  <div
                    className={`text-center py-2 px-4 rounded-lg text-sm font-semibold border ${
                      room.lastEvent.type === 'match' || room.lastEvent.type === 'win'
                        ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FDE68A]'
                        : room.lastEvent.type === 'penalty'
                          ? 'bg-red-950/70 border-red-400/50 text-red-200'
                          : 'bg-black/30 border-white/15 text-white/90'
                    }`}
                  >
                    {room.lastEvent.message}
                  </div>
                )}

                {onlineMem ? (
                  renderMemoryBoard({
                    ms: onlineMem,
                    playersList: room.players,
                    status: room.status === 'finished' ? 'finished' : 'playing',
                    isOnline: true,
                    canControlHide: room.hostId === playerId,
                    onHide: () =>
                      uid && void handleOnlineAction(() => hideOnlineMemoryCards(room.code, uid)),
                    onAsk: (idx) =>
                      uid &&
                      void askOnlineMemoryCard(room.code, uid, idx).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Action failed.'),
                      ),
                    onGuess: (brand) =>
                      uid &&
                      void guessOnlineMemoryCard(room.code, uid, brand).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Guess failed.'),
                      ),
                    onNext: () =>
                      uid &&
                      void advanceOnlineMemoryTurn(room.code, uid).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Next turn failed.'),
                      ),
                  })
                ) : (
                  <div className="flex flex-col items-center justify-center py-4 relative min-h-[220px]">
                    {onlineSweep ? (
                      <>
                        <div
                          className={`relative w-32 h-40 flex items-center justify-center ${
                            onlineSweep.phase === 'sweep'
                              ? onlineSweep.sweepTo === 'bottom'
                                ? 'animate-pile-sweep-bottom'
                                : 'animate-pile-sweep-top'
                              : ''
                          }`}
                        >
                          {onlineSweep.cards.slice(-3).map((entry, idx, arr) => {
                            const fromTop = arr.length - 1 - idx;
                            const stackPosClass =
                              fromTop === 2
                                ? '-translate-y-1.5 z-10'
                                : fromTop === 1
                                  ? '-translate-y-0.5 z-20'
                                  : 'translate-y-0 z-30';
                            const isThrownTop =
                              onlineSweep.phase === 'throw' &&
                              onlineSweep.throwTopCardUid !== null &&
                              entry.uid === onlineSweep.throwTopCardUid;
                            const flyClass = isThrownTop
                              ? onlineSweep.throwFrom === 'bottom'
                                ? 'animate-card-throw-bottom'
                                : 'animate-card-throw-top'
                              : '';
                            return (
                              <div
                                key={entry.uid}
                                className={`absolute ${stackPosClass} ${flyClass}`}
                              >
                                <MatchboxCard
                                  brand={entry.brand}
                                  size="lg"
                                  highlighted={
                                    onlineSweep.phase !== 'throw' && idx === arr.length - 1
                                  }
                                />
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-3 px-3.5 py-1 rounded-full bg-[#F59E0B] text-[#14181F] text-xs font-extrabold shadow-md animate-match-flash">
                          MATCH! {onlineSweep.winnerName} +{onlineSweep.lootCount} Cards
                        </div>
                      </>
                    ) : showOnlineReveal ? (
                      renderMatchRevealShowcase(onlineMatchReveal)
                    ) : (
                      <>
                        <div className="relative w-32 h-40 flex items-center justify-center">
                          {activePile.length === 0 ? (
                            <div className="w-24 h-34 rounded-lg border-2 border-dashed border-white/25 flex flex-col items-center justify-center text-center p-2">
                              <span className="text-xs text-white/80 font-medium">Empty Pile</span>
                              <span className="text-[11px] text-white/60 mt-1">
                                Throw First Card
                              </span>
                            </div>
                          ) : (
                            activePile.slice(-3).map((entry, idx, arr) => {
                              const fromTop = arr.length - 1 - idx;
                              const stackPosClass =
                                fromTop === 2
                                  ? '-translate-y-1.5 z-10'
                                  : fromTop === 1
                                    ? '-translate-y-0.5 z-20'
                                    : 'translate-y-0 z-30';
                              const isFlyingTop =
                                idx === arr.length - 1 && onlineFlyingCard?.uid === entry.uid;
                              const flyClass = isFlyingTop
                                ? onlineFlyingCard.side === 'bottom'
                                  ? 'animate-card-throw-bottom'
                                  : 'animate-card-throw-top'
                                : '';
                              return (
                                <div
                                  key={entry.uid}
                                  className={`absolute ${stackPosClass} ${flyClass}`}
                                >
                                  <MatchboxCard brand={entry.brand} size="lg" />
                                </div>
                              );
                            })
                          )}
                        </div>

                        <div className="mt-4 flex items-center gap-3 text-xs text-white/85 font-mono-num">
                          <span>Table Pile: {activePile.length} Cards</span>
                          {activeTopCard && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>
                                Top: {BRAND_MAP[activeTopCard.brand]?.name || activeTopCard.brand} (
                                {activeTopCard.playedByName})
                              </span>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="bg-black/35 border border-white/15 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="relative">
                      {mySeat && mySeat.cardCount > 0 ? (
                        <MatchboxCard
                          brand="nandi_red"
                          faceDown
                          size="sm"
                          onClick={!onlineMem && isMyTurn && uid ? handleOnlinePlayMove : undefined}
                          className={
                            !onlineMem && isMyTurn
                              ? 'ring-2 ring-[#F59E0B] hover:-translate-y-1 transition-transform'
                              : 'opacity-75'
                          }
                        />
                      ) : (
                        <div className="w-14 h-20 rounded-md border border-dashed border-red-300/60 flex items-center justify-center text-[10px] text-red-200 text-center px-1">
                          0 Cards
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-bold text-white">{playerName} (You)</div>
                      {onlineMem ? (
                        <div className="flex items-baseline gap-2.5">
                          <span className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                            {onlineMem.scores[playerId] || 0} Won
                          </span>
                          <span className="text-xs text-white/70 font-mono-num">
                            Reserve: {mySeat?.cardCount ?? totalMyCards}
                          </span>
                        </div>
                      ) : (
                        <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                          {mySeat?.cardCount ?? totalMyCards} Cards
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {room.status === 'playing' ? (
                      onlineMem ? (
                        <span
                          className={`px-4 py-2 rounded-xl font-display font-bold text-xs border ${
                            (onlineMem.phase === 'ask' && onlineMem.askerIndex === mySeatIdx) ||
                            (onlineMem.phase === 'guess' && onlineMem.guesserIndex === mySeatIdx)
                              ? 'bg-[#F59E0B] text-[#14181F] border-[#F59E0B]'
                              : 'bg-black/35 text-white/80 border-white/15'
                          }`}
                        >
                          {onlineMem.phase === 'reveal'
                            ? 'Memorize Cards'
                            : onlineMem.phase === 'ask' && onlineMem.askerIndex === mySeatIdx
                              ? 'Your Turn: Tap Card to Ask'
                              : onlineMem.phase === 'guess' && onlineMem.guesserIndex === mySeatIdx
                                ? 'Your Turn: Guess Card'
                                : onlineMem.phase === 'result'
                                  ? 'Revealing Card...'
                                  : 'Opponent Turn...'}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={!isMyTurn || !uid}
                          onClick={handleOnlinePlayMove}
                          className={`px-6 py-3 rounded-xl font-display font-bold text-sm transition-all cursor-pointer ${
                            isMyTurn
                              ? 'bg-[#D9381E] hover:bg-[#be2e17] text-white shadow-lg active:scale-95'
                              : 'bg-white/15 text-white/55 cursor-not-allowed'
                          }`}
                        >
                          {isMyTurn ? 'Throw Card' : 'Opponent Turn...'}
                        </button>
                      )
                    ) : (
                      <>
                        {room.hostId === playerId && (
                          <button
                            type="button"
                            disabled={onlineBusy || !uid}
                            onClick={() =>
                              uid &&
                              void handleOnlineAction(() => startOnlineMatch(room.code, uid))
                            }
                            className="px-5 py-2.5 rounded-lg bg-[#D9381E] hover:bg-[#be2e17] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
                          >
                            <RotateCcw className="w-4 h-4" />
                            <span>Play Again</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={onOpenVillage}
                          className="px-4 py-2.5 rounded-lg bg-[#F59E0B] hover:bg-[#d97706] text-[#14181F] text-sm font-bold flex items-center gap-2 cursor-pointer"
                        >
                          <Trees className="w-4 h-4" />
                          <span>Go for Card Search in Village</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      );
    }

    if (localStatus !== 'setup') {
      const mySeat = seats[0];
      const otherSeats = seats.slice(1);
      const isPlayer1Turn =
        localStatus === 'playing' &&
        ruleMode === 'classic' &&
        turnIndex === 0 &&
        !localBotPause;
      const showLocalReveal = localMatchReveal && centerPile.length === 0 && !localSweep;
      const activeLocalMem = ruleMode === 'memory' ? localMemory : null;

      return (
        <div className="felt-table border-[6px] border-[#3D2417] rounded-2xl p-4 sm:p-6 shadow-xl space-y-5 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-white/80 flex items-center gap-2">
              <span>{category === 'bots' ? 'VS Computer' : 'Local Pass & Play'}</span>
              <span aria-hidden="true">·</span>
              <span>
                {ruleMode === 'memory'
                  ? `Memory Guess (${activeLocalMem?.cardsPerPlayer ?? memoryCardsPerPlayer} each)`
                  : 'Classic Match-to-Win'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                clearLocalAnimTimers();
                setLocalMatchReveal(null);
                setLocalSweep(null);
                setLocalFlyingCard(null);
                setLocalBotPause(false);
                setLocalMemory(null);
                setLocalStatus('setup');
              }}
              className="px-3 py-1.5 rounded-lg bg-black/30 hover:bg-black/45 border border-white/15 text-xs font-medium text-white cursor-pointer"
            >
              Change Mode
            </button>
          </div>

          <div
            className={`grid gap-3 ${
              otherSeats.length === 1
                ? 'grid-cols-1 max-w-md mx-auto w-full'
                : otherSeats.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-3'
            }`}
          >
            {otherSeats.map((seat) => {
              const seatIdx = seats.findIndex((s) => s.id === seat.id);
              const isSeatTurn = activeLocalMem
                ? localStatus === 'playing' &&
                  ((activeLocalMem.phase === 'ask' && activeLocalMem.askerIndex === seatIdx) ||
                    (activeLocalMem.phase === 'guess' && activeLocalMem.guesserIndex === seatIdx))
                : localStatus === 'playing' && turnIndex === seatIdx;
              return (
                <div
                  key={seat.id}
                  className={`rounded-xl px-4 py-3 border transition-colors flex items-center justify-between gap-3 ${
                    isSeatTurn
                      ? 'bg-black/45 border-[#F59E0B]'
                      : 'bg-black/25 border-white/15'
                  }`}
                >
                  <div>
                    <div className="text-sm font-bold text-white">{seat.name}</div>
                    <div className="text-xs text-white/75 font-mono-num mt-0.5">
                      {activeLocalMem
                        ? `${activeLocalMem.scores[seat.id] || 0} Won`
                        : `${seat.deck.length} Cards`}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!activeLocalMem && !seat.isBot && localStatus === 'playing' && (
                      <button
                        type="button"
                        disabled={!isSeatTurn}
                        onClick={() => executeLocalPlay(seatIdx)}
                        className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          isSeatTurn
                            ? 'bg-[#D9381E] text-white'
                            : 'bg-white/15 text-white/50 cursor-not-allowed'
                        }`}
                      >
                        Throw
                      </button>
                    )}
                    {activeLocalMem && (
                      <span className="text-xs font-medium text-white/80">
                        {activeLocalMem.phase === 'reveal'
                          ? 'Studying...'
                          : activeLocalMem.askerIndex === seatIdx
                            ? activeLocalMem.phase === 'ask'
                              ? 'Asking...'
                              : 'Asker'
                            : activeLocalMem.guesserIndex === seatIdx
                              ? activeLocalMem.phase === 'guess'
                                ? 'Guessing...'
                                : 'Guesser'
                              : seat.isBot
                                ? 'Bot'
                                : 'Waiting'}
                      </span>
                    )}
                    {!activeLocalMem && seat.isBot && (
                      <span className="text-xs font-medium text-white/75">
                        {isSeatTurn ? 'Playing...' : seat.deck.length === 0 ? 'Out' : 'Bot'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {banner && (
            <div
              className={`text-center py-2 px-4 rounded-lg text-sm font-semibold border ${
                banner.type === 'match' || banner.type === 'win'
                  ? 'bg-[#F59E0B]/20 border-[#F59E0B]/60 text-[#FDE68A]'
                  : banner.type === 'penalty'
                    ? 'bg-red-950/70 border-red-400/50 text-red-200'
                    : 'bg-black/30 border-white/15 text-white/90'
              }`}
            >
              {banner.text}
            </div>
          )}

          {activeLocalMem ? (
            renderMemoryBoard({
              ms: activeLocalMem,
              playersList: seats,
              status: localStatus === 'finished' ? 'finished' : 'playing',
              isOnline: false,
              canControlHide: true,
              onHide: handleLocalMemoryHide,
              onAsk: handleLocalMemoryAsk,
              onGuess: handleLocalMemoryGuess,
              onNext: handleLocalMemoryNextTurn,
            })
          ) : (
            <div className="flex flex-col items-center justify-center py-4 min-h-[220px]">
              {localSweep ? (
                <>
                  <div
                    className={`relative w-32 h-40 flex items-center justify-center ${
                      localSweep.phase === 'sweep'
                        ? localSweep.sweepTo === 'bottom'
                          ? 'animate-pile-sweep-bottom'
                          : 'animate-pile-sweep-top'
                        : ''
                    }`}
                  >
                    {localSweep.cards.slice(-3).map((entry, idx, arr) => {
                      const fromTop = arr.length - 1 - idx;
                      const stackPosClass =
                        fromTop === 2
                          ? '-translate-y-1.5 z-10'
                          : fromTop === 1
                            ? '-translate-y-0.5 z-20'
                            : 'translate-y-0 z-30';
                      const isThrownTop =
                        localSweep.phase === 'throw' &&
                        localSweep.throwTopCardUid !== null &&
                        entry.uid === localSweep.throwTopCardUid;
                      const flyClass = isThrownTop
                        ? localSweep.throwFrom === 'bottom'
                          ? 'animate-card-throw-bottom'
                          : 'animate-card-throw-top'
                        : '';
                      return (
                        <div
                          key={entry.uid}
                          className={`absolute ${stackPosClass} ${flyClass}`}
                        >
                          <MatchboxCard
                            brand={entry.brand}
                            size="lg"
                            highlighted={localSweep.phase !== 'throw' && idx === arr.length - 1}
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-3 px-3.5 py-1 rounded-full bg-[#F59E0B] text-[#14181F] text-xs font-extrabold shadow-md animate-match-flash">
                    MATCH! {localSweep.winnerName} +{localSweep.lootCount} Cards
                  </div>
                </>
              ) : showLocalReveal ? (
                renderMatchRevealShowcase(localMatchReveal)
              ) : (
                <>
                  <div className="relative w-32 h-40 flex items-center justify-center">
                    {centerPile.length === 0 ? (
                      <div className="w-24 h-34 rounded-lg border-2 border-dashed border-white/25 flex flex-col items-center justify-center text-center p-2">
                        <span className="text-xs text-white/80 font-medium">Empty Pile</span>
                        <span className="text-[11px] text-white/60 mt-1">Throw a Card</span>
                      </div>
                    ) : (
                      centerPile.slice(-3).map((entry, idx, arr) => {
                        const fromTop = arr.length - 1 - idx;
                        const stackPosClass =
                          fromTop === 2
                            ? '-translate-y-1.5 z-10'
                            : fromTop === 1
                              ? '-translate-y-0.5 z-20'
                              : 'translate-y-0 z-30';
                        const isFlyingTop =
                          idx === arr.length - 1 && localFlyingCard?.uid === entry.uid;
                        const flyClass = isFlyingTop
                          ? localFlyingCard.side === 'bottom'
                            ? 'animate-card-throw-bottom'
                            : 'animate-card-throw-top'
                          : '';
                        return (
                          <div
                            key={entry.uid}
                            className={`absolute ${stackPosClass} ${flyClass}`}
                          >
                            <MatchboxCard brand={entry.brand} size="lg" />
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="mt-4 flex items-center gap-3 text-xs text-white/85 font-mono-num">
                    <span>Table Pile: {centerPile.length} Cards</span>
                    {activeTopCard && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Top: {BRAND_MAP[activeTopCard.brand]?.name || activeTopCard.brand} (
                          {activeTopCard.playedByName})
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="bg-black/35 border border-white/15 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {mySeat && mySeat.deck.length > 0 ? (
                <MatchboxCard
                  brand="nandi_red"
                  faceDown
                  size="sm"
                  onClick={!activeLocalMem && isPlayer1Turn ? () => executeLocalPlay(0) : undefined}
                  className={
                    !activeLocalMem && isPlayer1Turn
                      ? 'ring-2 ring-[#F59E0B] hover:-translate-y-1 transition-transform'
                      : 'opacity-75'
                  }
                />
              ) : (
                <div className="w-14 h-20 rounded-md border border-dashed border-red-300/60 flex items-center justify-center text-[10px] text-red-200 text-center px-1">
                  0 Cards
                </div>
              )}

              <div>
                <div className="text-sm font-bold text-white">{mySeat?.name} (You)</div>
                {activeLocalMem ? (
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                      {activeLocalMem.scores[playerId] || 0} Won
                    </span>
                    <span className="text-xs text-white/70 font-mono-num">
                      Deck: {mySeat?.deck.length ?? totalMyCards}
                    </span>
                  </div>
                ) : (
                  <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                    {mySeat?.deck.length ?? totalMyCards} Cards
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {localStatus === 'playing' ? (
                activeLocalMem ? (
                  <span
                    className={`px-4 py-2 rounded-xl font-display font-bold text-xs border ${
                      (activeLocalMem.phase === 'ask' && activeLocalMem.askerIndex === 0) ||
                      (activeLocalMem.phase === 'guess' && activeLocalMem.guesserIndex === 0)
                        ? 'bg-[#F59E0B] text-[#14181F] border-[#F59E0B]'
                        : 'bg-black/35 text-white/80 border-white/15'
                    }`}
                  >
                    {activeLocalMem.phase === 'reveal'
                      ? 'Memorize Cards'
                      : category === 'local'
                        ? activeLocalMem.phase === 'ask'
                          ? `${seats[activeLocalMem.askerIndex]?.name}: Tap a Card`
                          : activeLocalMem.phase === 'guess'
                            ? `${seats[activeLocalMem.guesserIndex]?.name}: Guess Card`
                            : 'Revealing Card...'
                        : activeLocalMem.phase === 'ask' && activeLocalMem.askerIndex === 0
                          ? 'Your Turn: Tap a Card'
                          : activeLocalMem.phase === 'guess' && activeLocalMem.guesserIndex === 0
                            ? 'Your Turn: Guess Card'
                            : activeLocalMem.phase === 'result'
                              ? 'Revealing Card...'
                              : 'Bot Turn...'}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={!isPlayer1Turn}
                    onClick={() => executeLocalPlay(0)}
                    className={`px-6 py-3 rounded-xl font-display font-bold text-sm transition-all cursor-pointer ${
                      isPlayer1Turn
                        ? 'bg-[#D9381E] hover:bg-[#be2e17] text-white shadow-lg active:scale-95'
                        : 'bg-white/15 text-white/55 cursor-not-allowed'
                    }`}
                  >
                    {isPlayer1Turn ? 'Throw Card' : 'Opponent Turn...'}
                  </button>
                )
              ) : (
                <>
                  {totalMyCards > 0 && (
                    <button
                      type="button"
                      onClick={startOfflineMatch}
                      className="px-5 py-2.5 rounded-lg bg-[#D9381E] hover:bg-[#be2e17] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>Play Again</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenVillage}
                    className="px-4 py-2.5 rounded-lg bg-[#F59E0B] hover:bg-[#d97706] text-[#14181F] text-sm font-bold flex items-center gap-2 cursor-pointer"
                  >
                    <Trees className="w-4 h-4" />
                    <span>Go for Card Search in Village</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      );
    }

    // Crisp Game Lobby
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 bg-white border border-[#E4DFD3] rounded-2xl p-5 sm:p-6 space-y-5 shadow-xs flex flex-col justify-between">
          <div className="space-y-5">
            {category !== 'online' && (
              <>
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-[#5A6270]">
                    Rule
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setRuleMode('classic')}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        ruleMode === 'classic'
                          ? 'bg-[#FFF5F2] border-[#D9381E] text-[#14181F]'
                          : 'bg-[#FAF9F5] border-[#E4DFD3] text-[#5A6270] hover:border-[#C9C1B0]'
                      }`}
                    >
                      <div className="text-sm font-bold text-[#14181F]">Classic</div>
                      <div className="text-xs text-[#5A6270] mt-0.5">
                        Match top card to sweep
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRuleMode('memory')}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        ruleMode === 'memory'
                          ? 'bg-[#FFF5F2] border-[#D9381E] text-[#14181F]'
                          : 'bg-[#FAF9F5] border-[#E4DFD3] text-[#5A6270] hover:border-[#C9C1B0]'
                      }`}
                    >
                      <div className="text-sm font-bold text-[#14181F]">Memory Guess</div>
                      <div className="text-xs text-[#5A6270] mt-0.5">
                        Flip in place, ask &amp; guess
                      </div>
                    </button>
                  </div>
                </div>

                {category === 'bots' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-[#5A6270]">
                        Players
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setBotCount(1)}
                          className={`flex-1 py-2.5 rounded-lg border text-sm font-semibold cursor-pointer ${
                            botCount === 1
                              ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                              : 'bg-[#FAF9F5] text-[#5A6270] border-[#E4DFD3]'
                          }`}
                        >
                          1 vs 1
                        </button>
                        <button
                          type="button"
                          onClick={() => setBotCount(3)}
                          className={`flex-1 py-2.5 rounded-lg border text-sm font-semibold cursor-pointer ${
                            botCount === 3
                              ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                              : 'bg-[#FAF9F5] text-[#5A6270] border-[#E4DFD3]'
                          }`}
                        >
                          4 Players
                        </button>
                      </div>
                    </div>
                    {ruleMode === 'memory' ? (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[#5A6270]">
                          Cards / Player ({memoryCardsPerPlayer} ={' '}
                          {memoryCardsPerPlayer * (botCount + 1)} total)
                        </label>
                        <div className="flex items-center gap-1.5">
                          {([10, 15, 20, 25] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setMemoryCardsPerPlayer(cnt)}
                              className={`px-2 py-1 rounded text-xs font-bold border cursor-pointer ${
                                memoryCardsPerPlayer === cnt
                                  ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                                  : 'bg-[#FAF9F5] text-[#5A6270] border-[#E4DFD3]'
                              }`}
                            >
                              {cnt}
                            </button>
                          ))}
                          <input
                            type="range"
                            min={5}
                            max={30}
                            value={memoryCardsPerPlayer}
                            onChange={(e) => setMemoryCardsPerPlayer(Number(e.target.value))}
                            className="flex-1 accent-[#D9381E]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[#5A6270]">
                          Opponent Stack ({friendStartCards})
                        </label>
                        <input
                          type="range"
                          min={15}
                          max={60}
                          value={friendStartCards}
                          onChange={(e) => setFriendStartCards(Number(e.target.value))}
                          className="w-full accent-[#D9381E] mt-2"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[#5A6270]">
                          Players
                        </label>
                        <div className="flex gap-2">
                          {([2, 3, 4] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setLocalPlayerCount(cnt)}
                              className={`flex-1 py-2 rounded-lg border text-sm font-semibold cursor-pointer ${
                                localPlayerCount === cnt
                                  ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                                  : 'bg-[#FAF9F5] text-[#5A6270] border-[#E4DFD3]'
                              }`}
                            >
                              {cnt}P
                            </button>
                          ))}
                        </div>
                      </div>

                      {ruleMode === 'memory' ? (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-[#5A6270]">
                            Cards / Player ({memoryCardsPerPlayer} ={' '}
                            {memoryCardsPerPlayer * localPlayerCount} total)
                          </label>
                          <div className="flex items-center gap-1.5">
                            {([10, 15, 20, 25] as const).map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                onClick={() => setMemoryCardsPerPlayer(cnt)}
                                className={`px-2 py-1 rounded text-xs font-bold border cursor-pointer ${
                                  memoryCardsPerPlayer === cnt
                                    ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                                    : 'bg-[#FAF9F5] text-[#5A6270] border-[#E4DFD3]'
                                }`}
                              >
                                {cnt}
                              </button>
                            ))}
                            <input
                              type="range"
                              min={5}
                              max={30}
                              value={memoryCardsPerPlayer}
                              onChange={(e) => setMemoryCardsPerPlayer(Number(e.target.value))}
                              className="flex-1 accent-[#D9381E]"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-[#5A6270]">
                            Friend Stack ({friendStartCards})
                          </label>
                          <input
                            type="range"
                            min={15}
                            max={60}
                            value={friendStartCards}
                            onChange={(e) => setFriendStartCards(Number(e.target.value))}
                            className="w-full accent-[#D9381E] mt-2"
                          />
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {Array.from({ length: localPlayerCount - 1 }).map((_, idx) => (
                        <input
                          key={idx}
                          type="text"
                          maxLength={20}
                          value={friendNames[idx] || ''}
                          onChange={(e) => {
                            const next = [...friendNames];
                            next[idx] = e.target.value;
                            setFriendNames(next);
                          }}
                          placeholder={`Player ${idx + 2}`}
                          className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-lg px-3 py-2 text-sm text-[#14181F] focus:outline-none focus:border-[#D9381E]"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {category === 'online' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-[#5A6270]">
                  <span className={onlineReady ? 'text-[#0F4A33] font-semibold' : ''}>
                    Online Ready · ID: <span className="font-mono-num">{playerId}</span>
                  </span>
                  <span className="font-mono-num font-bold text-[#0F4A33]">
                    {totalMyCards} Cards
                  </span>
                </div>

                {onlineError && (
                  <div className="bg-red-50 border border-red-200 text-red-800 text-sm rounded-xl px-4 py-2.5">
                    {onlineError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-bold text-[#14181F]">Host Room</div>
                      <div className="flex items-center gap-1 bg-white p-0.5 rounded-md border border-[#E4DFD3]">
                        <button
                          type="button"
                          onClick={() => setRuleMode('classic')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                            ruleMode === 'classic'
                              ? 'bg-[#D9381E] text-white'
                              : 'text-[#5A6270]'
                          }`}
                        >
                          Classic
                        </button>
                        <button
                          type="button"
                          onClick={() => setRuleMode('memory')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                            ruleMode === 'memory'
                              ? 'bg-[#D9381E] text-white'
                              : 'text-[#5A6270]'
                          }`}
                        >
                          Memory
                        </button>
                      </div>
                    </div>
                    {ruleMode === 'memory' && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#5A6270]">
                        <span className="font-semibold">Cards / Player: {memoryCardsPerPlayer}</span>
                        <div className="flex items-center gap-1">
                          {([10, 15, 20, 25] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setMemoryCardsPerPlayer(cnt)}
                              className={`px-1.5 py-0.5 rounded font-bold border cursor-pointer ${
                                memoryCardsPerPlayer === cnt
                                  ? 'bg-[#0F4A33] text-white border-[#0F4A33]'
                                  : 'bg-white text-[#5A6270] border-[#E4DFD3]'
                              }`}
                            >
                              {cnt}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={onlineBusy || totalMyCards < 1}
                      onClick={() =>
                        void handleOnlineAction(async () => {
                          const code = await createOnlineRoom({
                            uid,
                            playerName,
                            inventory,
                            ruleMode,
                            cardsPerPlayer: memoryCardsPerPlayer,
                          });
                          try {
                            sessionStorage.setItem('matchbox_active_room', code);
                          } catch {
                            // ignore
                          }
                          setActiveRoomCode(code);
                        })
                      }
                      className="w-full py-2.5 rounded-lg bg-[#D9381E] hover:bg-[#be2e17] disabled:opacity-45 text-white text-sm font-semibold cursor-pointer"
                    >
                      {onlineBusy ? 'Creating...' : 'Create Room'}
                    </button>
                  </div>

                  <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-4 space-y-3">
                    <div className="text-sm font-bold text-[#14181F]">Join Room</div>
                    <input
                      type="text"
                      maxLength={8}
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      placeholder="ROOM CODE"
                      className="w-full bg-white border border-[#E4DFD3] rounded-lg px-3 py-2 text-sm font-mono-num uppercase tracking-wider text-[#14181F] focus:outline-none focus:border-[#0F4A33]"
                    />
                    <button
                      type="button"
                      disabled={onlineBusy || !joinCodeInput.trim() || totalMyCards < 1}
                      onClick={() =>
                        void handleOnlineAction(async () => {
                          const code = await joinOnlineRoom({
                            code: joinCodeInput,
                            uid,
                            playerName,
                            inventory,
                          });
                          try {
                            sessionStorage.setItem('matchbox_active_room', code);
                          } catch {
                            // ignore
                          }
                          setActiveRoomCode(code);
                        })
                      }
                      className="w-full py-2.5 rounded-lg bg-[#0F4A33] hover:bg-[#0c3c29] disabled:opacity-45 text-white text-sm font-semibold cursor-pointer"
                    >
                      {onlineBusy ? 'Joining...' : 'Join Room'}
                    </button>
                  </div>
                </div>

                {/* Friends & Requests Management */}
                <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#14181F] flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-[#0F4A33]" />
                      <span>Friends ({acceptedFriends.length})</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={40}
                        value={friendIdInput}
                        onChange={(e) => setFriendIdInput(e.target.value)}
                        placeholder="Friend ID (mb_...)"
                        className="w-36 bg-white border border-[#E4DFD3] rounded-lg px-2.5 py-1 text-xs font-mono-num text-[#14181F] focus:outline-none focus:border-[#0F4A33]"
                      />
                      <button
                        type="button"
                        disabled={friendActionBusy === 'by_id' || !friendIdInput.trim()}
                        onClick={() => void handleAddFriendById()}
                        className="px-2.5 py-1 rounded-lg bg-[#0F4A33] hover:bg-[#0c3c29] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {friendStatusMsg && (
                    <div className="text-xs font-medium text-[#0F4A33]">{friendStatusMsg}</div>
                  )}

                  {incomingFriendRequests.length > 0 && (
                    <div className="space-y-1.5">
                      {incomingFriendRequests.map((req) => (
                        <div
                          key={req.id}
                          className="bg-white border border-[#F59E0B]/50 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span>
                            <span className="font-bold text-[#14181F]">{req.friendName}</span> sent a
                            friend request
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={friendActionBusy === req.id}
                              onClick={() => void onAcceptFriendRequest(req.id)}
                              className="px-2.5 py-1 rounded bg-[#0F4A33] text-white font-semibold cursor-pointer"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={friendActionBusy === req.id}
                              onClick={() => void onRemoveFriendship(req.id)}
                              className="p-1 rounded bg-[#F6F4EE] text-[#5A6270] cursor-pointer"
                              aria-label="Decline Request"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {acceptedFriends.length === 0 ? (
                    <p className="text-xs text-[#5A6270]">
                      Add friends using their Player ID, from the Ranks tab, or inside an Online room so you can invite them directly without typing room codes.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {acceptedFriends.map((f) => (
                        <span
                          key={f.id}
                          className="inline-flex items-center gap-1.5 bg-white border border-[#E4DFD3] rounded-lg px-2.5 py-1 text-xs font-semibold text-[#14181F]"
                        >
                          <span>{f.friendName}</span>
                          <span className="font-mono-num text-[10px] text-[#5A6270]">
                            ({f.friendUid.slice(-4)})
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 flex flex-wrap items-center gap-2.5 border-t border-[#F0ECE2]">
            {category !== 'online' && totalMyCards > 0 && (
              <button
                type="button"
                onClick={startOfflineMatch}
                className="flex-1 sm:flex-none px-5 py-3 rounded-xl bg-[#D9381E] hover:bg-[#be2e17] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>Play ({totalMyCards})</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenVillage}
              className={`flex-1 sm:flex-none px-4 py-3 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                totalMyCards === 0
                  ? 'bg-[#D9381E] hover:bg-[#be2e17] text-white'
                  : 'bg-[#0F4A33] hover:bg-[#0c3c29] text-white'
              }`}
            >
              <Trees className="w-4 h-4 text-[#F59E0B]" />
              <span>
                {totalMyCards === 0 ? '0 Cards — Village Search' : 'Village Search'}
              </span>
            </button>
          </div>
        </div>

        {/* Right Side: Emerald Felt Deck (All 21 Real Cards) */}
        <div className="lg:col-span-5 felt-table border-[6px] border-[#3D2417] rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-4 text-white shadow-xl">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-[#FDE68A] uppercase tracking-wider">
              Your Stack (21 Cards)
            </span>
            <span className="font-mono-num text-3xl font-extrabold text-white">
              {totalMyCards}
            </span>
          </div>

          <div className="flex items-center justify-center py-2 gap-3">
            <MatchboxCard brand="nandi_red" size="sm" />
            <MatchboxCard brand="maa_safety" size="sm" />
            <MatchboxCard brand="coolie_blue" size="sm" />
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] max-h-56 overflow-y-auto pr-1">
            {MATCHBOX_BRANDS.map((b) => (
              <div
                key={b.id}
                className="bg-black/25 border border-white/10 rounded-lg px-2 py-1.5 flex items-center justify-between gap-1"
              >
                <span className="text-white/85 truncate">{b.name}</span>
                <span className="font-mono-num font-bold text-[#FDE68A]">
                  {inventory[b.id] || 0}
                </span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenVillage}
            className="w-full py-2.5 rounded-xl bg-black/30 hover:bg-black/45 border border-white/15 text-xs font-semibold text-[#FDE68A] cursor-pointer transition-colors"
          >
            Go for Card Search in Village &rarr;
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {(!isOnlinePlaying || onlineRoom?.status === 'lobby') && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!isOnlinePlaying && localStatus === 'setup' ? (
            <div className="grid grid-cols-3 sm:inline-grid gap-1 p-1 bg-white border border-[#E4DFD3] rounded-xl shadow-xs">
              <button
                type="button"
                onClick={() => setCategory('bots')}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'bots'
                    ? 'bg-[#D9381E] text-white'
                    : 'text-[#5A6270] hover:text-[#14181F]'
                }`}
              >
                <Bot className="w-4 h-4 shrink-0" />
                <span>VS Bot</span>
              </button>
              <button
                type="button"
                onClick={() => setCategory('local')}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'local'
                    ? 'bg-[#D9381E] text-white'
                    : 'text-[#5A6270] hover:text-[#14181F]'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Pass &amp; Play</span>
              </button>
              <button
                type="button"
                onClick={() => setCategory('online')}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'online'
                    ? 'bg-[#D9381E] text-white'
                    : 'text-[#5A6270] hover:text-[#14181F]'
                }`}
              >
                <Wifi className="w-4 h-4 shrink-0" />
                <span>Online</span>
              </button>
            </div>
          ) : (
            <div />
          )}

          {/* Direct Inline Player Name Editor */}
          <div className="bg-white border border-[#E4DFD3] rounded-xl px-3 py-1.5 flex items-center gap-2 shadow-xs">
            {editingName ? (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  maxLength={24}
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') saveEditedName();
                    if (e.key === 'Escape') {
                      setDraftName(playerName);
                      setEditingName(false);
                    }
                  }}
                  autoFocus
                  className="w-32 sm:w-40 bg-[#FAF9F5] border border-[#D9381E] rounded-md px-2 py-1 text-xs font-semibold text-[#14181F] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={saveEditedName}
                  className="p-1 rounded-md bg-[#D9381E] text-white cursor-pointer"
                  aria-label="Save Name"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <span className="text-xs text-[#5A6270]">Name:</span>
                <span className="text-xs font-bold text-[#14181F] max-w-[130px] truncate">
                  {playerName}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setDraftName(playerName);
                    setEditingName(true);
                  }}
                  className="p-1 rounded-md text-[#5A6270] hover:text-[#14181F] hover:bg-[#F6F4EE] cursor-pointer"
                  aria-label="Edit Player Name"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {renderPlayableTable()}
    </div>
  );
};
