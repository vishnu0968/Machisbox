import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Hand,
  LogOut,
  Play,
  RotateCcw,
  Trees,
  Users,
  Wifi,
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
  PlayedCardEntry,
  PublicRoomState,
  RuleMode,
  shuffleArray,
} from '../shared/matchbox';
import {
  createOnlineRoom,
  joinOnlineRoom,
  leaveOnlineRoom,
  playOnlineCard,
  setOnlineRuleMode,
  slapOnlinePile,
  startOnlineMatch,
  subscribeOnlineRoom,
  syncOnlineInventory,
} from '../services/roomService';
import { MatchboxCard } from './MatchboxCard';
import { soundEngine } from '../utils/sound';

export type PlayCategory = 'bots' | 'local' | 'online';

interface LocalSeat {
  id: string;
  name: string;
  isBot: boolean;
  deck: MatchboxBrandId[];
}

interface TashTableProps {
  playerId: string;
  playerName: string;
  uid: string | null;
  inventory: CardInventory;
  initialCategory?: PlayCategory;
  initialJoinCode?: string;
  signingIn?: boolean;
  onSignIn?: () => void;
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
  signingIn = false,
  onSignIn,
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
  const [botCount, setBotCount] = useState<1 | 3>(1);
  const [localPlayerCount, setLocalPlayerCount] = useState<2 | 3 | 4>(2);
  const [friendStartCards, setFriendStartCards] = useState<number>(33);
  const [friendNames, setFriendNames] = useState<string[]>([
    'Player 2',
    'Player 3',
    'Player 4',
  ]);

  // Local / Bots match state
  const [localStatus, setLocalStatus] = useState<'setup' | 'playing' | 'finished'>('setup');
  const [seats, setSeats] = useState<LocalSeat[]>([]);
  const [turnIndex, setTurnIndex] = useState(0);
  const [centerPile, setCenterPile] = useState<PlayedCardEntry[]>([]);
  const [matchWindowActive, setMatchWindowActive] = useState(false);
  const [matchBrand, setMatchBrand] = useState<MatchboxBrandId | null>(null);
  const [banner, setBanner] = useState<{
    type: 'play' | 'match' | 'penalty' | 'win' | 'info';
    text: string;
  } | null>(null);
  const [localWinner, setLocalWinner] = useState<{ id: string; name: string } | null>(null);
  const biggestLootThisMatchRef = useRef(0);
  const matchResultRecordedRef = useRef(false);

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
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const onlineRecordedRef = useRef(false);
  const onlineBiggestLootRef = useRef(0);
  const optimisticThrowAtRef = useRef(0);
  const optimisticSlapAtRef = useRef(0);
  const moveLockRef = useRef(false);

  const onSyncRef = useRef(onSyncInventory);
  onSyncRef.current = onSyncInventory;
  const onRecordRef = useRef(onRecordMatchEnd);
  onRecordRef.current = onRecordMatchEnd;

  useEffect(() => {
    const isActive = category === 'online' && onlineRoom?.status === 'playing';
    onMatchActiveChange?.(isActive);
    return () => {
      onMatchActiveChange?.(false);
    };
  }, [category, onlineRoom?.status, onMatchActiveChange]);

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

