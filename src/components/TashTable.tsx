import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Copy,
  Eye,
  EyeOff,
  HelpCircle,
  Lock,
  LogOut,
  Pencil,
  Play,
  RotateCcw,
  Send,
  Shuffle,
  Sparkles,
  Star,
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
  DeciderCard,
  DeciderGameState,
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
  chooseOnlineDeciderStarter,
  confirmOnlineDeciderHide,
  createOnlineRoom,
  guessOnlineMemoryCard,
  hideOnlineMemoryCards,
  joinOnlineRoom,
  leaveOnlineRoom,
  mixupOnlineDeck,
  moveOnlineDeciderTarget,
  pickOnlineDeciderCard,
  playOnlineCard,
  resolveOnlineDecider,
  setOnlineCardsPerPlayer,
  setOnlineRuleMode,
  shuffleOnlineDeciderStack,
  startOnlineMatch,
  subscribeOnlineRoom,
  syncOnlineInventory,
  triggerOnlineThappa,
  updateOnlineLobbyName,
} from '../services/roomService';
import {
  type FriendshipItem,
  sendFriendRequestByPlayerId,
  sendRoomInvite,
  subscribeSentRoomInvites,
} from '../services/friendService';
import { MatchboxCard } from './MatchboxCard';
import { InteractiveCardGaddi, type ThrowVector } from './InteractiveCardGaddi';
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
  origin?: ThrowVector;
}

interface SweepVisualState {
  id: string;
  cards: PlayedCardEntry[];
  throwTopCardUid: string | null;
  throwFrom: 'bottom' | 'top';
  throwOrigin?: ThrowVector;
  sweepTargetVector?: ThrowVector;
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

  // Inline player name editing & rules modal
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(playerName);
  const [showRulesModal, setShowRulesModal] = useState(false);