  const handleOnlinePlayMove = useCallback(() => {
    if (!uid || !onlineRoom || onlineRoom.status !== 'playing') return;
    if (onlineRoom.matchWindowActive && onlineRoom.ruleMode === 'jhapat') return;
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
      const prevTop =
        onlineRoom.centerPile.length > 0
          ? onlineRoom.centerPile[onlineRoom.centerPile.length - 1]
          : null;
      const isClassicMatch =
        onlineRoom.ruleMode === 'classic' && prevTop !== null && prevTop.brand === cardBrand;

      optimisticThrowAtRef.current = Date.now();
      if (isClassicMatch) {
        soundEngine.playMatchSweep();
      } else {
        soundEngine.playCardSlap();
      }

      setOnlineRoom((prev) => {
        if (!prev || prev.status !== 'playing') return prev;
        if (prev.players[prev.currentTurnIndex]?.id !== uid) return prev;
        const me = prev.players[prev.currentTurnIndex];
        if (!me || me.cardCount <= 0) return prev;

        const nextPlayers = prev.players.map((p, idx) =>
          idx === prev.currentTurnIndex ? { ...p, cardCount: Math.max(0, p.cardCount - 1) } : p,
        );
        const optimisticEntry: PlayedCardEntry = {
          uid: `opt_${Date.now()}`,
          brand: cardBrand,
          playedById: uid,
          playedByName: me.name,
          rotation: Math.round((Math.random() - 0.5) * 20),
          offsetX: 0,
          offsetY: 0,
        };
        const nextPile = [...prev.centerPile, optimisticEntry].slice(-18);

        if (isClassicMatch) {
          return {
            ...prev,
            players: nextPlayers.map((p, idx) =>
              idx === prev.currentTurnIndex ? { ...p, cardCount: p.cardCount + nextPile.length } : p,
            ),
            centerPile: [],
          };
        }

        let nextTurn = prev.currentTurnIndex;
        if (!(prev.ruleMode === 'jhapat' && prevTop?.brand === cardBrand)) {
          for (let offset = 1; offset <= nextPlayers.length; offset++) {
            const cand = (prev.currentTurnIndex + offset) % nextPlayers.length;
            if (nextPlayers[cand].cardCount > 0) {
              nextTurn = cand;
              break;
            }
          }
        }

        return {
          ...prev,
          players: nextPlayers,
          currentTurnIndex: nextTurn,
          centerPile: nextPile,
          matchWindowActive: prev.ruleMode === 'jhapat' && prevTop?.brand === cardBrand,
          matchBrand: prev.ruleMode === 'jhapat' && prevTop?.brand === cardBrand ? cardBrand : prev.matchBrand,
        };
      });
    }

    void playOnlineCard(onlineRoom.code, uid).catch((err) => {
      setOnlineError(err instanceof Error ? err.message : 'Move failed. Please try again.');
    });
  }, [uid, onlineRoom, onlineTopCard]);

  const handleOnlineSlapMove = useCallback(() => {
    if (!uid || !onlineRoom || onlineRoom.status !== 'playing' || onlineRoom.ruleMode !== 'jhapat') {
      return;
    }
    setOnlineError(null);
    optimisticSlapAtRef.current = Date.now();
    if (onlineRoom.matchWindowActive) {
      soundEngine.playMatchSweep();
    } else {
      soundEngine.playPenaltyBuzz();
    }
    void slapOnlinePile(onlineRoom.code, uid).catch((err) => {
      setOnlineError(err instanceof Error ? err.message : 'Snap failed. Please try again.');
    });
  }, [uid, onlineRoom]);

  useEffect(() => {
    if (category !== 'online' || !uid || !activeRoomCode) {
      if (!activeRoomCode || !uid) {
        setOnlineRoom(null);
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
          if (next.lastEvent && prev?.lastEvent?.timestamp !== next.lastEvent.timestamp) {
            const justThrewLocally = Date.now() - optimisticThrowAtRef.current < 900;
            const justSlappedLocally = Date.now() - optimisticSlapAtRef.current < 900;
            if (next.lastEvent.type === 'match') {
              if (!justSlappedLocally && !(next.lastEvent.winnerId === uid && justThrewLocally)) {
                soundEngine.playMatchSweep();
              }
              if (
                next.lastEvent.winnerId === uid &&
                (next.lastEvent.lootedCount || 0) > onlineBiggestLootRef.current
              ) {
                onlineBiggestLootRef.current = next.lastEvent.lootedCount || 0;
              }
            } else if (next.lastEvent.type === 'penalty') {
              if (!justSlappedLocally) {
                soundEngine.playPenaltyBuzz();
              }
            } else if (next.lastEvent.type === 'play') {
              if (!justThrewLocally) {
                soundEngine.playCardSlap();
              }
            } else if (next.lastEvent.type === 'win') {
              soundEngine.playVictoryFanfare();
            }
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
  }, [category, uid, activeRoomCode]);

  useEffect(() => {
    if (category === 'online' && uid && onlineRoom?.code && onlineRoom.status === 'lobby') {
      void syncOnlineInventory(onlineRoom.code, uid, inventory).catch(() => undefined);
    }
  }, [category, uid, onlineRoom?.code, onlineRoom?.status, inventory]);

  const startOfflineMatch = () => {
    if (totalMyCards <= 0) {
      setBanner({
        type: 'penalty',
        text: 'Your deck has 0 cards left. Visit the 3D Village to collect more cards first.',
      });
      return;
    }

    const myDeck = inventoryToShuffledDeck(inventory);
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

    biggestLootThisMatchRef.current = 0;
    matchResultRecordedRef.current = false;
    setSeats(initialSeats);
    setTurnIndex(0);
    setCenterPile([]);
    setMatchWindowActive(false);
    setMatchBrand(null);
    setLocalWinner(null);
    setBanner({
      type: 'info',
      text: `Match started. ${initialSeats[0].name} plays first.`,
    });
    setLocalStatus('playing');
  };

  const executeLocalPlay = useCallback(
    (seatIdx: number) => {
      if (localStatus !== 'playing' || matchWindowActive) return;
      if (seatIdx !== turnIndex) return;

      const actor = seats[seatIdx];
      if (!actor || actor.deck.length === 0) return;

      const nextSeats = seats.map((s) => ({ ...s, deck: [...s.deck] }));
      const activeActor = nextSeats[seatIdx];
      const thrown = activeActor.deck.shift()!;

      const prevTop = centerPile.length > 0 ? centerPile[centerPile.length - 1] : null;
      const entry: PlayedCardEntry = {
        uid: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        brand: thrown,
        playedById: activeActor.id,
        playedByName: activeActor.name,
        rotation: Math.round((Math.random() - 0.5) * 26),
        offsetX: Math.round((Math.random() - 0.5) * 14),
        offsetY: Math.round((Math.random() - 0.5) * 12),
      };
      const updatedPile = [...centerPile, entry];
      const isMatch = prevTop !== null && prevTop.brand === thrown;

      if (isMatch && ruleMode === 'classic') {
        soundEngine.playMatchSweep();
        const lootCount = updatedPile.length;
        activeActor.deck.push(...updatedPile.map((c) => c.brand));
        setCenterPile([]);
        setMatchWindowActive(false);
        setMatchBrand(null);

        if (activeActor.id === playerId && lootCount > biggestLootThisMatchRef.current) {
          biggestLootThisMatchRef.current = lootCount;
        }

        const alive = nextSeats.filter((s) => s.deck.length > 0);
        if (alive.length === 1) {
          soundEngine.playVictoryFanfare();
          setLocalWinner({ id: alive[0].id, name: alive[0].name });
          setLocalStatus('finished');
          setBanner({
            type: 'win',
            text: `${alive[0].name} won the match with ${alive[0].deck.length} cards!`,
          });
        } else {
          setBanner({
            type: 'match',
            text: `MATCH! ${activeActor.name} paired ${BRAND_MAP[thrown].name} and swept ${lootCount} cards!`,
          });
          setTurnIndex(seatIdx);
        }
      } else if (isMatch && ruleMode === 'jhapat') {
        soundEngine.playCardSlap();
        setCenterPile(updatedPile);
        setMatchWindowActive(true);
        setMatchBrand(thrown);
        setBanner({
          type: 'match',
          text: `MATCHED ${BRAND_MAP[thrown].name}! Tap SNAP now!`,
        });
      } else {
        soundEngine.playCardSlap();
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
    [seats, localStatus, matchWindowActive, turnIndex, centerPile, ruleMode, playerId],
  );

  const executeLocalSlap = useCallback(
    (slapperSeatIdx: number) => {
      if (localStatus !== 'playing' || ruleMode !== 'jhapat') return;

      const nextSeats = seats.map((s) => ({ ...s, deck: [...s.deck] }));
      const slapper = nextSeats[slapperSeatIdx];
      if (!slapper) return;

      if (matchWindowActive) {
        soundEngine.playMatchSweep();
        const lootCount = centerPile.length;
        slapper.deck.push(...centerPile.map((c) => c.brand));
        setCenterPile([]);
        setMatchWindowActive(false);
        setMatchBrand(null);

        if (slapper.id === playerId && lootCount > biggestLootThisMatchRef.current) {
          biggestLootThisMatchRef.current = lootCount;
        }

        setBanner({
          type: 'match',
          text: `SNAP! ${slapper.name} claimed ${lootCount} cards!`,
        });

        const alive = nextSeats.filter((s) => s.deck.length > 0);
        if (alive.length === 1) {
          soundEngine.playVictoryFanfare();
          setLocalWinner({ id: alive[0].id, name: alive[0].name });
          setLocalStatus('finished');
        } else {
          setTurnIndex(slapperSeatIdx);
        }
      } else {
        soundEngine.playPenaltyBuzz();
        const penalty = Math.min(2, slapper.deck.length);
        const penaltyEntries: PlayedCardEntry[] = [];
        for (let i = 0; i < penalty; i++) {
          const c = slapper.deck.shift()!;
          penaltyEntries.push({
            uid: `pen_${Date.now()}_${i}`,
            brand: c,
            playedById: slapper.id,
            playedByName: slapper.name,
            rotation: Math.round((Math.random() - 0.5) * 20),
            offsetX: 0,
            offsetY: 0,
          });
        }
        const alive = nextSeats.filter((s) => s.deck.length > 0);
        if (alive.length === 1) {
          const champ = alive[0];
          champ.deck.push(
            ...centerPile.map((c) => c.brand),
            ...penaltyEntries.map((c) => c.brand),
          );
          setCenterPile([]);
          soundEngine.playVictoryFanfare();
          setLocalWinner({ id: champ.id, name: champ.name });
          setLocalStatus('finished');
          setBanner({
            type: 'win',
            text: `${champ.name} won the match with ${champ.deck.length} cards!`,
          });
        } else {
          setCenterPile((p) => [...penaltyEntries, ...p]);
          setBanner({
            type: 'penalty',
            text: `False snap! ${slapper.name} forfeited ${penalty} penalty cards.`,
          });
        }
      }

      setSeats(nextSeats);

      const mySeat = nextSeats.find((s) => s.id === playerId);
      if (mySeat) {
        onSyncRef.current(deckToInventory(mySeat.deck));
      }
    },
    [seats, localStatus, ruleMode, matchWindowActive, centerPile, playerId],
  );

  useEffect(() => {
    if (localStatus === 'finished' && localWinner && !matchResultRecordedRef.current) {
      matchResultRecordedRef.current = true;
      onRecordRef.current(localWinner.id === playerId, biggestLootThisMatchRef.current);
    }
  }, [localStatus, localWinner, playerId]);

  useEffect(() => {
    if (category !== 'bots' || localStatus !== 'playing' || matchWindowActive) return;
    const active = seats[turnIndex];
    if (!active || !active.isBot) return;

    const timer = window.setTimeout(() => {
      executeLocalPlay(turnIndex);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [category, localStatus, matchWindowActive, seats, turnIndex, executeLocalPlay]);

  useEffect(() => {
    if (category !== 'bots' || localStatus !== 'playing' || !matchWindowActive) return;
    const botIdx = seats.findIndex((s) => s.isBot && s.deck.length > 0);
    if (botIdx < 0) return;

    const reactionMs = 750 + Math.floor(Math.random() * 550);
    const timer = window.setTimeout(() => {
      executeLocalSlap(botIdx);
    }, reactionMs);
    return () => window.clearTimeout(timer);
  }, [category, localStatus, matchWindowActive, seats, executeLocalSlap]);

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

  const isOnlinePlaying = category === 'online' && onlineRoom !== null;
  const activePile = isOnlinePlaying ? onlineRoom.centerPile : centerPile;
  const activeTopCard = activePile.length > 0 ? activePile[activePile.length - 1] : null;
  const activeMatchWindow = isOnlinePlaying ? onlineRoom.matchWindowActive : matchWindowActive;
  const activeRuleMode = isOnlinePlaying ? onlineRoom.ruleMode : ruleMode;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space' || e.code === 'Enter') {
        if (isOnlinePlaying && onlineRoom?.status === 'playing' && uid) {
          const isMyTurn =
            onlineRoom.players[onlineRoom.currentTurnIndex]?.id === uid &&
            !onlineRoom.matchWindowActive;
          if (onlineRoom.matchWindowActive && onlineRoom.ruleMode === 'jhapat') {
            e.preventDefault();
            handleOnlineSlapMove();
          } else if (isMyTurn) {
            e.preventDefault();
            handleOnlinePlayMove();
          }
        } else if (!isOnlinePlaying && localStatus === 'playing') {
          if (matchWindowActive && ruleMode === 'jhapat') {
            e.preventDefault();
            executeLocalSlap(0);
          } else if (turnIndex === 0 && !matchWindowActive) {
            e.preventDefault();
            executeLocalPlay(0);
          }
        }
      } else if (e.key.toLowerCase() === 's') {
        if (
          isOnlinePlaying &&
          onlineRoom?.status === 'playing' &&
          onlineRoom.ruleMode === 'jhapat' &&
          uid
        ) {
          handleOnlineSlapMove();
        } else if (!isOnlinePlaying && localStatus === 'playing' && ruleMode === 'jhapat') {
          executeLocalSlap(0);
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
    handleOnlineSlapMove,
    localStatus,
    matchWindowActive,
    ruleMode,
    turnIndex,
    executeLocalPlay,
    executeLocalSlap,
  ]);

  const renderPlayableTable = () => {
    if (isOnlinePlaying) {
      const room = onlineRoom;
      const mySeat = room.players.find((p) => p.id === playerId);
      const isMyTurn =
        room.status === 'playing' &&
        room.players[room.currentTurnIndex]?.id === playerId &&
        !room.matchWindowActive;
      const opponents = room.players.filter((p) => p.id !== playerId);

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
                Rule: {room.ruleMode === 'jhapat' ? 'Snap Reflex' : 'Classic Match-to-Win'}
              </span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  const codeToLeave = room.code;
                  setOnlineRoom(null);
                  setActiveRoomCode(null);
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
                    Share code <span className="font-mono-num text-[#0F4A33] font-bold">{room.code}</span> with remote friends so they can join live.
                  </p>
                </div>

                {room.hostId === playerId && (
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
                          setOnlineRuleMode(room.code, uid, 'jhapat'),
                        )
                      }
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                        room.ruleMode === 'jhapat'
                          ? 'bg-[#D9381E] text-white'
                          : 'text-[#5A6270] hover:text-[#14181F]'
                      }`}
                    >
                      Snap Reflex
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                {room.players.map((p) => (
                  <div
                    key={p.id}
                    className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-3.5 flex items-center justify-between"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#14181F] flex items-center gap-1.5">
                        <span className="truncate max-w-[120px]">{p.name}</span>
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
                ))}
              </div>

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

          {room.status !== 'lobby' && (
            <div className="felt-table border-[6px] border-[#3D2417] rounded-2xl p-4 sm:p-6 shadow-xl space-y-5 text-white">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {opponents.map((opp) => {
                  const isTurn =
                    room.status === 'playing' &&
                    room.players[room.currentTurnIndex]?.id === opp.id;
                  return (
                    <div
                      key={opp.id}
                      className={`rounded-xl px-4 py-3 border transition-colors flex items-center justify-between ${
                        isTurn
                          ? 'bg-black/45 border-[#F59E0B]'
                          : 'bg-black/25 border-white/15'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-semibold text-white flex items-center gap-2">
                          <span>{opp.name}</span>
                          {!opp.connected && (
                            <span className="text-[10px] text-white/60">(Offline)</span>
                          )}
                        </div>
                        <div className="text-xs text-white/75 mt-0.5">
                          {isTurn
                            ? 'Playing turn...'
                            : opp.cardCount === 0
                              ? 'Out of cards'
                              : 'Waiting'}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono-num text-xl font-bold text-[#F59E0B]">
                          {opp.cardCount}
                        </div>
                        <div className="text-[10px] text-white/70 uppercase">Cards</div>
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

              <div className="flex flex-col items-center justify-center py-6 relative min-h-[220px]">
                <div className="relative w-32 h-40 flex items-center justify-center">
                  {activePile.length === 0 ? (
                    <div className="w-24 h-34 rounded-lg border-2 border-dashed border-white/25 flex flex-col items-center justify-center text-center p-2">
                      <span className="text-xs text-white/80 font-medium">Empty Pile</span>
                      <span className="text-[11px] text-white/60 mt-1">Throw First Card</span>
                    </div>
                  ) : (
                    activePile.slice(-7).map((entry, idx, arr) => (
                      <div
                        key={entry.uid}
                        className="absolute transition-transform duration-150"
                        style={{
                          transform: `translate(${entry.offsetX}px, ${entry.offsetY}px) rotate(${entry.rotation}deg)`,
                          zIndex: idx + 1,
                        }}
                      >
                        <MatchboxCard
                          brand={entry.brand}
                          size="lg"
                          highlighted={activeMatchWindow && idx === arr.length - 1}
                        />
                      </div>
                    ))
                  )}
                </div>

                <div className="mt-4 flex items-center gap-3 text-xs text-white/85 font-mono-num">
                  <span>Table Pile: {activePile.length} Cards</span>
                  {activeTopCard && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Top Card: {BRAND_MAP[activeTopCard.brand].name}</span>
                    </>
                  )}
                </div>

                {activeRuleMode === 'jhapat' && room.status === 'playing' && (
                  <button
                    type="button"
                    disabled={!uid}
                    onClick={handleOnlineSlapMove}
                    className={`mt-4 px-7 py-3 rounded-xl font-display font-extrabold text-base flex items-center gap-2 transition-transform active:scale-95 cursor-pointer shadow-xl ${
                      activeMatchWindow
                        ? 'bg-[#F59E0B] text-[#14181F] animate-match-flash'
                        : 'bg-black/40 text-white/75 border border-white/15 hover:bg-black/55'
                    }`}
                  >
                    <Hand className="w-5 h-5" />
                    <span>{activeMatchWindow ? 'SNAP NOW!' : 'Snap (Wait for Match)'}</span>
                  </button>
                )}
              </div>

              <div className="bg-black/35 border border-white/15 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="relative">
                    {mySeat && mySeat.cardCount > 0 ? (
                      <MatchboxCard
                        brand="soni"
                        faceDown
                        size="sm"
                        onClick={isMyTurn && uid ? handleOnlinePlayMove : undefined}
                        className={
                          isMyTurn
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
                    <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                      {mySeat?.cardCount ?? totalMyCards} Cards
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {room.status === 'playing' ? (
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
          )}
        </div>
      );
    }

    if (localStatus !== 'setup') {
      const mySeat = seats[0];
      const otherSeats = seats.slice(1);
      const isPlayer1Turn = localStatus === 'playing' && turnIndex === 0 && !matchWindowActive;

      return (
        <div className="felt-table border-[6px] border-[#3D2417] rounded-2xl p-4 sm:p-6 shadow-xl space-y-5 text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-white/80 flex items-center gap-2">
              <span>{category === 'bots' ? 'VS Computer' : 'Local Pass & Play'}</span>
              <span aria-hidden="true">·</span>
              <span>{ruleMode === 'jhapat' ? 'Snap Reflex' : 'Classic Match-to-Win'}</span>
            </div>
            <button
              type="button"
              onClick={() => setLocalStatus('setup')}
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
              const isSeatTurn = localStatus === 'playing' && turnIndex === seatIdx;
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
                      {seat.deck.length} Cards
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {!seat.isBot && localStatus === 'playing' && (
                      <>
                        <button
                          type="button"
                          disabled={!isSeatTurn || matchWindowActive}
                          onClick={() => executeLocalPlay(seatIdx)}
                          className={`px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                            isSeatTurn && !matchWindowActive
                              ? 'bg-[#D9381E] text-white'
                              : 'bg-white/15 text-white/50 cursor-not-allowed'
                          }`}
                        >
                          Throw
                        </button>
                        {ruleMode === 'jhapat' && (
                          <button
                            type="button"
                            onClick={() => executeLocalSlap(seatIdx)}
                            className={`px-3 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                              matchWindowActive
                                ? 'bg-[#F59E0B] text-[#14181F]'
                                : 'bg-black/35 text-white/75 border border-white/15'
                            }`}
                          >
                            SNAP
                          </button>
                        )}
                      </>
                    )}
                    {seat.isBot && (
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

          <div className="flex flex-col items-center justify-center py-6 min-h-[220px]">
            <div className="relative w-32 h-40 flex items-center justify-center">
              {centerPile.length === 0 ? (
                <div className="w-24 h-34 rounded-lg border-2 border-dashed border-white/25 flex flex-col items-center justify-center text-center p-2">
                  <span className="text-xs text-white/80 font-medium">Empty Pile</span>
                  <span className="text-[11px] text-white/60 mt-1">Throw a Card</span>
                </div>
              ) : (
                centerPile.slice(-7).map((entry, idx, arr) => (
                  <div
                    key={entry.uid}
                    className="absolute transition-transform duration-150"
                    style={{
                      transform: `translate(${entry.offsetX}px, ${entry.offsetY}px) rotate(${entry.rotation}deg)`,
                      zIndex: idx + 1,
                    }}
                  >
                    <MatchboxCard
                      brand={entry.brand}
                      size="lg"
                      highlighted={matchWindowActive && idx === arr.length - 1}
                    />
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 flex items-center gap-3 text-xs text-white/85 font-mono-num">
              <span>Table Pile: {centerPile.length} Cards</span>
              {activeTopCard && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Top Card: {BRAND_MAP[activeTopCard.brand].name}</span>
                </>
              )}
            </div>

            {ruleMode === 'jhapat' && localStatus === 'playing' && (
              <button
                type="button"
                onClick={() => executeLocalSlap(0)}
                className={`mt-4 px-7 py-3 rounded-xl font-display font-extrabold text-base flex items-center gap-2 transition-transform active:scale-95 cursor-pointer shadow-xl ${
                  matchWindowActive
                    ? 'bg-[#F59E0B] text-[#14181F] animate-match-flash'
                    : 'bg-black/40 text-white/75 border border-white/15 hover:bg-black/55'
                }`}
              >
                <Hand className="w-5 h-5" />
                <span>{matchWindowActive ? `${playerName}: SNAP NOW!` : 'Snap (Wait for Match)'}</span>
              </button>
            )}
          </div>

          <div className="bg-black/35 border border-white/15 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {mySeat && mySeat.deck.length > 0 ? (
                <MatchboxCard
                  brand="soni"
                  faceDown
                  size="sm"
                  onClick={isPlayer1Turn ? () => executeLocalPlay(0) : undefined}
                  className={
                    isPlayer1Turn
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
                <div className="font-mono-num text-2xl font-bold text-[#F59E0B]">
                  {mySeat?.deck.length ?? totalMyCards} Cards
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {localStatus === 'playing' ? (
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
                      onClick={() => setRuleMode('jhapat')}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        ruleMode === 'jhapat'
                          ? 'bg-[#FFF5F2] border-[#D9381E] text-[#14181F]'
                          : 'bg-[#FAF9F5] border-[#E4DFD3] text-[#5A6270] hover:border-[#C9C1B0]'
                      }`}
                    >
                      <div className="text-sm font-bold text-[#14181F]">Snap</div>
                      <div className="text-xs text-[#5A6270] mt-0.5">
                        Fastest tap wins pile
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
                    {onlineReady ? 'Online Ready' : 'Sign In Required'}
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

                {!onlineReady ? (
                  <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-5 text-center space-y-3">
                    <div className="text-sm font-bold text-[#14181F]">
                      Sign in with Google to host or join live online rooms
                    </div>
                    <button
                      type="button"
                      disabled={signingIn}
                      onClick={onSignIn}
                      className="px-5 py-2.5 rounded-lg bg-[#D9381E] hover:bg-[#be2e17] disabled:opacity-60 text-white text-sm font-semibold cursor-pointer"
                    >
                      {signingIn ? 'Signing In...' : 'Sign In with Google'}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="bg-[#FAF9F5] border border-[#E4DFD3] rounded-xl p-4 space-y-3">
                      <div className="text-sm font-bold text-[#14181F]">Host Room</div>
                      <button
                        type="button"
                        disabled={onlineBusy || totalMyCards < 1}
                        onClick={() =>
                          uid &&
                          void handleOnlineAction(async () => {
                            const code = await createOnlineRoom({
                              uid,
                              playerName,
                              inventory,
                              ruleMode,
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
                          uid &&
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
                )}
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

        {/* Right Side: Emerald Felt Deck */}
        <div className="lg:col-span-5 felt-table border-[6px] border-[#3D2417] rounded-2xl p-5 sm:p-6 flex flex-col justify-between space-y-4 text-white shadow-xl">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold text-[#FDE68A] uppercase tracking-wider">
              Your Stack
            </span>
            <span className="font-mono-num text-3xl font-extrabold text-white">
              {totalMyCards}
            </span>
          </div>

          <div className="flex items-center justify-center py-2 gap-3">
            <MatchboxCard brand="soni" size="sm" className="-rotate-6" />
            <MatchboxCard brand="ship" size="sm" className="translate-y-1" />
            <MatchboxCard brand="taj" size="sm" className="rotate-6" />
          </div>

          <div className="grid grid-cols-4 gap-1.5 text-[11px]">
            {MATCHBOX_BRANDS.map((b) => (
              <div
                key={b.id}
                className="bg-black/25 border border-white/10 rounded-lg px-2 py-1.5 flex items-center justify-between"
              >
                <span className="text-white/80 truncate">{b.name}</span>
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
      {!isOnlinePlaying && localStatus === 'setup' && (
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
      )}

      {renderPlayableTable()}
    </div>
  );
};