  // Local / Bots match state
  const [localStatus, setLocalStatus] = useState<'setup' | 'playing' | 'finished'>('setup');
  const [seats, setSeats] = useState<LocalSeat[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [centerPile, setCenterPile] = useState<PlayedCardEntry[]>([]);
  const [localMemory, setLocalMemory] = useState<MemoryGameState | null>(null);
  const [localDecider, setLocalDecider] = useState<DeciderGameState | null>(null);
  const [localDeciderPrivacyOpen, setLocalDeciderPrivacyOpen] = useState(false);
  const [localDealStep, setLocalDealStep] = useState(0);
  const [localMixupFlashId, setLocalMixupFlashId] = useState<string | null>(null);
  const [deciderMixing, setDeciderMixing] = useState(false);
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
  const localPileRef = useRef<HTMLDivElement | null>(null);
  const localGaddiRef = useRef<HTMLDivElement | null>(null);

  // Online Firestore room state
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem('matchbox_active_room');
    } catch {
      return null;
    }
  });
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineDealStep, setOnlineDealStep] = useState(0);
  const [onlineMixupFlash, setOnlineMixupFlash] = useState(false);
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
  const onlinePileRef = useRef<HTMLDivElement | null>(null);
  const onlineGaddiRef = useRef<HTMLDivElement | null>(null);
  const lastSpokenWinTsRef = useRef<number>(0);
  const lastSpokenMemoryKeyRef = useRef<string>('');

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

  const computeGaddiVector = useCallback(
    (
      gaddiEl: HTMLDivElement | null,
      pileEl: HTMLDivElement | null,
    ): ThrowVector | undefined => {
      if (!gaddiEl || !pileEl) return undefined;
      const g = gaddiEl.getBoundingClientRect();
      const p = pileEl.getBoundingClientRect();
      if (g.width <= 0 || p.width <= 0) return undefined;
      return {
        fromX: Math.round(g.left + g.width / 2 - (p.left + p.width / 2)),
        fromY: Math.round(g.top + g.height / 2 - (p.top + p.height / 2)),
        rot: -6,
      };
    },
    [],
  );

  const triggerLocalFly = useCallback(
    (uidVal: string, side: 'bottom' | 'top', origin?: ThrowVector) => {
      if (localFlyTimerRef.current !== null) {
        window.clearTimeout(localFlyTimerRef.current);
      }
      const resolvedOrigin =
        origin ??
        (side === 'bottom'
          ? computeGaddiVector(localGaddiRef.current, localPileRef.current)
          : undefined);
      setLocalFlyingCard({ uid: uidVal, side, origin: resolvedOrigin });
      localFlyTimerRef.current = window.setTimeout(() => {
        setLocalFlyingCard(null);
      }, 300);
    },
    [computeGaddiVector],
  );

  const triggerOnlineFly = useCallback(
    (uidVal: string, side: 'bottom' | 'top', origin?: ThrowVector) => {
      if (onlineFlyTimerRef.current !== null) {
        window.clearTimeout(onlineFlyTimerRef.current);
      }
      const resolvedOrigin =
        origin ??
        (side === 'bottom'
          ? computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current)
          : undefined);
      setOnlineFlyingCard({ uid: uidVal, side, origin: resolvedOrigin });
      onlineFlyTimerRef.current = window.setTimeout(() => {
        setOnlineFlyingCard(null);
      }, 300);
    },
    [computeGaddiVector],
  );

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

      const resolvedSweepTarget =
        sweep.sweepTargetVector ??
        (sweep.sweepTo === 'bottom'
          ? computeGaddiVector(localGaddiRef.current, localPileRef.current)
          : undefined);

      setLocalSweep({
        ...sweep,
        sweepTargetVector: resolvedSweepTarget,
        phase: hasThrow ? 'throw' : 'hold',
      });

      if (hasThrow) {
        localSweepTimersRef.current.push(
          window.setTimeout(() => {
            soundEngine.playMatchSweep();
            setLocalSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'hold' } : prev));
          }, holdStartMs),
        );
      } else {
        soundEngine.playMatchSweep();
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
    [clearLocalAnimTimers, computeGaddiVector],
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

      const resolvedSweepTarget =
        sweep.sweepTargetVector ??
        (sweep.sweepTo === 'bottom'
          ? computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current)
          : undefined);

      setOnlineSweep({
        ...sweep,
        sweepTargetVector: resolvedSweepTarget,
        phase: hasThrow ? 'throw' : 'hold',
      });

      if (hasThrow) {
        onlineSweepTimersRef.current.push(
          window.setTimeout(() => {
            soundEngine.playMatchSweep();
            setOnlineSweep((prev) => (prev?.id === sweep.id ? { ...prev, phase: 'hold' } : prev));
          }, holdStartMs),
        );
      } else {
        soundEngine.playMatchSweep();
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
    [clearOnlineAnimTimers, computeGaddiVector],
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

  const handleOnlinePlayMove = useCallback((origin?: ThrowVector) => {
    if (!uid || !onlineRoom || onlineRoom.status !== 'playing') return;
    if (onlineRoom.ruleMode !== 'classic') return;
    const currentTurnPlayer = onlineRoom.players[onlineRoom.currentTurnIndex];
    if (!currentTurnPlayer || currentTurnPlayer.id !== uid) return;
    if (currentTurnPlayer.cardCount <= 0 || moveLockRef.current) return;

    soundEngine.unlock();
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
      const resolvedThrowOrigin =
        origin ?? computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current);

      optimisticThrowAtRef.current = Date.now();
      soundEngine.playCardSlap();

      if (isClassicMatch) {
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
            throwOrigin: resolvedThrowOrigin,
            sweepTargetVector: computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current),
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
        triggerOnlineFly(optUid, 'bottom', resolvedThrowOrigin);
        if (onlineMatchReveal && !onlineMatchReveal.wonGame) {
          setOnlineMatchReveal(null);
        }
      }

      setOnlineTopCard(null);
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
    computeGaddiVector,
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
                if (next.ruleMode === 'classic' && next.winnerName && lastSpokenWinTsRef.current !== newEvent.timestamp) {
                  lastSpokenWinTsRef.current = newEvent.timestamp;
                  soundEngine.speakWin(next.winnerName);
                }
              } else if (!(newEvent.winnerId === uid && justThrewLocally)) {
                soundEngine.playCardSlap();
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
                !alreadyStartedOptimistically &&
                !next.deciderState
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
                    throwOrigin:
                      throwFrom === 'bottom'
                        ? computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current)
                        : undefined,
                    sweepTargetVector:
                      sweepTo === 'bottom'
                        ? computeGaddiVector(onlineGaddiRef.current, onlinePileRef.current)
                        : undefined,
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
              if (next.ruleMode === 'classic' && next.winnerName && lastSpokenWinTsRef.current !== newEvent.timestamp) {
                lastSpokenWinTsRef.current = newEvent.timestamp;
                soundEngine.speakWin(next.winnerName);
              }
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

          if (
            next.ruleMode === 'memory' &&
            next.memoryState?.phase === 'result' &&
            next.memoryState.selectedCardIdx !== null &&
            next.memoryState.lastWasCorrect !== null
          ) {
            const cardObj = next.memoryState.board[next.memoryState.selectedCardIdx];
            const memKey = `${next.memoryState.selectedCardIdx}_${next.lastEvent?.timestamp || ''}_${next.memoryState.lastWasCorrect}`;
            if (cardObj && lastSpokenMemoryKeyRef.current !== memKey) {
              lastSpokenMemoryKeyRef.current = memKey;
              soundEngine.speakMemoryResult(next.memoryState.lastWasCorrect);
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
      setLocalDecider(null);
      setLocalDeciderPrivacyOpen(false);
      setLocalDealStep(0);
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
        const botCards = Math.max(5, Math.min(300, friendStartCards));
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
        const oppCards = Math.max(5, Math.min(300, friendStartCards));
        const fDeck = shuffleArray(
          inventoryToShuffledDeck(createCustomCountInventory(oppCards)),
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
    setLocalDecider(null);
    setLocalDeciderPrivacyOpen(false);
    setLocalDealStep(0);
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

  const handleLocalMixupDeck = useCallback(
    (seatIdx: number) => {
      if (
        (localStatus !== 'playing' && localStatus !== 'finished') ||
        ruleMode !== 'classic' ||
        localDecider ||
        localBotPause
      ) {
        return;
      }
      const seat = seats[seatIdx];
      if (!seat || seat.isBot || seat.deck.length <= 1) return;

      const nextSeats = seats.map((s, idx) =>
        idx === seatIdx ? { ...s, deck: shuffleArray(s.deck) } : s,
      );
      soundEngine.unlock();
      soundEngine.playShuffleRiffle();
      setSeats(nextSeats);
      setLocalMixupFlashId(seat.id);
      window.setTimeout(() => {
        setLocalMixupFlashId((prev) => (prev === seat.id ? null : prev));
      }, 620);
    },
    [localStatus, ruleMode, localDecider, localBotPause, seats],
  );

  const handleLocalThappa = useCallback(
    (holderSeatIdx: number) => {
      if (
        localStatus !== 'playing' ||
        ruleMode !== 'classic' ||
        localDecider ||
        localBotPause ||
        localSweep ||
        centerPile.length < 1
      ) {
        return;
      }
      const alive = seats.filter((s) => s.deck.length > 0);
      const holder = seats[holderSeatIdx];
      if (!holder || alive.length !== 1 || alive[0].id !== holder.id) return;

      soundEngine.unlock();
      soundEngine.playCardSlap();

      const nextSeats = seats.map((s) => ({ ...s, deck: [...s.deck] }));
      const nextHolder = nextSeats[holderSeatIdx];
      const deciderStack: DeciderCard[] = centerPile.map((c) => ({
        uid: c.uid,
        brand: c.brand,
        isTarget: false,
      }));
      if (deciderStack.length === 1 && nextHolder.deck.length > 0) {
        const extra = nextHolder.deck.shift()!;
        deciderStack.push({
          uid: `thappa_${Date.now()}_extra`,
          brand: extra,
          isTarget: false,
        });
      }
      if (deciderStack.length < 2) return;

      let chooser: LocalSeat | undefined;
      for (let i = centerPile.length - 1; i >= 0; i--) {
        const cand = nextSeats.find((s) => s.id === centerPile[i].playedById);
        if (cand && cand.id !== holder.id) {
          chooser = cand;
          break;
        }
      }
      if (!chooser) {
        chooser = nextSeats.find((s) => s.id !== holder.id) || holder;
      }

      setSeats(nextSeats);
      const mySeat = nextSeats.find((s) => s.id === playerId);
      if (mySeat) {
        onSyncRef.current(deckToInventory(mySeat.deck));
      }
      setCenterPile([]);
      setLocalMatchReveal(null);
      setLocalDeciderPrivacyOpen(false);
      setLocalDealStep(0);
      setLocalDecider({
        phase: 'choose_card',
        holderId: holder.id,
        holderName: holder.name,
        chooserId: chooser.id,
        chooserName: chooser.name,
        stack: deciderStack,
        targetUid: null,
        targetBrand: null,
        hasDuplicateBrand: false,
        starterSide: null,
        winnerId: null,
        winnerName: null,
      });
      setBanner({
        type: 'info',
        text: `THAPPA! ${holder.name} claimed ${deciderStack.length} cards — ${chooser.name} picks 1 card for Tera-Mera!`,
      });
    },
    [localStatus, ruleMode, localDecider, localBotPause, localSweep, centerPile, seats, playerId],
  );

  const handleLocalDeciderPick = useCallback(
    (targetUid: string) => {
      if (!localDecider || localDecider.phase !== 'choose_card') return;
      const picked = localDecider.stack.find((c) => c.uid === targetUid);
      if (!picked) return;
      const dupCount = localDecider.stack.filter((c) => c.brand === picked.brand).length;
      soundEngine.playCardSlap();
      setLocalDeciderPrivacyOpen(false);
      setBanner({
        type: 'info',
        text: `${localDecider.chooserName} picked ${BRAND_MAP[picked.brand]?.name}${dupCount > 1 ? ' (marked ★)' : ''}. ${localDecider.holderName} hides it now!`,
      });
      setLocalDecider({
        ...localDecider,
        phase: 'arrange',
        stack: localDecider.stack.map((c) => ({ ...c, isTarget: c.uid === targetUid })),
        targetUid: picked.uid,
        targetBrand: picked.brand,
        hasDuplicateBrand: dupCount > 1,
      });
    },
    [localDecider],
  );

  const handleLocalDeciderShuffle = useCallback(() => {
    if (!localDecider || localDecider.phase !== 'arrange') return;
    soundEngine.playShuffleRiffle();
    setDeciderMixing(true);
    window.setTimeout(() => setDeciderMixing(false), 600);
    setLocalDecider({
      ...localDecider,
      stack: shuffleArray(localDecider.stack),
    });
  }, [localDecider]);

  const handleLocalDeciderMove = useCallback(
    (insertIndex: number) => {
      if (!localDecider || localDecider.phase !== 'arrange' || !localDecider.targetUid) return;
      const curIdx = localDecider.stack.findIndex(
        (c) => c.uid === localDecider.targetUid || c.isTarget,
      );
      if (curIdx < 0) return;
      const clamped = Math.max(
        0,
        Math.min(localDecider.stack.length - 1, Math.floor(insertIndex)),
      );
      if (curIdx === clamped) return;
      const nextStack = [...localDecider.stack];
      const [moved] = nextStack.splice(curIdx, 1);
      nextStack.splice(clamped, 0, moved);
      setLocalDecider({ ...localDecider, stack: nextStack });
    },
    [localDecider],
  );

  const handleLocalDeciderConfirmHide = useCallback(() => {
    if (!localDecider || localDecider.phase !== 'arrange' || !localDecider.targetUid) return;
    soundEngine.playCardSlap();
    setBanner({
      type: 'info',
      text: `Hidden! ${localDecider.chooserName}, choose Tera or Mera side to start dealing!`,
    });
    setLocalDecider({ ...localDecider, phase: 'choose_starter' });
  }, [localDecider]);

  const handleLocalDeciderChooseStarter = useCallback(
    (starterSide: 'chooser' | 'holder') => {
      if (!localDecider || localDecider.phase !== 'choose_starter') return;
      const targetIdx = localDecider.stack.findIndex(
        (c) => c.uid === localDecider.targetUid || c.isTarget,
      );
      if (targetIdx < 0) return;
      soundEngine.playCardSlap();
      setLocalDealStep(0);
      const winningSide: 'chooser' | 'holder' =
        targetIdx % 2 === 0 ? starterSide : starterSide === 'chooser' ? 'holder' : 'chooser';
      const winnerId = winningSide === 'holder' ? localDecider.holderId : localDecider.chooserId;
      const winnerName =
        winningSide === 'holder' ? localDecider.holderName : localDecider.chooserName;
      setBanner({
        type: 'info',
        text: `${localDecider.chooserName} called ${starterSide === 'chooser' ? `${localDecider.chooserName} (Mera)` : `${localDecider.holderName} (Tera)`} first — Dealing Tera-Mera!`,
      });
      setLocalDecider({
        ...localDecider,
        phase: 'dealing',
        starterSide,
        winnerId,
        winnerName,
      });
    },
    [localDecider],
  );

  const handleLocalDeciderComplete = useCallback(() => {
    if (!localDecider || localDecider.phase !== 'dealing' || !localDecider.starterSide) return;
    const targetIdx = localDecider.stack.findIndex(
      (c) => c.uid === localDecider.targetUid || c.isTarget,
    );
    if (targetIdx < 0) return;
    const winningSide: 'chooser' | 'holder' =
      targetIdx % 2 === 0
        ? localDecider.starterSide
        : localDecider.starterSide === 'chooser'
          ? 'holder'
          : 'chooser';
    const winUid = winningSide === 'holder' ? localDecider.holderId : localDecider.chooserId;
    const nextSeats = seats.map((s) =>
      s.id === winUid ? { ...s, deck: [...s.deck, ...localDecider.stack.map((c) => c.brand)] } : s,
    );
    const winSeatIdx = nextSeats.findIndex((s) => s.id === winUid);
    const winSeat = winSeatIdx >= 0 ? nextSeats[winSeatIdx] : undefined;
    if (!winSeat) return;

    if (winUid === playerId) {
      biggestLootThisMatchRef.current = Math.max(
        biggestLootThisMatchRef.current,
        localDecider.stack.length,
      );
    }

    setSeats(nextSeats);
    const mySeat = nextSeats.find((s) => s.id === playerId);
    if (mySeat) {
      onSyncRef.current(deckToInventory(mySeat.deck));
    }
    setLocalDecider(null);

    const aliveAfter = nextSeats.filter((s) => s.deck.length > 0);
    if (aliveAfter.length <= 1) {
      const champ = aliveAfter[0] || winSeat;
      soundEngine.playVictoryFanfare();
      soundEngine.speakWin(champ.name);
      setLocalWinner({ id: champ.id, name: champ.name });
      setLocalStatus('finished');
      setBanner({
        type: 'win',
        text: `Tera-Mera Win! ${champ.name} won with ${champ.deck.length} cards!`,
      });
    } else {
      soundEngine.playMatchSweep();
      setTurnIndex(winSeatIdx);
      setBanner({
        type: 'match',
        text: `Tera-Mera! ${winSeat.name} won ${localDecider.stack.length} cards — match continues!`,
      });
    }
  }, [localDecider, seats, playerId]);

  const executeLocalPlay = useCallback(
    (seatIdx: number, origin?: ThrowVector) => {
      if (localStatus !== 'playing' || ruleMode !== 'classic' || localBotPause || localDecider) {
        return;
      }
      if (seatIdx !== turnIndex) return;

      const actor = seats[seatIdx];
      if (!actor || actor.deck.length === 0) return;

      soundEngine.unlock();
      const nextSeats = seats.map((s) => ({ ...s, deck: [...s.deck] }));
      const activeActor = nextSeats[seatIdx];
      const thrown = activeActor.deck.shift()!;
      const throwSide: 'bottom' | 'top' = activeActor.id === playerId ? 'bottom' : 'top';
      const resolvedOrigin =
        origin ??
        (throwSide === 'bottom'
          ? computeGaddiVector(localGaddiRef.current, localPileRef.current)
          : undefined);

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

      soundEngine.playCardSlap();

      if (isMatch) {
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
            throwOrigin: resolvedOrigin,
            sweepTargetVector:
              throwSide === 'bottom'
                ? computeGaddiVector(localGaddiRef.current, localPileRef.current)
                : undefined,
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
          soundEngine.speakWin(alive[0].name);
          setLocalWinner({ id: alive[0].id, name: alive[0].name });
          setLocalStatus('finished');
          setBanner({
            type: 'win',
            text: `${alive[0].name} won with ${alive[0].deck.length} cards!`,
          });
        } else {
          setBanner({
            type: 'match',
            text: `MATCH! ${activeActor.name} matched ${prevTop.playedByName}'s ${BRAND_MAP[thrown].name} and swept ${lootCount} cards!`,
          });
          setTurnIndex(seatIdx);
        }
      } else {
        triggerLocalFly(entry.uid, throwSide, resolvedOrigin);
        setLocalMatchReveal(null);
        const alive = nextSeats.filter((s) => s.deck.length > 0);
        if (alive.length === 0) {
          if (updatedPile.length >= 2) {
            let chooser: LocalSeat | undefined;
            for (let i = updatedPile.length - 2; i >= 0; i--) {
              const cand = nextSeats.find((s) => s.id === updatedPile[i].playedById);
              if (cand && cand.id !== activeActor.id) {
                chooser = cand;
                break;
              }
            }
            if (!chooser) {
              chooser = nextSeats.find((s) => s.id !== activeActor.id) || activeActor;
            }
            const deciderStack: DeciderCard[] = updatedPile.map((c) => ({
              uid: c.uid,
              brand: c.brand,
              isTarget: false,
            }));
            setCenterPile([]);
            setLocalDeciderPrivacyOpen(false);
            setLocalDealStep(0);
            setLocalDecider({
              phase: 'choose_card',
              holderId: activeActor.id,
              holderName: activeActor.name,
              chooserId: chooser.id,
              chooserName: chooser.name,
              stack: deciderStack,
              targetUid: null,
              targetBrand: null,
              hasDuplicateBrand: false,
              starterSide: null,
              winnerId: null,
              winnerName: null,
            });
            setBanner({
              type: 'info',
              text: `All cards finished! ${activeActor.name} collected all ${deciderStack.length} cards — ${chooser.name} picks 1 card for Tera-Mera!`,
            });
          } else {
            setCenterPile([]);
            setLocalWinner({ id: 'draw', name: 'Draw' });
            setLocalStatus('finished');
            setBanner({
              type: 'win',
              text: 'All players ran out of cards — Match Draw!',
            });
          }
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
      localDecider,
      turnIndex,
      centerPile,
      ruleMode,
      playerId,
      computeGaddiVector,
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

      const actualName = BRAND_MAP[targetCard.brand].name;
      const guessName = BRAND_MAP[guessedBrand].name;

      if (wasCorrect) {
        soundEngine.playMatchSweep();
      } else {
        soundEngine.playCardSlap();
      }
      soundEngine.speakMemoryResult(wasCorrect);

      setSeats(nextSeats);
      onSyncRef.current(deckToInventory(nextSeats[0].deck));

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
        window.setTimeout(() => soundEngine.playVictoryFanfare(), 900);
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

  // Bot Play AI (Classic) & Bot Auto-Thappa when user has 0 cards
  useEffect(() => {
    if (
      category !== 'bots' ||
      localStatus !== 'playing' ||
      ruleMode !== 'classic' ||
      localBotPause ||
      localDecider ||
      localSweep
    ) {
      return;
    }
    const alive = seats.filter((s) => s.deck.length > 0);
    if (alive.length === 1 && alive[0].isBot && centerPile.length >= 1) {
      const botIdx = seats.findIndex((s) => s.id === alive[0].id);
      if (botIdx >= 0) {
        const thappaTimer = window.setTimeout(() => {
          handleLocalThappa(botIdx);
        }, 900);
        return () => window.clearTimeout(thappaTimer);
      }
    }

    const active = seats[turnIndex];
    if (!active || !active.isBot) return;

    const soloPlay = alive.length <= 1;
    const timer = window.setTimeout(() => {
      executeLocalPlay(turnIndex);
    }, soloPlay ? 360 : 650);
    return () => window.clearTimeout(timer);
  }, [
    category,
    localStatus,
    ruleMode,
    localBotPause,
    localDecider,
    localSweep,
    seats,
    turnIndex,
    centerPile.length,
    executeLocalPlay,
    handleLocalThappa,
  ]);

  // Bot AI for Tera-Mera Decider
  useEffect(() => {
    if (category !== 'bots' || localStatus !== 'playing' || !localDecider) return;

    if (localDecider.phase === 'choose_card') {
      const chooser = seats.find((s) => s.id === localDecider.chooserId);
      if (!chooser?.isBot) return;
      const counts = new Map<MatchboxBrandId, number>();
      for (const c of localDecider.stack) {
        counts.set(c.brand, (counts.get(c.brand) || 0) + 1);
      }
      const uniqueCards = localDecider.stack.filter((c) => counts.get(c.brand) === 1);
      const pool = uniqueCards.length > 0 ? uniqueCards : localDecider.stack;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      if (!picked) return;
      const timer = window.setTimeout(() => {
        handleLocalDeciderPick(picked.uid);
      }, 950);
      return () => window.clearTimeout(timer);
    }

    if (localDecider.phase === 'arrange') {
      const holder = seats.find((s) => s.id === localDecider.holderId);
      if (!holder?.isBot) return;
      const timer = window.setTimeout(() => {
        handleLocalDeciderShuffle();
        handleLocalDeciderConfirmHide();
      }, 1150);
      return () => window.clearTimeout(timer);
    }

    if (localDecider.phase === 'choose_starter') {
      const chooser = seats.find((s) => s.id === localDecider.chooserId);
      if (!chooser?.isBot) return;
      const side: 'chooser' | 'holder' = Math.random() < 0.5 ? 'chooser' : 'holder';
      const timer = window.setTimeout(() => {
        handleLocalDeciderChooseStarter(side);
      }, 950);
      return () => window.clearTimeout(timer);
    }
  }, [
    category,
    localStatus,
    localDecider,
    seats,
    handleLocalDeciderPick,
    handleLocalDeciderShuffle,
    handleLocalDeciderConfirmHide,
    handleLocalDeciderChooseStarter,
  ]);

  // Animated card-by-card Tera-Mera deal (Local / Bot)
  useEffect(() => {
    if (category === 'online' || localStatus !== 'playing' || localDecider?.phase !== 'dealing') {
      return;
    }
    const targetIdx = localDecider.stack.findIndex(
      (c) => c.uid === localDecider.targetUid || c.isTarget,
    );
    if (targetIdx < 0) return;

    if (localDealStep > targetIdx) {
      const doneTimer = window.setTimeout(() => {
        handleLocalDeciderComplete();
      }, 1350);
      return () => window.clearTimeout(doneTimer);
    }

    const stepMs = Math.max(240, Math.min(540, Math.floor(6000 / Math.max(1, targetIdx + 1))));
    const timer = window.setTimeout(() => {
      const nextStep = localDealStep + 1;
      if (nextStep > targetIdx) {
        soundEngine.playMatchSweep();
      } else {
        soundEngine.playCardSlap();
      }
      setLocalDealStep(nextStep);
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [
    category,
    localStatus,
    localDecider,
    localDealStep,
    handleLocalDeciderComplete,
  ]);

  // Animated card-by-card Tera-Mera deal (Online)
  const onlineDeciderPhase = onlineRoom?.deciderState?.phase;
  const onlineDeciderStackLen = onlineRoom?.deciderState?.stack.length || 0;
  useEffect(() => {
    if (onlineDeciderPhase === 'choose_starter') {
      setOnlineDealStep(0);
    }
  }, [onlineDeciderPhase, onlineDeciderStackLen]);

  useEffect(() => {
    if (
      category !== 'online' ||
      !onlineRoom ||
      onlineRoom.status !== 'playing' ||
      onlineRoom.deciderState?.phase !== 'dealing'
    ) {
      return;
    }
    const ds = onlineRoom.deciderState;
    const targetIdx = ds.stack.findIndex((c) => c.uid === ds.targetUid || c.isTarget);
    if (targetIdx < 0) return;

    if (onlineDealStep > targetIdx) {
      if (onlineRoom.hostId === playerId && uid) {
        const doneTimer = window.setTimeout(() => {
          void resolveOnlineDecider(onlineRoom.code, uid).catch(() => undefined);
        }, 1450);
        return () => window.clearTimeout(doneTimer);
      }
      return;
    }

    const stepMs = Math.max(240, Math.min(540, Math.floor(6000 / Math.max(1, targetIdx + 1))));
    const timer = window.setTimeout(() => {
      const nextStep = onlineDealStep + 1;
      if (nextStep > targetIdx) {
        soundEngine.playMatchSweep();
      } else {
        soundEngine.playCardSlap();
      }
      setOnlineDealStep(nextStep);
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [
    category,
    onlineRoom,
    onlineDealStep,
    playerId,
    uid,
  ]);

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
            darkBg ? 'bg-[#12422E] text-[#A7F3D0]' : 'bg-[#12422E] text-[#A7F3D0]'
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
          className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-md bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] cursor-pointer transition-colors"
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
            darkBg ? 'bg-white/10 text-[#A1B0A8]' : 'bg-[#162620] text-[#A1B0A8]'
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
        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
          darkBg
            ? 'bg-[#0D1814]/70 hover:bg-[#162620] border-[#2C453B] text-[#FDE68A]'
            : 'bg-[#162620] hover:bg-[#1E332B] border-[#2C453B] text-[#F7F2E7]'
        }`}
      >
        <UserPlus className="w-3 h-3 text-[#F59E0B]" />
        <span>Add Friend</span>
      </button>
    );
  };

  const renderMatchRevealShowcase = (reveal: MatchRevealState) => {
    const brandInfo = BRAND_MAP[reveal.brand] || BRAND_MAP.nandi_red;
    return (
      <div className="flex flex-col items-center justify-center gap-3 animate-match-flash">
        <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#F59E0B] text-[#0A1310] text-xs font-extrabold shadow-lg">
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
            <span className="text-[11px] font-semibold text-[#F7F2E7] bg-[#0A1310]/85 border border-[#243930] px-2 py-0.5 rounded max-w-[100px] truncate">
              {reveal.previousCardByName || 'Pile Top'}
            </span>
          </div>

          <span className="text-sm font-display font-extrabold text-[#FDE68A]">=</span>

          <div className="flex flex-col items-center gap-1.5">
            <MatchboxCard brand={reveal.brand} size="md" highlighted />
            <span className="text-[11px] font-bold text-[#FDE68A] bg-[#0A1310]/90 border border-[#F59E0B]/50 px-2 py-0.5 rounded max-w-[110px] truncate">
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
        <div className="bg-[#0B1712]/80 border border-[#2C453B] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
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
                  <span className="font-bold text-[#F7F2E7]">{guesser?.name}</span>:{' '}
                  <span className="text-[#CBD5CF]">
                    {iAmAsker ? 'Tap any face-down card on the board!' : 'Choosing a card...'}
                  </span>
                </span>
              ) : ms.phase === 'guess' ? (
                <span>
                  <span className="font-bold text-[#FDE68A]">{guesser?.name}</span>: Card #
                  {(ms.selectedCardIdx ?? 0) + 1} kaunsa card hai?{' '}
                  <span className="text-[#CBD5CF]">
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

          <div className="flex items-center gap-2.5 text-xs">
            <span className="font-mono-num text-[#A1B0A8]">
              Left: {remainingCount}/{ms.board.length}
            </span>
            {status === 'playing' && ms.phase === 'reveal' && canControlHide && (
              <button
                type="button"
                onClick={onHide}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Flip Now</span>
              </button>
            )}
            {status === 'playing' && ms.phase === 'result' && (
              <button
                type="button"
                onClick={onNext}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] font-bold cursor-pointer transition-colors"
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
                  className="w-full aspect-[5/7] rounded-md border border-[#243930] bg-[#0B1712]/55 flex flex-col items-center justify-center p-1 text-center select-none"
                >
                  <span className="text-[9px] font-bold text-[#FDE68A]/85 truncate max-w-full">
                    {nameOf(card.claimedById)}
                  </span>
                  <span className="text-[8px] text-[#6E8077] font-mono-num">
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
                  <div className="absolute inset-0 bg-[#0A1310]/60 rounded-md flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-xl font-display font-extrabold text-[#F59E0B] drop-shadow">
                      ?
                    </span>
                    <span className="text-[9px] font-mono-num font-bold text-[#F7F2E7]">
                      #{card.idx + 1}
                    </span>
                  </div>
                )}

                {isJustWon && card.claimedById && (
                  <div className="absolute bottom-1 inset-x-1 bg-[#0A1310]/90 text-[#FDE68A] text-[9px] font-bold text-center rounded px-1 py-0.5 truncate pointer-events-none">
                    +1 {nameOf(card.claimedById)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Brand Guesser Picker Tray */}
        {status === 'playing' && ms.phase === 'guess' && (
          <div className="bg-[#0B1712]/85 border border-[#F59E0B]/45 rounded-xl p-3.5 sm:p-4 space-y-2.5">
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
                    className="bg-[#111E19] hover:bg-[#1E332B] border border-[#243930] hover:border-[#F59E0B] rounded-lg p-1.5 flex flex-col items-center gap-1 transition-colors cursor-pointer"
                  >
                    <img
                      src={b.image}
                      alt={b.name}
                      className="w-9 h-12 object-contain rounded-xs"
                    />
                    <span className="text-[10px] font-semibold text-[#F7F2E7] text-center leading-tight line-clamp-1">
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

  const renderDeciderBoard = (params: {
    ds: DeciderGameState;
    isOnline: boolean;
    canActAsChooser: boolean;
    canActAsHolder: boolean;
    isPassAndPlay: boolean;
    dealStep: number;
    onPickCard: (cardUid: string) => void;
    onShuffleStack: () => void;
    onMoveTarget: (insertIndex: number) => void;
    onConfirmHide: () => void;
    onChooseStarter: (side: 'chooser' | 'holder') => void;
    onCompleteResolve?: () => void;
  }) => {
    const {
      ds,
      canActAsChooser,
      canActAsHolder,
      isPassAndPlay,
      dealStep,
      onPickCard,
      onShuffleStack,
      onMoveTarget,
      onConfirmHide,
      onChooseStarter,
      onCompleteResolve,
    } = params;

    const brandCounts = new Map<MatchboxBrandId, number>();
    for (const c of ds.stack) {
      brandCounts.set(c.brand, (brandCounts.get(c.brand) || 0) + 1);
    }
    const uniqueCount = ds.stack.filter((c) => brandCounts.get(c.brand) === 1).length;
    const targetIdx = ds.stack.findIndex((c) => c.uid === ds.targetUid || c.isTarget);
    const targetBrandInfo = ds.targetBrand ? BRAND_MAP[ds.targetBrand] : null;

    if (ds.phase === 'choose_card') {
      return (
        <div className="bg-[#0B1712]/85 border border-[#F59E0B]/45 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-display font-bold text-[#FDE68A]">
                End-of-Deck Tera-Mera · Step 1: Choose 1 Card
              </div>
              <p className="text-xs text-[#CBD5CF] mt-0.5">
                {canActAsChooser
                  ? `${ds.chooserName}: Pick 1 card from ${ds.holderName}'s ${ds.stack.length}-card gaddi. Prefer a Unique card (or duplicate copies get a ★ temporary mark).`
                  : `Waiting for ${ds.chooserName} to choose 1 card from ${ds.holderName}'s stack...`}
              </p>
            </div>
            <span className="text-[11px] font-mono-num bg-[#162620] border border-[#243930] px-2.5 py-1 rounded-lg text-[#34D399]">
              {uniqueCount} Unique · {ds.stack.length} Total
            </span>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 max-h-72 overflow-y-auto pr-1">
            {ds.stack.map((card) => {
              const copies = brandCounts.get(card.brand) || 1;
              const isUnique = copies === 1;
              return (
                <button
                  key={card.uid}
                  type="button"
                  disabled={!canActAsChooser}
                  onClick={() => onPickCard(card.uid)}
                  className={`relative rounded-lg p-1 flex flex-col items-center gap-1 border transition-transform ${
                    canActAsChooser
                      ? isUnique
                        ? 'bg-[#122B22] border-[#34D399]/65 hover:border-[#F59E0B] hover:-translate-y-0.5 cursor-pointer'
                        : 'bg-[#111E19] border-[#243930] hover:border-[#F59E0B] hover:-translate-y-0.5 cursor-pointer'
                      : 'bg-[#111E19]/75 border-[#243930] opacity-85 cursor-default'
                  }`}
                >
                  <MatchboxCard brand={card.brand} size="xs" />
                  <span
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                      isUnique
                        ? 'bg-[#12422E] text-[#A7F3D0]'
                        : 'bg-[#2C2415] text-[#FDE68A]'
                    }`}
                  >
                    {isUnique ? 'Unique' : `×${copies}`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (ds.phase === 'arrange') {
      if (!canActAsHolder) {
        return (
          <div className="bg-[#0B1712]/85 border border-[#F59E0B]/45 rounded-2xl p-6 text-center space-y-4">
            <div className="text-sm font-display font-bold text-[#FDE68A]">
              {ds.holderName} is Mixing &amp; Hiding Your Card...
            </div>
            <div className="flex items-center justify-center gap-2 flex-wrap max-w-md mx-auto">
              {ds.stack.slice(0, 12).map((c) => (
                <MatchboxCard key={c.uid} brand={c.brand} faceDown size="xs" />
              ))}
              {ds.stack.length > 12 && (
                <span className="text-xs font-mono-num text-[#FDE68A] font-bold">
                  +{ds.stack.length - 12} more
                </span>
              )}
            </div>
            {targetBrandInfo && (
              <p className="text-xs text-[#CBD5CF]">
                Your chosen card: <span className="font-bold text-[#FDE68A]">{targetBrandInfo.name}</span>
                {ds.hasDuplicateBrand ? ' (★ Marked so duplicates cannot confuse you!)' : ''}
              </p>
            )}
          </div>
        );
      }

      if (isPassAndPlay && !localDeciderPrivacyOpen) {
        return (
          <div className="bg-[#0B1712]/90 border border-[#F59E0B]/60 rounded-2xl p-6 text-center space-y-4 max-w-md mx-auto">
            <div className="w-11 h-11 rounded-full bg-[#F59E0B]/15 border border-[#F59E0B]/45 flex items-center justify-center mx-auto">
              <Lock className="w-5 h-5 text-[#F59E0B]" />
            </div>
            <div>
              <div className="text-base font-display font-bold text-[#FDE68A]">
                Pass Screen to {ds.holderName}
              </div>
              <p className="text-xs text-[#CBD5CF] mt-1">
                Ask {ds.chooserName} to look away while {ds.holderName} hides the chosen card inside the {ds.stack.length}-card gaddi.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setLocalDeciderPrivacyOpen(true)}
              className="min-h-[44px] w-full rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] font-display font-bold text-sm cursor-pointer transition-colors"
            >
              I&apos;m {ds.holderName} — Show My Stack
            </button>
          </div>
        );
      }

      const midIdx = Math.floor((ds.stack.length - 1) / 2);

      return (
        <div className="bg-[#0B1712]/88 border border-[#F59E0B]/50 rounded-2xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {ds.targetBrand && (
                <div className="relative">
                  <MatchboxCard brand={ds.targetBrand} size="xs" highlighted />
                  <span className="absolute -top-1.5 -right-1.5 px-1 py-0.5 rounded bg-[#F59E0B] text-[#0A1310] text-[8px] font-extrabold flex items-center gap-0.5">
                    <Star className="w-2.5 h-2.5 fill-current" />
                  </span>
                </div>
              )}
              <div>
                <div className="text-sm font-display font-bold text-[#FDE68A]">
                  {ds.holderName}: Mixup or Custom Hide
                </div>
                <p className="text-xs text-[#CBD5CF]">
                  Target: <span className="font-semibold text-[#F7F2E7]">{targetBrandInfo?.name}</span>
                  {ds.hasDuplicateBrand && ' (★ Marked copy)'} · Position{' '}
                  <span className="font-mono-num font-bold text-[#F59E0B]">
                    #{targetIdx + 1}/{ds.stack.length}
                  </span>
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onShuffleStack}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#162620] hover:bg-[#1E332B] border border-[#F59E0B]/50 text-xs font-bold text-[#FDE68A] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Shuffle className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Mixup All</span>
            </button>
          </div>

          {/* Custom Hide Position Controls */}
          <div className="bg-[#111E19] border border-[#243930] rounded-xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#CBD5CF]">Custom Hide Slot (#1 = Top card dealt first):</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onMoveTarget(0)}
                  className="px-2.5 py-1 rounded-md bg-[#162620] hover:bg-[#1E332B] border border-[#243930] text-[11px] font-semibold text-[#F7F2E7] cursor-pointer"
                >
                  Top (#1)
                </button>
                <button
                  type="button"
                  onClick={() => onMoveTarget(midIdx)}
                  className="px-2.5 py-1 rounded-md bg-[#162620] hover:bg-[#1E332B] border border-[#243930] text-[11px] font-semibold text-[#F7F2E7] cursor-pointer"
                >
                  Middle (#{midIdx + 1})
                </button>
                <button
                  type="button"
                  onClick={() => onMoveTarget(ds.stack.length - 1)}
                  className="px-2.5 py-1 rounded-md bg-[#162620] hover:bg-[#1E332B] border border-[#243930] text-[11px] font-semibold text-[#F7F2E7] cursor-pointer"
                >
                  Bottom (#{ds.stack.length})
                </button>
                <button
                  type="button"
                  disabled={targetIdx <= 0}
                  onClick={() => onMoveTarget(targetIdx - 1)}
                  className="p-1.5 rounded-md bg-[#162620] border border-[#243930] disabled:opacity-40 text-[#FDE68A] cursor-pointer"
                  aria-label="Move Target Earlier"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={targetIdx >= ds.stack.length - 1}
                  onClick={() => onMoveTarget(targetIdx + 1)}
                  className="p-1.5 rounded-md bg-[#162620] border border-[#243930] disabled:opacity-40 text-[#FDE68A] cursor-pointer"
                  aria-label="Move Target Later"
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {ds.stack.length > 2 && (
              <input
                type="range"
                min={0}
                max={ds.stack.length - 1}
                value={Math.max(0, targetIdx)}
                onChange={(e) => onMoveTarget(Number(e.target.value))}
                className="w-full accent-[#F59E0B]"
                aria-label="Custom hide card position"
              />
            )}
          </div>

          {/* Clickable Stack Grid for direct slot placement */}
          <div className="grid grid-cols-5 sm:grid-cols-7 md:grid-cols-9 gap-1.5 max-h-52 overflow-y-auto pr-1">
            {ds.stack.map((card, idx) => (
              <button
                key={card.uid}
                type="button"
                onClick={() => onMoveTarget(idx)}
                className={`relative rounded-md p-0.5 flex flex-col items-center gap-0.5 border transition-colors cursor-pointer ${
                  deciderMixing
                    ? idx % 2 === 0
                      ? 'animate-gaddi-shuffle-left'
                      : 'animate-gaddi-shuffle-right'
                    : ''
                } ${
                  card.isTarget
                    ? 'bg-[#F59E0B]/20 border-[#F59E0B] ring-1 ring-[#F59E0B]'
                    : 'bg-[#111E19] border-[#243930] hover:border-[#F59E0B]/60'
                }`}
              >
                <MatchboxCard brand={card.brand} size="xs" highlighted={card.isTarget} />
                {card.isTarget && (
                  <span className="absolute -top-1 right-0 px-1 rounded bg-[#F59E0B] text-[#0A1310] text-[8px] font-extrabold leading-tight flex items-center gap-0.5 shadow">
                    ★
                  </span>
                )}
                <span className="text-[9px] font-mono-num text-[#CBD5CF]">#{idx + 1}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onConfirmHide}
            className="min-h-[46px] w-full rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm cursor-pointer transition-colors shadow-lg"
          >
            Confirm Hide &amp; Ask {ds.chooserName} (Tera / Mera)
          </button>
        </div>
      );
    }

    if (ds.phase === 'choose_starter') {
      return (
        <div className="bg-[#0B1712]/88 border border-[#F59E0B]/55 rounded-2xl p-5 space-y-4 text-center">
          <div>
            <div className="text-base font-display font-bold text-[#FDE68A]">
              Step 3 · Kiski Side Se Shuru Karu? (Tera / Mera)
            </div>
            <p className="text-xs text-[#CBD5CF] mt-1">
              {canActAsChooser
                ? `${ds.chooserName}: Cards are hidden face-down! Pick whose side receives the FIRST card. Wherever your chosen card lands wins all ${ds.stack.length} cards!`
                : `Waiting for ${ds.chooserName} to choose Tera (${ds.holderName}) or Mera (${ds.chooserName}) first...`}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-xl mx-auto py-1">
            {ds.stack.slice(0, 14).map((c, idx) => (
              <div key={c.uid} className="flex flex-col items-center gap-0.5">
                <MatchboxCard brand={c.brand} faceDown size="xs" />
                <span className="text-[9px] font-mono-num text-[#A1B0A8]">#{idx + 1}</span>
              </div>
            ))}
            {ds.stack.length > 14 && (
              <span className="text-xs font-mono-num font-bold text-[#FDE68A] px-2">
                +{ds.stack.length - 14} hidden
              </span>
            )}
          </div>

          {canActAsChooser && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-lg mx-auto">
              <button
                type="button"
                onClick={() => onChooseStarter('chooser')}
                className="min-h-[54px] px-4 py-3 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] font-display font-bold text-sm cursor-pointer transition-colors shadow-lg"
              >
                Mera ({ds.chooserName} First)
              </button>
              <button
                type="button"
                onClick={() => onChooseStarter('holder')}
                className="min-h-[54px] px-4 py-3 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm cursor-pointer transition-colors shadow-lg"
              >
                Tera ({ds.holderName} First)
              </button>
            </div>
          )}
        </div>
      );
    }

    // Dealing & Resolved phase
    const starter: 'chooser' | 'holder' = ds.starterSide || 'chooser';
    const secondSide: 'chooser' | 'holder' = starter === 'chooser' ? 'holder' : 'chooser';
    const shownCount =
      ds.phase === 'resolved'
        ? Math.max(targetIdx + 1, ds.stack.length)
        : Math.min(ds.stack.length, dealStep);

    const holderCards: { card: DeciderCard; order: number }[] = [];
    const chooserCards: { card: DeciderCard; order: number }[] = [];
    for (let i = 0; i < shownCount; i++) {
      const side = i % 2 === 0 ? starter : secondSide;
      if (side === 'holder') {
        holderCards.push({ card: ds.stack[i], order: i + 1 });
      } else {
        chooserCards.push({ card: ds.stack[i], order: i + 1 });
      }
    }

    const foundTarget = shownCount > targetIdx && targetIdx >= 0;
    const lastCardSide =
      shownCount > 0 ? ((shownCount - 1) % 2 === 0 ? starter : secondSide) : null;
    const winningSide: 'chooser' | 'holder' | null = foundTarget
      ? targetIdx % 2 === 0
        ? starter
        : secondSide
      : null;

    return (
      <div className="bg-[#0B1712]/88 border border-[#F59E0B]/55 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-display font-bold text-[#FDE68A]">
            {foundTarget
              ? `${winningSide === 'holder' ? ds.holderName : ds.chooserName} Wins All ${ds.stack.length} Cards!`
              : lastCardSide
                ? `${lastCardSide === 'holder' ? `Tera (${ds.holderName})` : `Mera (${ds.chooserName})`} · Card #${shownCount}`
                : 'Starting Tera-Mera Deal...'}
          </div>
          {foundTarget && ds.phase === 'dealing' && onCompleteResolve && (
            <button
              type="button"
              onClick={onCompleteResolve}
              className="min-h-[38px] px-4 py-1.5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] text-xs font-extrabold cursor-pointer transition-colors"
            >
              Claim All {ds.stack.length} Cards
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Holder Side */}
          <div
            className={`rounded-xl p-3 border space-y-2 transition-colors ${
              winningSide === 'holder'
                ? 'bg-[#122B22] border-[#F59E0B] ring-1 ring-[#F59E0B]'
                : lastCardSide === 'holder' && !foundTarget
                  ? 'bg-[#14251F] border-[#F59E0B]/60'
                  : 'bg-[#111E19] border-[#243930]'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-[#FDE68A]">Tera · {ds.holderName}</span>
              <span className="font-mono-num text-[#CBD5CF]">{holderCards.length} dealt</span>
            </div>
            <div className="flex flex-wrap gap-1.5 min-h-[60px]">
              {holderCards.map(({ card, order }) => (
                <div key={card.uid} className="relative flex flex-col items-center">
                  <MatchboxCard brand={card.brand} size="xs" highlighted={card.isTarget} />
                  {card.isTarget && (
                    <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#F59E0B] text-[#0A1310] text-[8px] font-extrabold">
                      ★ WIN #{order}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Chooser Side */}
          <div
            className={`rounded-xl p-3 border space-y-2 transition-colors ${
              winningSide === 'chooser'
                ? 'bg-[#122B22] border-[#F59E0B] ring-1 ring-[#F59E0B]'
                : lastCardSide === 'chooser' && !foundTarget
                  ? 'bg-[#14251F] border-[#F59E0B]/60'
                  : 'bg-[#111E19] border-[#243930]'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-[#FDE68A]">Mera · {ds.chooserName}</span>
              <span className="font-mono-num text-[#CBD5CF]">{chooserCards.length} dealt</span>
            </div>
            <div className="flex flex-wrap gap-1.5 min-h-[60px]">
              {chooserCards.map(({ card, order }) => (
                <div key={card.uid} className="relative flex flex-col items-center">
                  <MatchboxCard brand={card.brand} size="xs" highlighted={card.isTarget} />
                  {card.isTarget && (
                    <span className="mt-0.5 px-1.5 py-0.5 rounded bg-[#F59E0B] text-[#0A1310] text-[8px] font-extrabold">
                      ★ WIN #{order}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const isOnlinePlaying = category === 'online' && onlineRoom !== null;
  const activePile = isOnlinePlaying ? onlineRoom.centerPile : centerPile;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space' || e.code === 'Enter') {
        if (
          isOnlinePlaying &&
          onlineRoom?.status === 'playing' &&
          onlineRoom.ruleMode === 'classic' &&
          !onlineRoom.deciderState &&
          uid
        ) {
          const isMyTurn = onlineRoom.players[onlineRoom.currentTurnIndex]?.id === uid;
          if (isMyTurn) {
            e.preventDefault();
            handleOnlinePlayMove();
          }
        } else if (
          !isOnlinePlaying &&
          localStatus === 'playing' &&
          ruleMode === 'classic' &&
          !localDecider
        ) {
          if (seats[turnIndex] && !seats[turnIndex].isBot) {
            e.preventDefault();
            executeLocalPlay(turnIndex);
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
    localDecider,
    turnIndex,
    executeLocalPlay,
  ]);

  const renderPlayableTable = () => {
    if (isOnlinePlaying) {
      const room = onlineRoom;
      const mySeat = room.players.find((p) => p.id === playerId);
      const onlineDecider = room.ruleMode === 'classic' ? room.deciderState : null;
      const isMyTurn =
        room.status === 'playing' &&
        room.ruleMode === 'classic' &&
        !onlineDecider &&
        room.players[room.currentTurnIndex]?.id === playerId &&
        !onlineSweep;
      const opponents = room.players.filter((p) => p.id !== playerId);
      const showOnlineReveal =
        onlineMatchReveal && activePile.length === 0 && !onlineSweep && !onlineDecider;

      return (
        <div className="space-y-4">
          {room.status !== 'playing' && (
            <div className="club-panel rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="flex items-center gap-3 text-sm">
              <span className="text-[#A1B0A8] font-medium">Room Code</span>
              <span className="font-mono-num font-bold text-lg tracking-widest text-[#F59E0B]">
                {room.code}
              </span>
              <button
                type="button"
                onClick={() => void copyInvite(room.code)}
                className="min-h-[34px] flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#162620] hover:bg-[#1E332B] border border-[#2C453B] text-xs font-semibold text-[#F7F2E7] transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5 text-[#34D399]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#A1B0A8]" />
                )}
                <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs text-[#A1B0A8]">
              <span>
                Rule:{' '}
                <span className="text-[#F7F2E7] font-medium">
                  {room.ruleMode === 'memory'
                    ? `Memory Guess (${room.cardsPerPlayer || 15} each)`
                    : 'Classic Match-to-Win'}
                </span>
              </span>
              <span aria-hidden="true" className="text-[#2E483D]">·</span>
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
                className="flex items-center gap-1 text-[#FCA5A5] hover:text-[#F87171] font-semibold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave Room</span>
              </button>
            </div>
          </div>
          )}

          {onlineError && (
            <div className="bg-[#2C1215] border border-[#7F1D1D] text-[#FECACA] text-sm rounded-xl px-4 py-2.5">
              {onlineError}
            </div>
          )}

          {room.status === 'lobby' && (
            <div className="club-panel rounded-2xl p-6 space-y-5 shadow-md">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-xl font-display font-bold text-[#F7F2E7]">
                    Room Lobby ({room.players.length}/4 Players)
                  </h3>
                  <p className="text-sm text-[#A1B0A8] mt-1">
                    Invite friends directly below or share code{' '}
                    <span className="font-mono-num text-[#F59E0B] font-bold">{room.code}</span>.
                  </p>
                </div>

                {room.hostId === playerId ? (
                  <div className="flex items-center gap-1 bg-[#0D1814] p-1 rounded-xl border border-[#243930]">
                    <button
                      type="button"
                      disabled={onlineBusy || !uid}
                      onClick={() =>
                        uid &&
                        void handleOnlineAction(() =>
                          setOnlineRuleMode(room.code, uid, 'classic'),
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        room.ruleMode === 'classic'
                          ? 'bg-[#E03E24] text-white'
                          : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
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
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                        room.ruleMode === 'memory'
                          ? 'bg-[#E03E24] text-white'
                          : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                      }`}
                    >
                      Memory Guess
                    </button>
                  </div>
                ) : (
                  <span className="px-3 py-1.5 rounded-lg bg-[#162620] border border-[#243930] text-xs font-semibold text-[#FDE68A]">
                    {room.ruleMode === 'memory'
                      ? `Memory Guess (${room.cardsPerPlayer || 15} each)`
                      : 'Classic Match'}
                  </span>
                )}
              </div>

              {room.ruleMode === 'memory' && (
                <div className="bg-[#162620] border border-[#243930] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-[#F7F2E7]">
                      Memory Cards Per Player: {room.cardsPerPlayer || 15} (
                      {(room.cardsPerPlayer || 15) * room.players.length} total on board)
                    </div>
                    <div className="text-[11px] text-[#A1B0A8] mt-0.5">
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
                              ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                              : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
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
                        className="w-24 accent-[#F59E0B] ml-1"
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
                    className="bg-[#162620] border border-[#243930] rounded-xl p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#F7F2E7] flex items-center gap-1.5">
                          <span className="truncate max-w-[110px]">{p.name}</span>
                          {p.id === room.hostId && (
                            <span className="text-[11px] text-[#F59E0B] font-mono-num font-bold">
                              HOST
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#A1B0A8] font-mono-num mt-0.5">
                          {p.cardCount} Cards
                        </div>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          p.connected ? 'text-[#34D399]' : 'text-[#6E8077]'
                        }`}
                      >
                        {p.connected ? 'Ready' : 'Offline'}
                      </span>
                    </div>

                    {p.id !== playerId && (
                      <div className="pt-2 border-t border-[#243930]">
                        {renderFriendButton(p.id, p.name, true)}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Host: One-Tap Invite Friends Panel */}
              {room.hostId === playerId && (
                <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#F7F2E7] flex items-center gap-1.5">
                      <Send className="w-4 h-4 text-[#F59E0B]" />
                      <span>Invite Friends (No Room Code Needed)</span>
                    </span>
                    <span className="text-xs text-[#A1B0A8]">
                      {acceptedFriends.length} {acceptedFriends.length === 1 ? 'Friend' : 'Friends'}
                    </span>
                  </div>

                  {acceptedFriends.length === 0 ? (
                    <p className="text-xs text-[#A1B0A8]">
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
                            className="bg-[#0D1814] border border-[#243930] rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-semibold text-[#F7F2E7] truncate">
                              {f.friendName}
                            </span>
                            {alreadySeated ? (
                              <span className="text-[11px] font-semibold text-[#34D399]">
                                In Room
                              </span>
                            ) : alreadyInvited ? (
                              <span className="text-[11px] font-semibold text-[#F59E0B]">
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
                                className="px-2.5 py-1 rounded-md bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-45 text-[#0A1310] text-[11px] font-bold cursor-pointer"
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
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] disabled:opacity-45 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    <span>Start Match</span>
                  </button>
                ) : (
                  <p className="text-sm font-medium text-[#A1B0A8]">
                    Waiting for host to start the match...
                  </p>
                )}

                <button
                  type="button"
                  onClick={onOpenVillage}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#162620] hover:bg-[#1E332B] border border-[#2C453B] text-[#FDE68A] text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer"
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
            const isMinimalClassic = !onlineMem && !onlineDecider && room.status === 'playing';
            return (
              <div className="felt-table border-[5px] border-[#3B2216] rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4 text-[#F7F2E7]">
                {/* Minimal Back Icon + Opponent Strip: Name + Total Cards Only */}
                <div className="flex items-center gap-2.5">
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
                    aria-label="Leave Room"
                    className="w-10 h-10 shrink-0 rounded-xl bg-[#0B1712]/75 hover:bg-[#0B1712]/90 border border-[#243930] flex items-center justify-center text-[#F7F2E7] cursor-pointer transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>

                  <div
                    className={`flex-1 grid gap-2 ${
                      opponents.length <= 1
                        ? 'grid-cols-1'
                        : opponents.length === 2
                          ? 'grid-cols-2'
                          : 'grid-cols-3'
                    }`}
                  >
                  {opponents.map((opp) => {
                    const oppIdx = room.players.findIndex((p) => p.id === opp.id);
                    const isTurn = onlineMem
                      ? room.status === 'playing' &&
                        ((onlineMem.phase === 'ask' && onlineMem.askerIndex === oppIdx) ||
                          (onlineMem.phase === 'guess' && onlineMem.guesserIndex === oppIdx))
                      : room.status === 'playing' &&
                        room.players[room.currentTurnIndex]?.id === opp.id;

                    const oppValue = onlineMem
                      ? onlineMem.scores[opp.id] || 0
                      : opp.cardCount;

                    return (
                      <div
                        key={opp.id}
                        className={`rounded-xl px-4 py-2.5 border transition-colors ${
                          isTurn
                            ? 'bg-[#0B1712]/85 border-[#F59E0B]'
                            : 'bg-[#0B1712]/60 border-[#243930]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#F7F2E7] truncate">
                            {opp.name}
                          </span>
                          <span className="font-mono-num text-xl font-extrabold text-[#F59E0B]">
                            {oppValue}
                          </span>
                        </div>
                        {room.status === 'finished' && (
                          <div className="pt-1.5 mt-1.5 border-t border-[#243930]">
                            {renderFriendButton(opp.id, opp.name, true)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  </div>
                </div>

                {onlineMem && room.lastEvent && (
                  <div
                    className={`text-center py-2 px-4 rounded-xl text-sm font-semibold border ${
                      room.lastEvent.type === 'match' || room.lastEvent.type === 'win'
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B]/55 text-[#FDE68A]'
                        : 'bg-[#0B1712]/65 border-[#243930] text-[#F7F2E7]'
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
                ) : onlineDecider ? (
                  renderDeciderBoard({
                    ds: onlineDecider,
                    isOnline: true,
                    canActAsChooser: onlineDecider.chooserId === playerId,
                    canActAsHolder: onlineDecider.holderId === playerId,
                    isPassAndPlay: false,
                    dealStep: onlineDealStep,
                    onPickCard: (cardUid) =>
                      uid &&
                      void pickOnlineDeciderCard(room.code, uid, cardUid).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Pick failed.'),
                      ),
                    onShuffleStack: () => {
                      soundEngine.playShuffleRiffle();
                      setDeciderMixing(true);
                      window.setTimeout(() => setDeciderMixing(false), 600);
                      if (uid) {
                        void shuffleOnlineDeciderStack(room.code, uid).catch((err) =>
                          setOnlineError(err instanceof Error ? err.message : 'Mixup failed.'),
                        );
                      }
                    },
                    onMoveTarget: (insertIndex) =>
                      uid &&
                      void moveOnlineDeciderTarget(room.code, uid, insertIndex).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Move failed.'),
                      ),
                    onConfirmHide: () =>
                      uid &&
                      void confirmOnlineDeciderHide(room.code, uid).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Confirm failed.'),
                      ),
                    onChooseStarter: (side) => {
                      setOnlineDealStep(0);
                      if (uid) {
                        void chooseOnlineDeciderStarter(room.code, uid, side).catch((err) =>
                          setOnlineError(err instanceof Error ? err.message : 'Choice failed.'),
                        );
                      }
                    },
                    onCompleteResolve: () =>
                      uid &&
                      void resolveOnlineDecider(room.code, uid).catch((err) =>
                        setOnlineError(err instanceof Error ? err.message : 'Resolve failed.'),
                      ),
                  })
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 relative min-h-[210px] gap-4">
                    {onlineSweep ? (
                      <>
                        <div
                          ref={onlinePileRef}
                          style={
                            onlineSweep.sweepTargetVector
                              ? ({
                                  '--sweep-x': `${onlineSweep.sweepTargetVector.fromX}px`,
                                  '--sweep-y': `${onlineSweep.sweepTargetVector.fromY}px`,
                                } as React.CSSProperties)
                              : undefined
                          }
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
                            const flyStyle =
                              isThrownTop && onlineSweep.throwOrigin
                                ? ({
                                    '--throw-x': `${onlineSweep.throwOrigin.fromX}px`,
                                    '--throw-y': `${onlineSweep.throwOrigin.fromY}px`,
                                    '--throw-rot': `${onlineSweep.throwOrigin.rot}deg`,
                                  } as React.CSSProperties)
                                : undefined;
                            return (
                              <div
                                key={entry.uid}
                                style={flyStyle}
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

                        <div className="px-3.5 py-1 rounded-full bg-[#F59E0B] text-[#0A1310] text-xs font-extrabold shadow-md animate-match-flash">
                          {onlineSweep.winnerName} +{onlineSweep.lootCount}
                        </div>
                      </>
                    ) : showOnlineReveal ? (
                      renderMatchRevealShowcase(onlineMatchReveal)
                    ) : room.status === 'finished' ? (
                      <div className="bg-[#0B1712]/88 border border-[#F59E0B] rounded-2xl px-6 py-4 text-center space-y-1 animate-match-flash">
                        <div className="text-xl font-display font-extrabold text-[#FDE68A]">
                          {room.winnerName === 'Draw'
                            ? 'Match Draw!'
                            : `${room.winnerName} Jit Gyaa!`}
                        </div>
                      </div>
                    ) : (
                      <>
                        <div
                          ref={onlinePileRef}
                          className="relative w-32 h-40 flex items-center justify-center"
                        >
                          {activePile.length === 0 ? (
                            <div className="w-24 h-34 rounded-lg border-2 border-dashed border-[#F59E0B]/40 bg-[#0A1A13]/40" />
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
                              const flyStyle =
                                isFlyingTop && onlineFlyingCard?.origin
                                  ? ({
                                      '--throw-x': `${onlineFlyingCard.origin.fromX}px`,
                                      '--throw-y': `${onlineFlyingCard.origin.fromY}px`,
                                      '--throw-rot': `${onlineFlyingCard.origin.rot}deg`,
                                    } as React.CSSProperties)
                                  : undefined;
                              return (
                                <div
                                  key={entry.uid}
                                  style={flyStyle}
                                  className={`absolute ${stackPosClass} ${flyClass}`}
                                >
                                  <MatchboxCard brand={entry.brand} size="lg" />
                                </div>
                              );
                            })
                          )}
                        </div>

                        {room.status === 'playing' &&
                          room.ruleMode === 'classic' &&
                          !onlineDecider &&
                          activePile.length >= 1 &&
                          room.players.filter((p) => p.cardCount > 0).length === 1 &&
                          room.players.find((p) => p.cardCount > 0)?.id === playerId &&
                          uid && (
                            <button
                              type="button"
                              onClick={() => {
                                soundEngine.unlock();
                                void triggerOnlineThappa(room.code, uid).catch((err) =>
                                  setOnlineError(
                                    err instanceof Error ? err.message : 'Thappa failed.',
                                  ),
                                );
                              }}
                              className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] border border-[#FDE68A]/50 text-white font-display font-extrabold text-sm tracking-wide shadow-lg cursor-pointer transition-transform active:scale-95 animate-match-flash"
                            >
                              Thappa!
                            </button>
                          )}
                      </>
                    )}
                  </div>
                )}

                {room.status === 'playing' ? (
                  onlineMem ? (
                    <div className="bg-[#0B1712]/80 border border-[#243930] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="text-sm font-bold text-[#F7F2E7]">{playerName}</div>
                        <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                          {onlineMem.scores[playerId] || 0} Won
                        </div>
                      </div>
                      <span
                        className={`px-4 py-2 rounded-xl font-display font-bold text-xs border ${
                          (onlineMem.phase === 'ask' && onlineMem.askerIndex === mySeatIdx) ||
                          (onlineMem.phase === 'guess' && onlineMem.guesserIndex === mySeatIdx)
                            ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                            : 'bg-[#162620] text-[#CBD5CF] border-[#243930]'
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
                    </div>
                  ) : isMinimalClassic ? (
                    <InteractiveCardGaddi
                      cardCount={mySeat?.cardCount ?? totalMyCards}
                      topCard={onlineTopCard}
                      playerName={playerName}
                      canThrow={Boolean(isMyTurn && uid)}
                      isMixing={onlineMixupFlash}
                      showMixup={false}
                      pileRef={onlinePileRef}
                      gaddiRef={onlineGaddiRef}
                      onThrow={handleOnlinePlayMove}
                      onMixup={() => undefined}
                    />
                  ) : null
                ) : (
                  <div className="bg-[#0B1712]/80 border border-[#243930] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {(mySeat?.cardCount ?? totalMyCards) > 0 && (
                        <div
                          className={`relative w-11 h-16 flex items-center justify-center shrink-0 ${
                            onlineMixupFlash ? 'animate-gaddi-shuffle-center' : ''
                          }`}
                        >
                          <MatchboxCard
                            brand={onlineTopCard || 'nandi_red'}
                            faceDown={!onlineTopCard}
                            size="xs"
                          />
                        </div>
                      )}
                      <div>
                        <div className="text-sm font-bold text-[#F7F2E7]">{playerName}</div>
                        <div className="font-mono-num text-xl font-bold text-[#F59E0B]">
                          {mySeat?.cardCount ?? totalMyCards}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!onlineMem && (mySeat?.cardCount ?? 0) > 1 && uid && (
                        <button
                          type="button"
                          disabled={onlineMixupFlash}
                          onClick={() => {
                            soundEngine.unlock();
                            soundEngine.playShuffleRiffle();
                            setOnlineMixupFlash(true);
                            window.setTimeout(() => setOnlineMixupFlash(false), 620);
                            void mixupOnlineDeck(room.code, uid).catch((err) =>
                              setOnlineError(
                                err instanceof Error ? err.message : 'Mixup failed.',
                              ),
                            );
                          }}
                          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#162620] hover:bg-[#1E332B] border border-[#2E483D] hover:border-[#F59E0B]/60 text-[#FDE68A] text-sm font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                        >
                          <Shuffle
                            className={`w-4 h-4 text-[#F59E0B] ${onlineMixupFlash ? 'animate-spin' : ''}`}
                          />
                          <span>{onlineMixupFlash ? 'Mixing...' : 'Mixup'}</span>
                        </button>
                      )}
                      {room.hostId === playerId && (
                        <button
                          type="button"
                          disabled={onlineBusy || !uid}
                          onClick={() =>
                            uid &&
                            void handleOnlineAction(() => startOnlineMatch(room.code, uid))
                          }
                          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span>Play Again</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onOpenVillage}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] text-sm font-bold flex items-center gap-2 cursor-pointer"
                      >
                        <Trees className="w-4 h-4" />
                        <span>Village Search</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      );
    }

    if (localStatus !== 'setup') {
      const mySeat = seats[0];
      const activeHumanSeatIdx =
        category === 'local' && localStatus === 'playing' && !seats[turnIndex]?.isBot
          ? turnIndex
          : 0;
      const bottomSeat = seats[activeHumanSeatIdx] || mySeat;
      const otherSeats =
        category === 'local' && ruleMode === 'classic' && localStatus === 'playing'
          ? seats.filter((_, idx) => idx !== activeHumanSeatIdx)
          : seats.slice(1);
      const canSwipeBottom =
        localStatus === 'playing' &&
        ruleMode === 'classic' &&
        !localDecider &&
        !localBotPause &&
        turnIndex === activeHumanSeatIdx &&
        Boolean(bottomSeat && bottomSeat.deck.length > 0);
      const showLocalReveal =
        localMatchReveal && centerPile.length === 0 && !localSweep && !localDecider;
      const activeLocalMem = ruleMode === 'memory' ? localMemory : null;
      const isMinimalClassic = !activeLocalMem && !localDecider && localStatus === 'playing';

      return (
        <div className="felt-table border-[5px] border-[#3B2216] rounded-2xl p-4 sm:p-5 shadow-2xl space-y-4 text-[#F7F2E7]">
          {/* Top Bar: Minimal Back Icon + Opponents (Name & Total Cards ONLY) */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                clearLocalAnimTimers();
                setLocalMatchReveal(null);
                setLocalSweep(null);
                setLocalFlyingCard(null);
                setLocalBotPause(false);
                setLocalMemory(null);
                setLocalDecider(null);
                setLocalDeciderPrivacyOpen(false);
                setLocalDealStep(0);
                setLocalStatus('setup');
              }}
              aria-label="Leave Match"
              className="w-10 h-10 shrink-0 rounded-xl bg-[#0B1712]/75 hover:bg-[#0B1712]/90 border border-[#243930] flex items-center justify-center text-[#F7F2E7] cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div
              className={`flex-1 grid gap-2 ${
                otherSeats.length <= 1
                  ? 'grid-cols-1'
                  : otherSeats.length === 2
                    ? 'grid-cols-2'
                    : 'grid-cols-3'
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
                    className={`rounded-xl px-3.5 py-2 border transition-colors flex items-center justify-between gap-2 ${
                      isSeatTurn
                        ? 'bg-[#0B1712]/85 border-[#F59E0B]'
                        : 'bg-[#0B1712]/60 border-[#243930]'
                    }`}
                  >
                    <span className="text-sm font-bold text-[#F7F2E7] truncate">{seat.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num text-xl font-extrabold text-[#F59E0B]">
                        {activeLocalMem ? activeLocalMem.scores[seat.id] || 0 : seat.deck.length}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {activeLocalMem && banner && (
            <div
              className={`text-center py-2 px-4 rounded-xl text-sm font-semibold border ${
                banner.type === 'match' || banner.type === 'win'
                  ? 'bg-[#F59E0B]/20 border-[#F59E0B]/55 text-[#FDE68A]'
                  : 'bg-[#0B1712]/80 border-[#243930] text-[#F7F2E7]'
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
          ) : localDecider ? (
            renderDeciderBoard({
              ds: localDecider,
              isOnline: false,
              canActAsChooser:
                category === 'local'
                  ? !seats.find((s) => s.id === localDecider.chooserId)?.isBot
                  : localDecider.chooserId === playerId,
              canActAsHolder:
                category === 'local'
                  ? !seats.find((s) => s.id === localDecider.holderId)?.isBot
                  : localDecider.holderId === playerId,
              isPassAndPlay: category === 'local',
              dealStep: localDealStep,
              onPickCard: handleLocalDeciderPick,
              onShuffleStack: handleLocalDeciderShuffle,
              onMoveTarget: handleLocalDeciderMove,
              onConfirmHide: handleLocalDeciderConfirmHide,
              onChooseStarter: handleLocalDeciderChooseStarter,
              onCompleteResolve: handleLocalDeciderComplete,
            })
          ) : (
            <div className="flex flex-col items-center justify-center py-6 min-h-[210px] gap-4">
              {localSweep ? (
                <>
                  <div
                    ref={localPileRef}
                    style={
                      localSweep.sweepTargetVector
                        ? ({
                            '--sweep-x': `${localSweep.sweepTargetVector.fromX}px`,
                            '--sweep-y': `${localSweep.sweepTargetVector.fromY}px`,
                          } as React.CSSProperties)
                        : undefined
                    }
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
                      const flyStyle =
                        isThrownTop && localSweep.throwOrigin
                          ? ({
                              '--throw-x': `${localSweep.throwOrigin.fromX}px`,
                              '--throw-y': `${localSweep.throwOrigin.fromY}px`,
                              '--throw-rot': `${localSweep.throwOrigin.rot}deg`,
                            } as React.CSSProperties)
                          : undefined;
                      return (
                        <div
                          key={entry.uid}
                          style={flyStyle}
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

                  <div className="px-3.5 py-1 rounded-full bg-[#F59E0B] text-[#0A1310] text-xs font-extrabold shadow-md animate-match-flash">
                    {localSweep.winnerName} +{localSweep.lootCount}
                  </div>
                </>
              ) : showLocalReveal ? (
                renderMatchRevealShowcase(localMatchReveal)
              ) : localStatus === 'finished' ? (
                <div className="bg-[#0B1712]/88 border border-[#F59E0B] rounded-2xl px-6 py-4 text-center space-y-1 animate-match-flash">
                  <div className="text-xl font-display font-extrabold text-[#FDE68A]">
                    {localWinner?.id === 'draw'
                      ? 'Match Draw!'
                      : `${localWinner?.name || 'Player'} Jit Gyaa!`}
                  </div>
                </div>
              ) : (
                <>
                  <div
                    ref={localPileRef}
                    className="relative w-32 h-40 flex items-center justify-center"
                  >
                    {centerPile.length === 0 ? (
                      <div className="w-24 h-34 rounded-lg border-2 border-dashed border-[#F59E0B]/40 bg-[#0A1A13]/40" />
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
                        const flyStyle =
                          isFlyingTop && localFlyingCard?.origin
                            ? ({
                                '--throw-x': `${localFlyingCard.origin.fromX}px`,
                                '--throw-y': `${localFlyingCard.origin.fromY}px`,
                                '--throw-rot': `${localFlyingCard.origin.rot}deg`,
                              } as React.CSSProperties)
                            : undefined;
                        return (
                          <div
                            key={entry.uid}
                            style={flyStyle}
                            className={`absolute ${stackPosClass} ${flyClass}`}
                          >
                            <MatchboxCard brand={entry.brand} size="lg" />
                          </div>
                        );
                      })
                    )}
                  </div>

                  {localStatus === 'playing' &&
                    ruleMode === 'classic' &&
                    !localDecider &&
                    centerPile.length >= 1 &&
                    (() => {
                      const alive = seats.filter((s) => s.deck.length > 0);
                      if (alive.length !== 1 || alive[0].isBot) return null;
                      const holderIdx = seats.findIndex((s) => s.id === alive[0].id);
                      if (holderIdx < 0) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => handleLocalThappa(holderIdx)}
                          className="min-h-[46px] px-6 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] border border-[#FDE68A]/50 text-white font-display font-extrabold text-sm tracking-wide shadow-lg cursor-pointer transition-transform active:scale-95 animate-match-flash"
                        >
                          Thappa!
                        </button>
                      );
                    })()}
                </>
              )}
            </div>
          )}

          {localStatus === 'playing' ? (
            activeLocalMem ? (
              <div className="bg-[#0B1712]/80 border border-[#243930] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-bold text-[#F7F2E7]">{mySeat?.name}</div>
                  <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                    {activeLocalMem.scores[playerId] || 0} Won
                  </div>
                </div>
                <span
                  className={`px-4 py-2 rounded-xl font-display font-bold text-xs border ${
                    (activeLocalMem.phase === 'ask' && activeLocalMem.askerIndex === 0) ||
                    (activeLocalMem.phase === 'guess' && activeLocalMem.guesserIndex === 0)
                      ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                      : 'bg-[#162620] text-[#CBD5CF] border-[#243930]'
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
              </div>
            ) : isMinimalClassic && bottomSeat ? (
              <InteractiveCardGaddi
                cardCount={bottomSeat.deck.length}
                topCard={bottomSeat.deck[0] ?? null}
                playerName={bottomSeat.name}
                canThrow={canSwipeBottom}
                isMixing={localMixupFlashId === bottomSeat.id}
                showMixup={false}
                pileRef={localPileRef}
                gaddiRef={localGaddiRef}
                onThrow={(origin) => executeLocalPlay(activeHumanSeatIdx, origin)}
                onMixup={() => undefined}
              />
            ) : null
          ) : (
            <div className="bg-[#0B1712]/80 border border-[#243930] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {(mySeat?.deck.length ?? 0) > 0 && (
                  <div
                    className={`relative w-11 h-16 flex items-center justify-center shrink-0 ${
                      localMixupFlashId === mySeat?.id ? 'animate-gaddi-shuffle-center' : ''
                    }`}
                  >
                    <MatchboxCard brand={mySeat?.deck[0] || 'nandi_red'} size="xs" />
                  </div>
                )}
                <div>
                  <div className="text-sm font-bold text-[#F7F2E7]">{mySeat?.name}</div>
                  <div className="font-mono-num text-xl font-bold text-[#F59E0B]">
                    {mySeat?.deck.length ?? totalMyCards}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!activeLocalMem && (mySeat?.deck.length ?? 0) > 1 && (
                  <button
                    type="button"
                    disabled={localMixupFlashId === mySeat?.id}
                    onClick={() => handleLocalMixupDeck(0)}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#162620] hover:bg-[#1E332B] border border-[#2E483D] hover:border-[#F59E0B]/60 text-[#FDE68A] text-sm font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
                  >
                    <Shuffle
                      className={`w-4 h-4 text-[#F59E0B] ${
                        localMixupFlashId === mySeat?.id ? 'animate-spin' : ''
                      }`}
                    />
                    <span>{localMixupFlashId === mySeat?.id ? 'Mixing...' : 'Mixup'}</span>
                  </button>
                )}
                {totalMyCards > 0 && (
                  <button
                    type="button"
                    onClick={startOfflineMatch}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white text-sm font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Play Again</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenVillage}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] text-sm font-bold flex items-center gap-2 cursor-pointer"
                >
                  <Trees className="w-4 h-4" />
                  <span>Village Search</span>
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    // Heritage Velvet Game Hub Lobby
    const topShowcaseBrands = [...MATCHBOX_BRANDS]
      .sort((a, b) => (inventory[b.id] || 0) - (inventory[a.id] || 0))
      .slice(0, 3);
    const commonCount = MATCHBOX_BRANDS.filter((b) => b.rarity === 'Common').reduce(
      (sum, b) => sum + (inventory[b.id] || 0),
      0,
    );
    const rareCount = totalMyCards - commonCount;

    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <div className="lg:col-span-7 club-panel rounded-2xl p-5 sm:p-7 space-y-5 shadow-md flex flex-col justify-between">
          <div className="space-y-5">
            {category !== 'online' && (
              <>
                <div className="space-y-2.5">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                    Select Rule Mode
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setRuleMode('classic')}
                      className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        ruleMode === 'classic'
                          ? 'bg-[#1B2F27] border-[#F59E0B] text-[#F7F2E7]'
                          : 'bg-[#0D1814] border-[#243930] text-[#A1B0A8] hover:border-[#39584B]'
                      }`}
                    >
                      <div className={`text-sm font-display font-bold ${ruleMode === 'classic' ? 'text-[#FDE68A]' : 'text-[#F7F2E7]'}`}>
                        Classic Match-to-Win
                      </div>
                      <div className="text-xs text-[#A1B0A8] mt-1">
                        Match the top card brand to sweep the whole pile
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRuleMode('memory')}
                      className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        ruleMode === 'memory'
                          ? 'bg-[#1B2F27] border-[#F59E0B] text-[#F7F2E7]'
                          : 'bg-[#0D1814] border-[#243930] text-[#A1B0A8] hover:border-[#39584B]'
                      }`}
                    >
                      <div className={`text-sm font-display font-bold ${ruleMode === 'memory' ? 'text-[#FDE68A]' : 'text-[#F7F2E7]'}`}>
                        Memory Guess
                      </div>
                      <div className="text-xs text-[#A1B0A8] mt-1">
                        Memorize face-up board, flip in place, ask &amp; guess
                      </div>
                    </button>
                  </div>
                </div>

                {category === 'bots' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                        Table Size
                      </label>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setBotCount(1)}
                          className={`min-h-[42px] flex-1 py-2 rounded-xl border text-sm font-semibold cursor-pointer transition-colors ${
                            botCount === 1
                              ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B] font-bold'
                              : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
                          }`}
                        >
                          1 vs 1
                        </button>
                        <button
                          type="button"
                          onClick={() => setBotCount(3)}
                          className={`min-h-[42px] flex-1 py-2 rounded-xl border text-sm font-semibold cursor-pointer transition-colors ${
                            botCount === 3
                              ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B] font-bold'
                              : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
                          }`}
                        >
                          4 Players
                        </button>
                      </div>
                    </div>
                    {ruleMode === 'memory' ? (
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                          Cards / Player ({memoryCardsPerPlayer} ={' '}
                          {memoryCardsPerPlayer * (botCount + 1)} total)
                        </label>
                        <div className="flex items-center gap-1.5">
                          {([10, 15, 20, 25] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setMemoryCardsPerPlayer(cnt)}
                              className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                                memoryCardsPerPlayer === cnt
                                  ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                  : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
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
                            className="flex-1 accent-[#F59E0B]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                            Bot Stack · <span className="font-mono-num text-[#FDE68A]">{friendStartCards}</span>
                          </label>
                          <div className="flex items-center gap-1">
                            {[15, 30].map((val) => (
                              <button
                                key={val}
                                type="button"
                                onClick={() => setFriendStartCards(val)}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                                  friendStartCards === val
                                    ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                    : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930]'
                                }`}
                              >
                                {val}
                              </button>
                            ))}
                            {totalMyCards >= 5 && (
                              <button
                                type="button"
                                onClick={() => setFriendStartCards(Math.min(300, totalMyCards))}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                                  friendStartCards === totalMyCards
                                    ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                    : 'bg-[#0D1814] text-[#FDE68A] border-[#243930]'
                                }`}
                              >
                                Equal
                              </button>
                            )}
                          </div>
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={Math.max(60, Math.min(300, totalMyCards))}
                          value={friendStartCards}
                          onChange={(e) => setFriendStartCards(Number(e.target.value))}
                          className="w-full accent-[#F59E0B] mt-2"
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                          Players
                        </label>
                        <div className="flex gap-2">
                          {([2, 3, 4] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setLocalPlayerCount(cnt)}
                              className={`min-h-[42px] flex-1 py-2 rounded-xl border text-sm font-semibold cursor-pointer transition-colors ${
                                localPlayerCount === cnt
                                  ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B] font-bold'
                                  : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
                              }`}
                            >
                              {cnt}P
                            </button>
                          ))}
                        </div>
                      </div>

                      {ruleMode === 'memory' ? (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                            Cards / Player ({memoryCardsPerPlayer} ={' '}
                            {memoryCardsPerPlayer * localPlayerCount} total)
                          </label>
                          <div className="flex items-center gap-1.5">
                            {([10, 15, 20, 25] as const).map((cnt) => (
                              <button
                                key={cnt}
                                type="button"
                                onClick={() => setMemoryCardsPerPlayer(cnt)}
                                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                                  memoryCardsPerPlayer === cnt
                                    ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                    : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930] hover:text-[#F7F2E7]'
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
                              className="flex-1 accent-[#F59E0B]"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="block text-xs font-semibold uppercase tracking-wider text-[#A1B0A8]">
                              Friend Stack · <span className="font-mono-num text-[#FDE68A]">{friendStartCards}</span>
                            </label>
                            {totalMyCards >= 5 && (
                              <button
                                type="button"
                                onClick={() => setFriendStartCards(Math.min(300, totalMyCards))}
                                className={`px-2 py-0.5 rounded text-[11px] font-bold border cursor-pointer ${
                                  friendStartCards === totalMyCards
                                    ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                    : 'bg-[#0D1814] text-[#FDE68A] border-[#243930]'
                                }`}
                              >
                                Equal
                              </button>
                            )}
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={Math.max(60, Math.min(300, totalMyCards))}
                            value={friendStartCards}
                            onChange={(e) => setFriendStartCards(Number(e.target.value))}
                            className="w-full accent-[#F59E0B] mt-2"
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
                          className="bg-[#0D1814] border border-[#243930] rounded-xl px-3 py-2.5 text-sm text-[#F7F2E7] placeholder:text-[#6E8077] focus:outline-none focus:border-[#F59E0B]"
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {category === 'online' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between text-xs text-[#A1B0A8]">
                  <span className={onlineReady ? 'text-[#34D399] font-semibold' : ''}>
                    Online Ready · ID: <span className="font-mono-num text-[#FDE68A]">{playerId}</span>
                  </span>
                  <span className="font-mono-num font-bold text-[#F59E0B]">
                    {totalMyCards} Cards
                  </span>
                </div>

                {onlineError && (
                  <div className="bg-[#2C1215] border border-[#7F1D1D] text-[#FECACA] text-sm rounded-xl px-4 py-2.5">
                    {onlineError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-display font-bold text-[#F7F2E7]">Host Room</div>
                      <div className="flex items-center gap-1 bg-[#0D1814] p-0.5 rounded-lg border border-[#243930]">
                        <button
                          type="button"
                          onClick={() => setRuleMode('classic')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                            ruleMode === 'classic'
                              ? 'bg-[#E03E24] text-white'
                              : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                          }`}
                        >
                          Classic
                        </button>
                        <button
                          type="button"
                          onClick={() => setRuleMode('memory')}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                            ruleMode === 'memory'
                              ? 'bg-[#E03E24] text-white'
                              : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                          }`}
                        >
                          Memory
                        </button>
                      </div>
                    </div>
                    {ruleMode === 'memory' && (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#A1B0A8]">
                        <span className="font-semibold">Cards / Player: {memoryCardsPerPlayer}</span>
                        <div className="flex items-center gap-1">
                          {([10, 15, 20, 25] as const).map((cnt) => (
                            <button
                              key={cnt}
                              type="button"
                              onClick={() => setMemoryCardsPerPlayer(cnt)}
                              className={`px-1.5 py-0.5 rounded font-bold border cursor-pointer ${
                                memoryCardsPerPlayer === cnt
                                  ? 'bg-[#F59E0B] text-[#0A1310] border-[#F59E0B]'
                                  : 'bg-[#0D1814] text-[#A1B0A8] border-[#243930]'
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
                      className="min-h-[42px] w-full py-2.5 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] disabled:opacity-45 text-white text-sm font-semibold cursor-pointer transition-colors"
                    >
                      {onlineBusy ? 'Creating...' : 'Create Room'}
                    </button>
                  </div>

                  <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-3">
                    <div className="text-sm font-display font-bold text-[#F7F2E7]">Join Room</div>
                    <input
                      type="text"
                      maxLength={8}
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      placeholder="ROOM CODE"
                      className="w-full bg-[#0D1814] border border-[#243930] rounded-xl px-3 py-2 text-sm font-mono-num uppercase tracking-wider text-[#F7F2E7] placeholder:text-[#6E8077] focus:outline-none focus:border-[#F59E0B]"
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
                      className="min-h-[42px] w-full py-2.5 rounded-xl bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-45 text-[#0A1310] text-sm font-bold cursor-pointer transition-colors"
                    >
                      {onlineBusy ? 'Joining...' : 'Join Room'}
                    </button>
                  </div>
                </div>

                {/* Friends & Requests Management */}
                <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#F7F2E7] flex items-center gap-1.5">
                      <Users className="w-4 h-4 text-[#F59E0B]" />
                      <span>Friends ({acceptedFriends.length})</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={40}
                        value={friendIdInput}
                        onChange={(e) => setFriendIdInput(e.target.value)}
                        placeholder="Friend ID (mb_...)"
                        className="w-36 bg-[#0D1814] border border-[#243930] rounded-lg px-2.5 py-1.5 text-xs font-mono-num text-[#F7F2E7] placeholder:text-[#6E8077] focus:outline-none focus:border-[#F59E0B]"
                      />
                      <button
                        type="button"
                        disabled={friendActionBusy === 'by_id' || !friendIdInput.trim()}
                        onClick={() => void handleAddFriendById()}
                        className="px-3 py-1.5 rounded-lg bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-45 text-[#0A1310] text-xs font-bold cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  </div>

                  {friendStatusMsg && (
                    <div className="text-xs font-medium text-[#FDE68A]">{friendStatusMsg}</div>
                  )}

                  {incomingFriendRequests.length > 0 && (
                    <div className="space-y-1.5">
                      {incomingFriendRequests.map((req) => (
                        <div
                          key={req.id}
                          className="bg-[#0D1814] border border-[#F59E0B]/45 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="text-[#CBD5CF]">
                            <span className="font-bold text-[#F7F2E7]">{req.friendName}</span> sent a
                            friend request
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={friendActionBusy === req.id}
                              onClick={() => void onAcceptFriendRequest(req.id)}
                              className="px-2.5 py-1 rounded bg-[#F59E0B] hover:bg-[#D97706] text-[#0A1310] font-bold cursor-pointer"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={friendActionBusy === req.id}
                              onClick={() => void onRemoveFriendship(req.id)}
                              className="p-1 rounded bg-[#162620] text-[#A1B0A8] hover:text-[#F7F2E7] cursor-pointer"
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
                    <p className="text-xs text-[#A1B0A8]">
                      Add friends using their Player ID, from the Ranks tab, or inside an Online room so you can invite them directly without typing room codes.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {acceptedFriends.map((f) => (
                        <span
                          key={f.id}
                          className="inline-flex items-center gap-1.5 bg-[#0D1814] border border-[#243930] rounded-lg px-2.5 py-1 text-xs font-semibold text-[#F7F2E7]"
                        >
                          <span>{f.friendName}</span>
                          <span className="font-mono-num text-[10px] text-[#A1B0A8]">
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

          <div className="pt-4 flex flex-wrap items-center gap-3 border-t border-[#243930]">
            {category !== 'online' && totalMyCards > 0 && (
              <button
                type="button"
                onClick={startOfflineMatch}
                className="min-h-[48px] flex-1 sm:flex-none px-6 py-3 rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-lg"
              >
                <Play className="w-4 h-4" />
                <span>Play ({totalMyCards})</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenVillage}
              className={`min-h-[48px] flex-1 sm:flex-none px-5 py-3 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                totalMyCards === 0
                  ? 'bg-[#E03E24] hover:bg-[#C8321A] text-white'
                  : 'bg-[#162620] hover:bg-[#1E332B] border border-[#2E483D] text-[#FDE68A]'
              }`}
            >
              <Trees className="w-4 h-4 text-[#F59E0B]" />
              <span>
                {totalMyCards === 0 ? '0 Cards — Village Search' : 'Village Search'}
              </span>
            </button>
          </div>
        </div>

        {/* Right Side: Royal Emerald Felt Showcase (All 21 Real Cards upright 0deg) */}
        <div className="lg:col-span-5 felt-table border-[5px] border-[#3B2216] rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-4 text-[#F7F2E7] shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="text-xs font-semibold text-[#FDE68A] uppercase tracking-wider">
                Your Stack · 21 Brands
              </span>
              <div className="text-xs text-[#CBD5CF] mt-1 font-mono-num">
                Common {commonCount} · Rare {rareCount}
              </div>
            </div>
            <span className="font-mono-num text-3xl font-extrabold text-[#F59E0B]">
              {totalMyCards}
            </span>
          </div>

          <div className="flex items-center justify-center py-2 gap-3.5">
            {topShowcaseBrands.map((b) => (
              <MatchboxCard key={b.id} brand={b.id} size="sm" />
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5 text-[11px] max-h-56 overflow-y-auto pr-1">
            {MATCHBOX_BRANDS.map((b) => (
              <div
                key={b.id}
                className="bg-[#0B1712]/55 border border-[#243930]/80 rounded-lg px-2 py-1.5 flex items-center justify-between gap-1"
              >
                <span className="text-[#E5ECE8] truncate">{b.name}</span>
                <span className="font-mono-num font-bold text-[#FDE68A]">
                  {inventory[b.id] || 0}
                </span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenVillage}
            className="min-h-[44px] w-full py-2.5 rounded-xl bg-[#0B1712]/65 hover:bg-[#0B1712]/85 border border-[#F59E0B]/35 text-xs font-semibold text-[#FDE68A] cursor-pointer transition-colors"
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
            <div className="club-panel grid grid-cols-3 sm:inline-grid gap-1 p-1 rounded-xl shadow-sm">
              <button
                type="button"
                onClick={() => setCategory('bots')}
                className={`min-h-[42px] px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'bots'
                    ? 'bg-[#E03E24] text-white'
                    : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                }`}
              >
                <Bot className="w-4 h-4 shrink-0" />
                <span>VS Bot</span>
              </button>
              <button
                type="button"
                onClick={() => setCategory('local')}
                className={`min-h-[42px] px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'local'
                    ? 'bg-[#E03E24] text-white'
                    : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Pass &amp; Play</span>
              </button>
              <button
                type="button"
                onClick={() => setCategory('online')}
                className={`min-h-[42px] px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  category === 'online'
                    ? 'bg-[#E03E24] text-white'
                    : 'text-[#A1B0A8] hover:text-[#F7F2E7]'
                }`}
              >
                <Wifi className="w-4 h-4 shrink-0" />
                <span>Online</span>
              </button>
            </div>
          ) : (
            <div />
          )}

          {/* Rules button & Direct Inline Player Name Editor */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowRulesModal(true)}
              className="min-h-[42px] club-panel hover:border-[#F59E0B]/50 rounded-xl px-3 py-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#FDE68A] cursor-pointer transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#F59E0B]" />
              <span>Rules</span>
            </button>

            <div className="min-h-[42px] club-panel rounded-xl px-3 py-1.5 flex items-center gap-2 shadow-sm">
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
                    className="w-32 sm:w-40 bg-[#0D1814] border border-[#F59E0B] rounded-md px-2 py-1 text-xs font-semibold text-[#F7F2E7] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={saveEditedName}
                    className="p-1 rounded-md bg-[#F59E0B] text-[#0A1310] cursor-pointer"
                    aria-label="Save Name"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <>
                  <span className="text-xs text-[#A1B0A8]">Name:</span>
                  <span className="text-xs font-bold text-[#F7F2E7] max-w-[130px] truncate">
                    {playerName}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftName(playerName);
                      setEditingName(true);
                    }}
                    className="p-1 rounded-md text-[#A1B0A8] hover:text-[#FDE68A] hover:bg-[#162620] cursor-pointer transition-colors"
                    aria-label="Edit Player Name"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {renderPlayableTable()}

      {/* Game Rules Modal */}
      {showRulesModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
          onClick={() => setShowRulesModal(false)}
        >
          <div
            className="w-full max-w-lg club-panel rounded-2xl p-6 space-y-4 shadow-2xl border border-[#2E483D]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-display font-bold text-[#FDE68A]">
                How to Play Matchbox Deck
              </h2>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="p-1.5 rounded-lg bg-[#162620] text-[#A1B0A8] hover:text-[#F7F2E7] cursor-pointer"
                aria-label="Close Rules"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#CBD5CF]">
              <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-1">
                <div className="font-display font-bold text-[#F7F2E7]">
                  1. Classic Match-to-Win
                </div>
                <p className="text-xs text-[#A1B0A8] leading-relaxed">
                  Players take turns throwing cards onto the center pile (and can Mixup their own deck anytime). Match the top brand to sweep the pile! If everyone runs out of cards with a pile left, the top-card holder triggers a Tera/Mera Decider round to settle who wins the stack.
                </p>
              </div>

              <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-1">
                <div className="font-display font-bold text-[#F7F2E7]">
                  2. Memory Guess Mode
                </div>
                <p className="text-xs text-[#A1B0A8] leading-relaxed">
                  Each player puts equal cards face-up on the board. Study their spots before they flip face-down in place. One player taps a hidden card to ask — if the opponent guesses the right brand, they keep it; otherwise the asker wins it!
                </p>
              </div>

              <div className="bg-[#162620] border border-[#243930] rounded-xl p-4 space-y-1">
                <div className="font-display font-bold text-[#F7F2E7]">
                  3. 3D Village Search
                </div>
                <p className="text-xs text-[#A1B0A8] leading-relaxed">
                  Running low on cards? Explore Clock Tower &amp; New Peak in 3D with Hero, Suneo, Baby, or Tobot Z to collect real rare &amp; common matchbox cards back into your deck.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowRulesModal(false)}
              className="w-full min-h-[44px] rounded-xl bg-[#E03E24] hover:bg-[#C8321A] text-white font-display font-bold text-sm cursor-pointer transition-colors"
            >
              Got It — Back to Table
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
