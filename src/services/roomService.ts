import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  type Timestamp,
  type Unsubscribe,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  type CardInventory,
  type DeciderCard,
  type DeciderGameState,
  deckToInventory,
  inventoryToShuffledDeck,
  type MatchboxBrandId,
  type MemoryBoardCard,
  type MemoryGameState,
  normalizeInventory,
  type PlayedCardEntry,
  type PublicRoomState,
  type RoomEventBanner,
  type RoomPlayer,
  type RuleMode,
  shuffleArray,
  BRAND_MAP,
} from '../shared/matchbox';
import {
  type GuestActionPayload,
  type GuestActionType,
  type PlayDeltaPacket,
  type RoomDocState,
  type RoomPlayerRecord,
  RoomP2PSession,
} from './p2pRoomSync';

interface FirestoreRoomPlayer extends RoomPlayerRecord {}

interface FirestoreRoomDoc extends RoomDocState {
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface RoomSnapshotResult {
  room: PublicRoomState;
  myInventory: CardInventory;
  myTopCard: MatchboxBrandId | null;
}

interface ActiveRoomController {
  code: string;
  myUid: string;
  p2p: RoomP2PSession;
  latestDoc: FirestoreRoomDoc | null;
  latestEventTs: number;
  p2pSeq: number;
  hasP2PBaseline: boolean;
  checkpointTimer: number | null;
  lastCheckpointedTs: number;
  emit: (result: RoomSnapshotResult | null) => void;
}

const activeControllers = new Map<string, ActiveRoomController>();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeRandomCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return code;
}

function sanitizeDisplayName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ').slice(0, 24);
  return clean.length > 0 ? clean : 'Player';
}

function nextMonotonicTimestamp(prevTs: number | undefined): number {
  return Math.max(Date.now(), (prevTs || 0) + 1);
}

function cloneMemoryState(ms: MemoryGameState | null | undefined): MemoryGameState | null {
  if (!ms) return null;
  return {
    phase: ms.phase,
    cardsPerPlayer: ms.cardsPerPlayer,
    revealEndsAt: ms.revealEndsAt,
    board: Array.isArray(ms.board) ? ms.board.map((c) => ({ ...c })) : [],
    askerIndex: ms.askerIndex,
    guesserIndex: ms.guesserIndex,
    selectedCardIdx: ms.selectedCardIdx ?? null,
    guessedBrand: ms.guessedBrand ?? null,
    lastWasCorrect: ms.lastWasCorrect ?? null,
    lastWinnerId: ms.lastWinnerId ?? null,
    lastWinnerName: ms.lastWinnerName ?? null,
    scores: { ...(ms.scores || {}) },
  };
}

function cloneDeciderState(ds: DeciderGameState | null | undefined): DeciderGameState | null {
  if (!ds) return null;
  return {
    phase: ds.phase,
    holderId: ds.holderId,
    holderName: ds.holderName,
    chooserId: ds.chooserId,
    chooserName: ds.chooserName,
    stack: Array.isArray(ds.stack) ? ds.stack.map((c) => ({ ...c })) : [],
    targetUid: ds.targetUid ?? null,
    targetBrand: ds.targetBrand ?? null,
    hasDuplicateBrand: Boolean(ds.hasDuplicateBrand),
    starterSide: ds.starterSide ?? null,
    winnerId: ds.winnerId ?? null,
    winnerName: ds.winnerName ?? null,
  };
}

function cloneRoomDoc(docData: RoomDocState): FirestoreRoomDoc {
  const playersCopy: Record<string, FirestoreRoomPlayer> = {};
  for (const key of Object.keys(docData.players)) {
    const p = docData.players[key];
    if (p) {
      playersCopy[key] = {
        ...p,
        deck: [...p.deck],
      };
    }
  }
  return {
    code: docData.code,
    hostId: docData.hostId,
    status: docData.status,
    ruleMode: docData.ruleMode === 'memory' ? 'memory' : 'classic',
    cardsPerPlayer: typeof docData.cardsPerPlayer === 'number' ? docData.cardsPerPlayer : 15,
    playerIds: [...docData.playerIds],
    players: playersCopy,
    currentTurnIndex: docData.currentTurnIndex,
    centerPile: docData.centerPile.map((c) => ({ ...c })),
    matchWindowActive: Boolean(docData.matchWindowActive),
    matchBrand: docData.matchBrand ?? null,
    memoryState: cloneMemoryState(docData.memoryState),
    deciderState: cloneDeciderState(docData.deciderState),
    lastEvent: docData.lastEvent ? { ...docData.lastEvent } : null,
    winnerId: docData.winnerId,
    winnerName: docData.winnerName,
  };
}

function toWireDoc(docData: RoomDocState): RoomDocState {
  return cloneRoomDoc(docData);
}

function toPublicState(data: RoomDocState, myUid: string): RoomSnapshotResult {
  const orderedPlayers: RoomPlayer[] = [];
  data.playerIds.forEach((id, idx) => {
    const seat = data.players[id];
    if (!seat) return;
    orderedPlayers.push({
      id: seat.id,
      name: seat.name,
      uid: seat.uid,
      cardCount: seat.deck.length,
      connected: seat.connected,
      seatIndex: idx,
    });
  });

  const mySeat = data.players[myUid];
  const myInventory = mySeat ? deckToInventory(mySeat.deck) : deckToInventory([]);
  const myTopCard = mySeat && mySeat.deck.length > 0 ? mySeat.deck[0] : null;

  return {
    room: {
      code: data.code,
      hostId: data.hostId,
      status: data.status,
      ruleMode: data.ruleMode === 'memory' ? 'memory' : 'classic',
      cardsPerPlayer: typeof data.cardsPerPlayer === 'number' ? data.cardsPerPlayer : 15,
      players: orderedPlayers,
      currentTurnIndex: data.currentTurnIndex,
      centerPile: data.centerPile.slice(-18),
      matchWindowActive: Boolean(data.matchWindowActive),
      matchBrand: data.matchBrand ?? null,
      memoryState: cloneMemoryState(data.memoryState),
      deciderState: cloneDeciderState(data.deciderState),
      lastEvent: data.lastEvent,
      winnerId: data.winnerId,
      winnerName: data.winnerName,
    },
    myInventory,
    myTopCard,
  };
}

function advanceTurn(room: RoomDocState): void {
  const n = room.playerIds.length;
  if (n === 0) return;
  for (let offset = 1; offset <= n; offset++) {
    const idx = (room.currentTurnIndex + offset) % n;
    const pid = room.playerIds[idx];
    const seat = room.players[pid];
    if (seat && seat.deck.length > 0) {
      room.currentTurnIndex = idx;
      return;
    }
  }
}

function checkVictory(room: RoomDocState, ts: number): boolean {
  const activeSeats = room.playerIds
    .map((id) => room.players[id])
    .filter((s): s is FirestoreRoomPlayer => Boolean(s) && s.deck.length > 0);

  if (activeSeats.length === 1 && room.centerPile.length === 0 && room.playerIds.length >= 2) {
    const champ = activeSeats[0];
    const prevMatchEvent = room.lastEvent?.type === 'match' ? room.lastEvent : null;
    const matchedBrand = prevMatchEvent?.matchedBrand;
    const matchInfoText = matchedBrand
      ? ` by matching ${BRAND_MAP[matchedBrand].name} (+${prevMatchEvent?.lootedCount || 0} cards)`
      : '';
    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.deciderState = null;
    room.winnerId = champ.id;
    room.winnerName = champ.name.slice(0, 40);
    room.lastEvent = {
      type: 'win',
      message: `${champ.name} won the match${matchInfoText} with ${champ.deck.length} cards!`.slice(0, 200),
      winnerId: champ.id,
      winnerName: champ.name.slice(0, 40),
      ...(prevMatchEvent?.actorId ? { actorId: prevMatchEvent.actorId } : {}),
      ...(prevMatchEvent?.actorName ? { actorName: prevMatchEvent.actorName } : {}),
      ...(prevMatchEvent?.previousCardByName
        ? { previousCardByName: prevMatchEvent.previousCardByName }
        : {}),
      ...(matchedBrand ? { matchedBrand } : {}),
      ...(prevMatchEvent?.lootedCount !== undefined
        ? { lootedCount: prevMatchEvent.lootedCount }
        : {}),
      timestamp: ts,
    };
    return true;
  }

  if (activeSeats.length === 0 && room.playerIds.length > 0) {
    if (room.centerPile.length >= 2) {
      const topEntry = room.centerPile[room.centerPile.length - 1];
      const holder = room.players[topEntry.playedById] || room.players[room.playerIds[0]];
      let chooserId: string | null = null;
      for (let i = room.centerPile.length - 2; i >= 0; i--) {
        const pid = room.centerPile[i].playedById;
        if (pid !== holder.id && room.players[pid]) {
          chooserId = pid;
          break;
        }
      }
      if (!chooserId) {
        chooserId = room.playerIds.find((id) => id !== holder.id) || holder.id;
      }
      const chooser = room.players[chooserId] || holder;
      const stack: DeciderCard[] = room.centerPile.map((c, idx) => ({
        uid: (c.uid || `dc_${ts}_${idx}`).slice(0, 64),
        brand: c.brand,
        isTarget: false,
      }));
      room.centerPile = [];
      room.matchWindowActive = false;
      room.matchBrand = null;
      room.deciderState = {
        phase: 'choose_card',
        holderId: holder.id,
        holderName: holder.name.slice(0, 40),
        chooserId: chooser.id,
        chooserName: chooser.name.slice(0, 40),
        stack,
        targetUid: null,
        targetBrand: null,
        hasDuplicateBrand: false,
        starterSide: null,
        winnerId: null,
        winnerName: null,
      };
      room.lastEvent = {
        type: 'info',
        actorId: holder.id,
        actorName: holder.name.slice(0, 40),
        message: `All cards ran out! ${holder.name} took all ${stack.length} cards — ${chooser.name} picks 1 card for Tera-Mera!`.slice(
          0,
          200,
        ),
        timestamp: ts,
      };
      return true;
    }

    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.deciderState = null;
    room.winnerId = null;
    room.winnerName = 'Draw';
    room.lastEvent = {
      type: 'win',
      message: 'All players ran out of cards — Match Draw!',
      timestamp: ts,
    };
    return true;
  }
  return false;
}

function awardPile(
  room: RoomDocState,
  winner: FirestoreRoomPlayer,
  reason: string,
  ts: number,
  matchedBrand?: MatchboxBrandId,
  previousCardByName?: string,
): void {
  const wonCards = room.centerPile.map((c) => c.brand);
  const lootCount = wonCards.length;
  winner.deck.push(...wonCards);
  winner.cardCount = winner.deck.length;
  room.centerPile = [];
  room.matchWindowActive = false;
  room.matchBrand = null;
  room.lastEvent = {
    type: 'match',
    message: reason.slice(0, 200),
    winnerId: winner.id,
    winnerName: winner.name.slice(0, 40),
    actorId: winner.id,
    actorName: winner.name.slice(0, 40),
    ...(previousCardByName ? { previousCardByName: previousCardByName.slice(0, 40) } : {}),
    ...(matchedBrand ? { matchedBrand } : {}),
    lootedCount: lootCount,
    timestamp: ts,
  };
  const idx = room.playerIds.indexOf(winner.id);
  if (idx >= 0) {
    room.currentTurnIndex = idx;
  }
  checkVictory(room, ts);
}

interface PlayMutationResult {
  changed: boolean;
  error?: string;
  brand?: MatchboxBrandId;
  ts?: number;
  rotation?: number;
  offsetX?: number;
  offsetY?: number;
}

function applyPlayCardMutation(
  room: RoomDocState,
  uid: string,
  forced?: {
    brand: MatchboxBrandId;
    ts: number;
    rotation: number;
    offsetX: number;
    offsetY: number;
  },
): PlayMutationResult {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || room.deciderState) {
    return { changed: false };
  }

  const turnUid = room.playerIds[room.currentTurnIndex];
  if (turnUid !== uid) return { changed: false };
  const actor = room.players[uid];
  if (!actor || actor.deck.length === 0) return { changed: false };

  const ts = forced ? forced.ts : nextMonotonicTimestamp(room.lastEvent?.timestamp);
  const popped = actor.deck.shift()!;
  const brand = forced ? forced.brand : popped;
  if (forced && popped !== forced.brand) {
    return { changed: false };
  }
  actor.cardCount = actor.deck.length;

  const rotation = 0;
  const offsetX = 0;
  const offsetY = 0;

  const prevTop =
    room.centerPile.length > 0 ? room.centerPile[room.centerPile.length - 1] : null;
  const entry: PlayedCardEntry = {
    uid: `${ts}_${uid.slice(0, 5)}`,
    brand,
    playedById: actor.id,
    playedByName: actor.name,
    rotation,
    offsetX,
    offsetY,
  };
  if (room.centerPile.length >= 400) {
    room.centerPile.shift();
  }
  room.centerPile.push(entry);

  const isMatch = prevTop !== null && prevTop.brand === brand;
  const brandName = BRAND_MAP[brand].name;

  if (isMatch) {
    const prevOwnerName = prevTop.playedByName.slice(0, 40);
    const looted = room.centerPile.length;
    awardPile(
      room,
      actor,
      `MATCH! ${actor.name} matched ${prevOwnerName}'s ${brandName} and swept ${looted} cards!`,
      ts,
      brand,
      prevOwnerName,
    );
  } else {
    room.lastEvent = {
      type: 'play',
      message: `${actor.name} played ${brandName}`.slice(0, 200),
      actorId: actor.id,
      actorName: actor.name.slice(0, 40),
      timestamp: ts,
    };
    if (!checkVictory(room, ts)) {
      advanceTurn(room);
    }
  }

  return { changed: true, brand, ts, rotation, offsetX, offsetY };
}

function applyMixupDeckMutation(room: RoomDocState, uid: string): { changed: boolean } {
  if (
    (room.status !== 'playing' && room.status !== 'finished') ||
    room.ruleMode !== 'classic' ||
    room.deciderState
  ) {
    return { changed: false };
  }
  const seat = room.players[uid];
  if (!seat || seat.deck.length <= 1) return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  seat.deck = shuffleArray(seat.deck);
  seat.cardCount = seat.deck.length;
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: seat.name.slice(0, 40),
    message: `${seat.name} mixed up their ${seat.deck.length} cards.`.slice(0, 200),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderThappaMutation(
  room: RoomDocState,
  uid: string,
): { changed: boolean; error?: string } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || room.deciderState) {
    return { changed: false };
  }
  const activeSeats = room.playerIds
    .map((id) => room.players[id])
    .filter((s): s is FirestoreRoomPlayer => Boolean(s) && s.deck.length > 0);
  if (activeSeats.length !== 1 || activeSeats[0].id !== uid || room.centerPile.length < 1) {
    return { changed: false };
  }

  const holder = activeSeats[0];
  let chooserId: string | null = null;
  for (let i = room.centerPile.length - 1; i >= 0; i--) {
    const pid = room.centerPile[i].playedById;
    if (pid !== holder.id && room.players[pid]) {
      chooserId = pid;
      break;
    }
  }
  if (!chooserId) {
    chooserId = room.playerIds.find((id) => id !== holder.id) || null;
  }
  if (!chooserId || !room.players[chooserId]) {
    return { changed: false };
  }
  const chooser = room.players[chooserId];
  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);

  const stack: DeciderCard[] = room.centerPile.map((c, idx) => ({
    uid: (c.uid || `dc_${ts}_${idx}`).slice(0, 64),
    brand: c.brand,
    isTarget: false,
  }));

  if (stack.length === 1 && holder.deck.length > 0) {
    const extraBrand = holder.deck.shift()!;
    holder.cardCount = holder.deck.length;
    stack.push({
      uid: `dc_${ts}_extra`,
      brand: extraBrand,
      isTarget: false,
    });
  }
  if (stack.length < 2) {
    return { changed: false };
  }

  room.centerPile = [];
  room.matchWindowActive = false;
  room.matchBrand = null;
  room.deciderState = {
    phase: 'choose_card',
    holderId: holder.id,
    holderName: holder.name.slice(0, 40),
    chooserId: chooser.id,
    chooserName: chooser.name.slice(0, 40),
    stack,
    targetUid: null,
    targetBrand: null,
    hasDuplicateBrand: false,
    starterSide: null,
    winnerId: null,
    winnerName: null,
  };
  room.lastEvent = {
    type: 'info',
    actorId: holder.id,
    actorName: holder.name.slice(0, 40),
    message: `THAPPA! ${holder.name} claimed ${stack.length} cards — ${chooser.name} picks 1 card for Tera-Mera!`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderPickMutation(
  room: RoomDocState,
  uid: string,
  targetUid: string,
): { changed: boolean; error?: string } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'choose_card' || ds.chooserId !== uid) return { changed: false };

  const picked = ds.stack.find((c) => c.uid === targetUid);
  if (!picked) return { changed: false, error: 'Card not found in stack.' };

  const sameBrandCount = ds.stack.filter((c) => c.brand === picked.brand).length;
  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);

  ds.stack = ds.stack.map((c) => ({ ...c, isTarget: c.uid === targetUid }));
  ds.targetUid = picked.uid;
  ds.targetBrand = picked.brand;
  ds.hasDuplicateBrand = sameBrandCount > 1;
  ds.phase = 'arrange';

  const brandName = BRAND_MAP[picked.brand]?.name || picked.brand;
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: ds.chooserName.slice(0, 40),
    message: `${ds.chooserName} chose ${brandName}${sameBrandCount > 1 ? ' (marked ★)' : ''}. ${ds.holderName} hides it now!`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderShuffleMutation(room: RoomDocState, uid: string): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'arrange' || ds.holderId !== uid) return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  ds.stack = shuffleArray(ds.stack);
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: ds.holderName.slice(0, 40),
    message: `${ds.holderName} shuffled the Tera-Mera stack.`.slice(0, 200),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderMoveMutation(
  room: RoomDocState,
  uid: string,
  insertIndex: number,
): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'arrange' || ds.holderId !== uid || !ds.targetUid) return { changed: false };

  const curIdx = ds.stack.findIndex((c) => c.uid === ds.targetUid || c.isTarget);
  if (curIdx < 0) return { changed: false };
  const clamped = Math.max(0, Math.min(ds.stack.length - 1, Math.floor(insertIndex)));
  if (curIdx === clamped) return { changed: false };

  const nextStack = [...ds.stack];
  const [moved] = nextStack.splice(curIdx, 1);
  nextStack.splice(clamped, 0, moved);
  ds.stack = nextStack;

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: ds.holderName.slice(0, 40),
    message: `${ds.holderName} adjusted hidden card position.`.slice(0, 200),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderConfirmHideMutation(room: RoomDocState, uid: string): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'arrange' || ds.holderId !== uid || !ds.targetUid) return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  ds.phase = 'choose_starter';
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: ds.holderName.slice(0, 40),
    message: `Card hidden! ${ds.chooserName}, choose Tera or Mera side to start dealing!`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderChooseStarterMutation(
  room: RoomDocState,
  uid: string,
  starterSide: 'chooser' | 'holder',
): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'choose_starter' || ds.chooserId !== uid) return { changed: false };

  const targetIdx = ds.stack.findIndex((c) => c.uid === ds.targetUid || c.isTarget);
  if (targetIdx < 0) return { changed: false };

  const winningSide: 'chooser' | 'holder' =
    targetIdx % 2 === 0 ? starterSide : starterSide === 'chooser' ? 'holder' : 'chooser';
  const winnerId = winningSide === 'holder' ? ds.holderId : ds.chooserId;
  const winnerName = winningSide === 'holder' ? ds.holderName : ds.chooserName;
  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);

  ds.starterSide = starterSide;
  ds.winnerId = winnerId;
  ds.winnerName = winnerName.slice(0, 40);
  ds.phase = 'dealing';
  room.lastEvent = {
    type: 'info',
    actorId: uid,
    actorName: ds.chooserName.slice(0, 40),
    message: `${ds.chooserName} picked ${starterSide === 'chooser' ? `${ds.chooserName} (Mera)` : `${ds.holderName} (Tera)`} first — Dealing Tera-Mera!`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyDeciderResolveMutation(room: RoomDocState): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'classic' || !room.deciderState) {
    return { changed: false };
  }
  const ds = room.deciderState;
  if (ds.phase !== 'dealing' || !ds.starterSide) return { changed: false };

  const targetIdx = ds.stack.findIndex((c) => c.uid === ds.targetUid || c.isTarget);
  if (targetIdx < 0) return { changed: false };

  const winningSide: 'chooser' | 'holder' =
    targetIdx % 2 === 0 ? ds.starterSide : ds.starterSide === 'chooser' ? 'holder' : 'chooser';
  const winUid = winningSide === 'holder' ? ds.holderId : ds.chooserId;
  const winnerSeat = room.players[winUid];
  if (!winnerSeat) return { changed: false };

  const lootCount = ds.stack.length;
  winnerSeat.deck.push(...ds.stack.map((c) => c.brand));
  winnerSeat.cardCount = winnerSeat.deck.length;

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  const aliveSeats = room.playerIds
    .map((id) => room.players[id])
    .filter((s): s is FirestoreRoomPlayer => Boolean(s) && s.deck.length > 0);

  if (aliveSeats.length <= 1 && room.playerIds.length >= 2) {
    const champ = aliveSeats[0] || winnerSeat;
    ds.phase = 'resolved';
    ds.winnerId = champ.id;
    ds.winnerName = champ.name.slice(0, 40);

    room.status = 'finished';
    room.winnerId = champ.id;
    room.winnerName = champ.name.slice(0, 40);
    room.lastEvent = {
      type: 'win',
      winnerId: champ.id,
      winnerName: champ.name.slice(0, 40),
      actorId: winnerSeat.id,
      actorName: winnerSeat.name.slice(0, 40),
      ...(ds.targetBrand ? { matchedBrand: ds.targetBrand } : {}),
      lootedCount: lootCount,
      message: `Tera-Mera Decider! ${champ.name} won the match with ${champ.deck.length} cards!`.slice(
        0,
        200,
      ),
      timestamp: ts,
    };
  } else {
    const winIdx = room.playerIds.indexOf(winnerSeat.id);
    if (winIdx >= 0) {
      room.currentTurnIndex = winIdx;
    }
    room.deciderState = null;
    room.lastEvent = {
      type: 'match',
      winnerId: winnerSeat.id,
      winnerName: winnerSeat.name.slice(0, 40),
      actorId: winnerSeat.id,
      actorName: winnerSeat.name.slice(0, 40),
      ...(ds.targetBrand ? { matchedBrand: ds.targetBrand } : {}),
      lootedCount: lootCount,
      message: `Tera-Mera! ${winnerSeat.name} won ${lootCount} cards — match continues!`.slice(
        0,
        200,
      ),
      timestamp: ts,
    };
  }
  return { changed: true };
}

function applyMemoryHideMutation(room: RoomDocState, _uid: string): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'memory' || !room.memoryState) {
    return { changed: false };
  }
  const ms = room.memoryState;
  if (ms.phase !== 'reveal') return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  ms.phase = 'ask';
  ms.selectedCardIdx = null;
  ms.guessedBrand = null;
  ms.lastWasCorrect = null;
  ms.board = ms.board.map((c) => ({ ...c, faceUp: false }));
  room.currentTurnIndex = ms.askerIndex;

  const asker = room.players[room.playerIds[ms.askerIndex]];
  const guesser = room.players[room.playerIds[ms.guesserIndex]];
  room.lastEvent = {
    type: 'info',
    message: `Cards flipped! ${asker?.name || 'Asker'} taps a card to test ${guesser?.name || 'Opponent'}.`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyMemoryAskMutation(
  room: RoomDocState,
  uid: string,
  cardIdx: number,
): { changed: boolean; error?: string } {
  if (room.status !== 'playing' || room.ruleMode !== 'memory' || !room.memoryState) {
    return { changed: false };
  }
  const ms = room.memoryState;
  if (ms.phase !== 'ask') return { changed: false };
  const askerUid = room.playerIds[ms.askerIndex];
  if (askerUid !== uid) return { changed: false };
  const card = ms.board[cardIdx];
  if (!card || card.claimedById !== null) {
    return { changed: false, error: 'Pick an unclaimed face-down card.' };
  }

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  ms.selectedCardIdx = cardIdx;
  ms.guessedBrand = null;
  ms.lastWasCorrect = null;
  ms.phase = 'guess';
  room.currentTurnIndex = ms.guesserIndex;

  const asker = room.players[askerUid];
  const guesser = room.players[room.playerIds[ms.guesserIndex]];
  room.lastEvent = {
    type: 'play',
    actorId: uid,
    actorName: (asker?.name || 'Player').slice(0, 40),
    message: `${asker?.name || 'Asker'} pointed at Card #${cardIdx + 1}: "${guesser?.name || 'Opponent'}, ye kaunsa card hai?"`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

function applyMemoryGuessMutation(
  room: RoomDocState,
  uid: string,
  guessedBrand: MatchboxBrandId,
): { changed: boolean; error?: string } {
  if (room.status !== 'playing' || room.ruleMode !== 'memory' || !room.memoryState) {
    return { changed: false };
  }
  const ms = room.memoryState;
  if (ms.phase !== 'guess' || ms.selectedCardIdx === null) return { changed: false };
  const guesserUid = room.playerIds[ms.guesserIndex];
  if (guesserUid !== uid) return { changed: false };

  const card = ms.board[ms.selectedCardIdx];
  if (!card || card.claimedById !== null) return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  const askerUid = room.playerIds[ms.askerIndex];
  const asker = room.players[askerUid];
  const guesser = room.players[guesserUid];
  const wasCorrect = card.brand === guessedBrand;
  const roundWinnerId = wasCorrect ? guesserUid : askerUid;
  const roundWinner = room.players[roundWinnerId];
  if (!roundWinner) return { changed: false };

  card.faceUp = true;
  card.claimedById = roundWinnerId;
  roundWinner.deck.push(card.brand);
  roundWinner.cardCount = roundWinner.deck.length;
  ms.scores = {
    ...ms.scores,
    [roundWinnerId]: (ms.scores[roundWinnerId] || 0) + 1,
  };
  ms.guessedBrand = guessedBrand;
  ms.lastWasCorrect = wasCorrect;
  ms.lastWinnerId = roundWinnerId;
  ms.lastWinnerName = roundWinner.name.slice(0, 40);

  const actualName = BRAND_MAP[card.brand].name;
  const guessName = BRAND_MAP[guessedBrand].name;
  const remaining = ms.board.filter((c) => c.claimedById === null).length;

  if (remaining === 0) {
    ms.phase = 'result';
    let bestScore = -1;
    let leaders: string[] = [];
    for (const pid of room.playerIds) {
      const sc = ms.scores[pid] || 0;
      if (sc > bestScore) {
        bestScore = sc;
        leaders = [pid];
      } else if (sc === bestScore) {
        leaders.push(pid);
      }
    }

    room.status = 'finished';
    if (leaders.length === 1) {
      const champ = room.players[leaders[0]];
      room.winnerId = champ.id;
      room.winnerName = champ.name.slice(0, 40);
      room.lastEvent = {
        type: 'win',
        winnerId: champ.id,
        winnerName: champ.name.slice(0, 40),
        actorId: roundWinnerId,
        actorName: roundWinner.name.slice(0, 40),
        matchedBrand: card.brand,
        lootedCount: bestScore,
        message: `${champ.name} won Memory Guess (${bestScore}/${ms.board.length} cards)!`.slice(
          0,
          200,
        ),
        timestamp: ts,
      };
    } else {
      room.winnerId = null;
      room.winnerName = 'Draw';
      room.lastEvent = {
        type: 'win',
        actorId: roundWinnerId,
        actorName: roundWinner.name.slice(0, 40),
        matchedBrand: card.brand,
        lootedCount: bestScore,
        message: `Memory Guess Draw! ${bestScore} cards each.`.slice(0, 200),
        timestamp: ts,
      };
    }
  } else {
    ms.phase = 'result';
    room.lastEvent = {
      type: 'match',
      actorId: roundWinnerId,
      actorName: roundWinner.name.slice(0, 40),
      winnerId: roundWinnerId,
      winnerName: roundWinner.name.slice(0, 40),
      matchedBrand: card.brand,
      lootedCount: 1,
      message: wasCorrect
        ? `SAHI JAWAB! ${guesser?.name || 'Opponent'} guessed ${actualName} & won it!`
        : `GALAT! Guessed ${guessName}, real card was ${actualName} -> Goes to ${asker?.name || 'Asker'}!`.slice(
            0,
            200,
          ),
      timestamp: ts,
    };
  }

  return { changed: true };
}

function applyMemoryNextTurnMutation(room: RoomDocState): { changed: boolean } {
  if (room.status !== 'playing' || room.ruleMode !== 'memory' || !room.memoryState) {
    return { changed: false };
  }
  const ms = room.memoryState;
  if (ms.phase !== 'result') return { changed: false };

  const remaining = ms.board.filter((c) => c.claimedById === null).length;
  if (remaining === 0) return { changed: false };

  const ts = nextMonotonicTimestamp(room.lastEvent?.timestamp);
  const totalSeats = room.playerIds.length;
  const nextAskerIdx = ms.guesserIndex % totalSeats;
  const nextGuesserIdx = (nextAskerIdx + 1) % totalSeats;

  ms.phase = 'ask';
  ms.askerIndex = nextAskerIdx;
  ms.guesserIndex = nextGuesserIdx;
  ms.selectedCardIdx = null;
  ms.guessedBrand = null;
  ms.lastWasCorrect = null;
  room.currentTurnIndex = nextAskerIdx;

  const nextAsker = room.players[room.playerIds[nextAskerIdx]];
  const nextGuesser = room.players[room.playerIds[nextGuesserIdx]];
  room.lastEvent = {
    type: 'info',
    message: `Turn swap! ${nextAsker?.name || 'Next'} asks ${nextGuesser?.name || 'Opponent'} now.`.slice(
      0,
      200,
    ),
    timestamp: ts,
  };
  return { changed: true };
}

async function writePlayingStateUpdate(room: RoomDocState): Promise<void> {
  const roomRef = doc(db, 'rooms', room.code);
  await updateDoc(roomRef, {
    status: room.status,
    players: room.players,
    currentTurnIndex: room.currentTurnIndex,
    centerPile: room.centerPile,
    matchWindowActive: room.matchWindowActive,
    matchBrand: room.matchBrand,
    memoryState: room.memoryState,
    deciderState: room.deciderState,
    lastEvent: room.lastEvent,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    updatedAt: serverTimestamp(),
  });
}

function scheduleHostCheckpoint(ctrl: ActiveRoomController, immediate: boolean): void {
  if (!ctrl.latestDoc) return;
  if (ctrl.checkpointTimer !== null) {
    window.clearTimeout(ctrl.checkpointTimer);
    ctrl.checkpointTimer = null;
  }

  const flush = () => {
    ctrl.checkpointTimer = null;
    if (!ctrl.latestDoc) return;
    const ts = ctrl.latestDoc.lastEvent?.timestamp || 0;
    if (ts <= ctrl.lastCheckpointedTs) return;
    ctrl.lastCheckpointedTs = ts;
    const snapshotToWrite = cloneRoomDoc(ctrl.latestDoc);
    void writePlayingStateUpdate(snapshotToWrite).catch(() => undefined);
  };

  if (immediate || !ctrl.p2p.hasAllGuestsConnected(ctrl.latestDoc.playerIds)) {
    flush();
  } else {
    ctrl.checkpointTimer = window.setTimeout(flush, 2500);
  }
}

function publishHostDeltaPlay(
  ctrl: ActiveRoomController,
  nextDoc: FirestoreRoomDoc,
  actorUid: string,
  res: PlayMutationResult,
): void {
  ctrl.latestDoc = nextDoc;
  ctrl.latestEventTs = Math.max(ctrl.latestEventTs, nextDoc.lastEvent?.timestamp || 0);
  ctrl.p2pSeq += 1;

  ctrl.emit(toPublicState(nextDoc, ctrl.myUid));

  const packet: PlayDeltaPacket = {
    type: 'dp',
    s: ctrl.p2pSeq,
    u: actorUid,
    b: res.brand!,
    ts: res.ts!,
    r: res.rotation!,
    x: res.offsetX!,
    y: res.offsetY!,
  };
  ctrl.p2p.broadcastDelta(packet);

  const critical =
    nextDoc.status === 'finished' ||
    nextDoc.lastEvent?.type === 'match' ||
    Boolean(nextDoc.deciderState);
  scheduleHostCheckpoint(ctrl, critical);
}

function publishHostFullState(ctrl: ActiveRoomController, nextDoc: FirestoreRoomDoc): void {
  ctrl.latestDoc = nextDoc;
  ctrl.latestEventTs = Math.max(ctrl.latestEventTs, nextDoc.lastEvent?.timestamp || 0);
  ctrl.p2pSeq += 1;
  ctrl.emit(toPublicState(nextDoc, ctrl.myUid));
  ctrl.p2p.broadcastState(ctrl.p2pSeq, toWireDoc(nextDoc));
  const critical =
    nextDoc.status === 'finished' ||
    nextDoc.memoryState?.phase === 'ask' ||
    nextDoc.memoryState?.phase === 'result' ||
    Boolean(nextDoc.deciderState);
  scheduleHostCheckpoint(ctrl, critical);
}

export async function createOnlineRoom(params: {
  uid: string;
  playerName: string;
  inventory: CardInventory;
  ruleMode: RuleMode;
  cardsPerPlayer?: number;
}): Promise<string> {
  const deck = inventoryToShuffledDeck(normalizeInventory(params.inventory));
  if (deck.length < 1) {
    throw new Error('Your deck is empty. Search the 3D Village to collect cards first.');
  }

  const stakeCount = Math.max(5, Math.min(30, Math.floor(params.cardsPerPlayer ?? 15)));

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = makeRandomCode();
    const roomRef = doc(db, 'rooms', code);

    const created = await runTransaction(db, async (tx) => {
      const existing = await tx.get(roomRef);
      if (existing.exists()) return false;

      const cleanName = sanitizeDisplayName(params.playerName);
      const seat: FirestoreRoomPlayer = {
        id: params.uid,
        name: cleanName,
        uid: params.uid,
        cardCount: deck.length,
        connected: true,
        seatIndex: 0,
        deck,
      };

      tx.set(roomRef, {
        code,
        hostId: params.uid,
        status: 'lobby',
        ruleMode: params.ruleMode === 'memory' ? 'memory' : 'classic',
        cardsPerPlayer: stakeCount,
        playerIds: [params.uid],
        players: {
          [params.uid]: seat,
        },
        currentTurnIndex: 0,
        centerPile: [],
        matchWindowActive: false,
        matchBrand: null,
        memoryState: null,
        deciderState: null,
        lastEvent: {
          type: 'info',
          message: `Room ${code} created. Share the code with friends.`,
          timestamp: Date.now(),
        },
        winnerId: null,
        winnerName: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return true;
    });

    if (created) return code;
  }

  throw new Error('Could not generate a unique room code. Please try again.');
}

export async function joinOnlineRoom(params: {
  code: string;
  uid: string;
  playerName: string;
  inventory: CardInventory;
}): Promise<string> {
  const code = params.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  if (code.length < 4) {
    throw new Error('Enter a valid 6-character room code.');
  }

  const roomRef = doc(db, 'rooms', code);
  const deck = inventoryToShuffledDeck(normalizeInventory(params.inventory));
  const cleanName = sanitizeDisplayName(params.playerName);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) {
      throw new Error(`Room "${code}" not found. Check the code and try again.`);
    }
    const room = snap.data() as FirestoreRoomDoc;

    if (room.playerIds.includes(params.uid)) {
      const existingSeat = room.players[params.uid];
      if (existingSeat) {
        existingSeat.connected = true;
        existingSeat.name = cleanName;
      }
      if (room.status === 'lobby') {
        tx.update(roomRef, {
          players: room.players,
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    if (room.status !== 'lobby') {
      throw new Error('This match has already started.');
    }
    if (room.playerIds.length >= 4) {
      throw new Error('Room is full (maximum 4 players).');
    }
    if (deck.length < 1) {
      throw new Error('Your deck is empty. Search the 3D Village to collect cards first.');
    }

    const nextPlayerIds = [...room.playerIds, params.uid];
    const nextPlayers = {
      ...room.players,
      [params.uid]: {
        id: params.uid,
        name: cleanName,
        uid: params.uid,
        cardCount: deck.length,
        connected: true,
        seatIndex: nextPlayerIds.length - 1,
        deck,
      },
    };

    tx.update(roomRef, {
      playerIds: nextPlayerIds,
      players: nextPlayers,
      lastEvent: {
        type: 'info',
        message: `${cleanName} joined the table.`.slice(0, 200),
        timestamp: nextMonotonicTimestamp(room.lastEvent?.timestamp),
      },
      updatedAt: serverTimestamp(),
    });
  });

  return code;
}

export function subscribeOnlineRoom(
  code: string,
  myUid: string,
  onData: (result: RoomSnapshotResult | null) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const prevCtrl = activeControllers.get(code);
  if (prevCtrl) {
    if (prevCtrl.checkpointTimer !== null) {
      window.clearTimeout(prevCtrl.checkpointTimer);
    }
    prevCtrl.p2p.dispose();
    activeControllers.delete(code);
  }

  let ctrl!: ActiveRoomController;

  const p2p = new RoomP2PSession(code, myUid, {
    onStateFromHost: (seq, remoteDoc) => {
      const incomingTs = remoteDoc.lastEvent?.timestamp || 0;
      if (
        ctrl.latestDoc &&
        ctrl.latestDoc.status === remoteDoc.status &&
        incomingTs < ctrl.latestEventTs
      ) {
        return;
      }
      ctrl.latestDoc = cloneRoomDoc(remoteDoc);
      ctrl.latestEventTs = Math.max(ctrl.latestEventTs, incomingTs);
      ctrl.p2pSeq = seq;
      ctrl.hasP2PBaseline = true;
      ctrl.emit(toPublicState(ctrl.latestDoc, myUid));
    },
    onPlayDeltaFromHost: (delta) => {
      if (!ctrl.latestDoc || !ctrl.hasP2PBaseline || delta.s !== ctrl.p2pSeq + 1) {
        if (delta.s > ctrl.p2pSeq) {
          ctrl.p2p.requestResync(ctrl.p2pSeq);
        }
        return;
      }
      const working = cloneRoomDoc(ctrl.latestDoc);
      const res = applyPlayCardMutation(working, delta.u, {
        brand: delta.b,
        ts: delta.ts,
        rotation: delta.r,
        offsetX: delta.x,
        offsetY: delta.y,
      });
      if (!res.changed) {
        ctrl.p2p.requestResync(ctrl.p2pSeq);
        return;
      }
      ctrl.latestDoc = working;
      ctrl.latestEventTs = Math.max(ctrl.latestEventTs, delta.ts);
      ctrl.p2pSeq = delta.s;
      ctrl.emit(toPublicState(working, myUid));
    },
    onResyncRequestedByGuest: (guestUid) => {
      if (!ctrl.latestDoc || ctrl.latestDoc.hostId !== myUid) return;
      ctrl.p2p.broadcastState(ctrl.p2pSeq, toWireDoc(ctrl.latestDoc), guestUid);
    },
    onActionFromGuest: (fromUid, action, _reqId, payload) => {
      if (!ctrl.latestDoc || ctrl.latestDoc.hostId !== myUid) return;
      const working = cloneRoomDoc(ctrl.latestDoc);
      if (action === 'play_card') {
        const res = applyPlayCardMutation(working, fromUid);
        if (!res.changed) return;
        publishHostDeltaPlay(ctrl, working, fromUid, res);
      } else if (action === 'mixup_deck') {
        const res = applyMixupDeckMutation(working, fromUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_thappa') {
        const res = applyDeciderThappaMutation(working, fromUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_pick' && payload?.targetUid) {
        const res = applyDeciderPickMutation(working, fromUid, payload.targetUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_shuffle') {
        const res = applyDeciderShuffleMutation(working, fromUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_move' && typeof payload?.insertIndex === 'number') {
        const res = applyDeciderMoveMutation(working, fromUid, payload.insertIndex);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_confirm_hide') {
        const res = applyDeciderConfirmHideMutation(working, fromUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_choose_starter' && payload?.starterSide) {
        const res = applyDeciderChooseStarterMutation(working, fromUid, payload.starterSide);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'decider_resolve') {
        const res = applyDeciderResolveMutation(working);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'memory_hide') {
        const res = applyMemoryHideMutation(working, fromUid);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'memory_ask' && typeof payload?.cardIdx === 'number') {
        const res = applyMemoryAskMutation(working, fromUid, payload.cardIdx);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'memory_guess' && payload?.brand) {
        const res = applyMemoryGuessMutation(working, fromUid, payload.brand);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      } else if (action === 'memory_next') {
        const res = applyMemoryNextTurnMutation(working);
        if (!res.changed) return;
        publishHostFullState(ctrl, working);
      }
    },
    onChannelStateChange: () => {
      if (ctrl.latestDoc && ctrl.latestDoc.hostId === myUid && ctrl.p2p.getConnectedGuestCount() > 0) {
        ctrl.p2p.broadcastState(ctrl.p2pSeq, toWireDoc(ctrl.latestDoc));
      }
    },
  });

  ctrl = {
    code,
    myUid,
    p2p,
    latestDoc: null,
    latestEventTs: 0,
    p2pSeq: 0,
    hasP2PBaseline: false,
    checkpointTimer: null,
    lastCheckpointedTs: 0,
    emit: onData,
  };
  activeControllers.set(code, ctrl);

  const roomRef = doc(db, 'rooms', code);
  const unsubFirestore = onSnapshot(
    roomRef,
    (snap) => {
      if (!snap.exists()) {
        ctrl.latestDoc = null;
        onData(null);
        return;
      }
      const data = snap.data() as FirestoreRoomDoc;
      if (!data.playerIds.includes(myUid)) {
        ctrl.latestDoc = null;
        onData(null);
        return;
      }

      ctrl.p2p.syncPeers(data.hostId, data.playerIds);

      const incomingTs = data.lastEvent?.timestamp || 0;
      if (
        ctrl.latestDoc &&
        ctrl.latestDoc.status === 'playing' &&
        data.status === 'playing' &&
        incomingTs < ctrl.latestEventTs
      ) {
        return;
      }
      if (
        ctrl.latestDoc &&
        ctrl.latestDoc.status === 'finished' &&
        data.status === 'playing' &&
        incomingTs <= ctrl.latestEventTs
      ) {
        return;
      }

      ctrl.latestDoc = cloneRoomDoc(data);
      ctrl.latestEventTs = Math.max(ctrl.latestEventTs, incomingTs);
      ctrl.lastCheckpointedTs = Math.max(ctrl.lastCheckpointedTs, incomingTs);
      onData(toPublicState(ctrl.latestDoc, myUid));
    },
    (err) => {
      onError(err);
    },
  );

  return () => {
    unsubFirestore();
    if (ctrl.checkpointTimer !== null) {
      window.clearTimeout(ctrl.checkpointTimer);
      ctrl.checkpointTimer = null;
    }
    ctrl.p2p.dispose();
    if (activeControllers.get(code) === ctrl) {
      activeControllers.delete(code);
    }
  };
}

export async function leaveOnlineRoom(code: string, uid: string): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (!room.playerIds.includes(uid)) return;

    if (room.status === 'lobby') {
      const nextPlayerIds = room.playerIds.filter((id) => id !== uid);
      if (nextPlayerIds.length === 0) {
        if (room.hostId === uid) {
          tx.delete(roomRef);
        }
        return;
      }

      const actorName = room.players[uid]?.name || 'Player';
      const nextPlayers: Record<string, FirestoreRoomPlayer> = {};
      nextPlayerIds.forEach((id, idx) => {
        const seat = room.players[id];
        if (seat) {
          nextPlayers[id] = { ...seat, seatIndex: idx };
        }
      });

      const nextHostId = room.hostId === uid ? nextPlayerIds[0] : room.hostId;
      tx.update(roomRef, {
        hostId: nextHostId,
        playerIds: nextPlayerIds,
        players: nextPlayers,
        lastEvent: {
          type: 'info',
          message: `${actorName} left the table.`.slice(0, 200),
          timestamp: nextMonotonicTimestamp(room.lastEvent?.timestamp),
        },
        updatedAt: serverTimestamp(),
      });
    }
  });
}

export async function setOnlineRuleMode(
  code: string,
  uid: string,
  ruleMode: RuleMode,
  cardsPerPlayer?: number,
): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (room.hostId !== uid || room.status !== 'lobby') return;
    const nextStake =
      cardsPerPlayer !== undefined
        ? Math.max(5, Math.min(30, Math.floor(cardsPerPlayer)))
        : room.cardsPerPlayer || 15;
    tx.update(roomRef, {
      ruleMode: ruleMode === 'memory' ? 'memory' : 'classic',
      cardsPerPlayer: nextStake,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function setOnlineCardsPerPlayer(
  code: string,
  uid: string,
  cardsPerPlayer: number,
): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  const clamped = Math.max(5, Math.min(30, Math.floor(cardsPerPlayer)));
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (room.hostId !== uid || room.status !== 'lobby') return;
    tx.update(roomRef, {
      cardsPerPlayer: clamped,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function syncOnlineInventory(
  code: string,
  uid: string,
  inventory: CardInventory,
): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  const deck = inventoryToShuffledDeck(normalizeInventory(inventory));
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (room.status !== 'lobby') return;
    const seat = room.players[uid];
    if (!seat) return;
    if (seat.deck.length === deck.length) return;
    const nextPlayers = {
      ...room.players,
      [uid]: {
        ...seat,
        deck,
        cardCount: deck.length,
      },
    };
    tx.update(roomRef, {
      players: nextPlayers,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function updateOnlineLobbyName(
  code: string,
  uid: string,
  playerName: string,
): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  const cleanName = sanitizeDisplayName(playerName);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (room.status !== 'lobby') return;
    const seat = room.players[uid];
    if (!seat || seat.name === cleanName) return;
    const nextPlayers = {
      ...room.players,
      [uid]: {
        ...seat,
        name: cleanName,
      },
    };
    tx.update(roomRef, {
      players: nextPlayers,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function startOnlineMatch(code: string, uid: string): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  const ctrl = activeControllers.get(code);

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('Room not found.');
    const room = snap.data() as FirestoreRoomDoc;
    if (room.hostId !== uid) throw new Error('Only the host can start the match.');
    if (room.status !== 'lobby' && room.status !== 'finished') return;

    const ready = room.playerIds.filter((id) => (room.players[id]?.deck.length || 0) > 0);
    if (ready.length < 2) {
      throw new Error('At least 2 players with cards are required.');
    }

    const nextPlayers: Record<string, FirestoreRoomPlayer> = {};
    for (const id of room.playerIds) {
      const seat = room.players[id];
      if (seat) {
        const shuffled = shuffleArray(seat.deck);
        nextPlayers[id] = {
          ...seat,
          deck: shuffled,
          cardCount: shuffled.length,
        };
      }
    }

    const ts = nextMonotonicTimestamp(
      Math.max(room.lastEvent?.timestamp || 0, ctrl?.latestEventTs || 0),
    );

    let nextMemoryState: MemoryGameState | null = null;
    let firstIdx = Math.max(
      0,
      room.playerIds.findIndex((id) => (nextPlayers[id]?.deck.length || 0) > 0),
    );
    let bannerMsg = `Match started! ${nextPlayers[room.playerIds[firstIdx]]?.name || 'Player'} plays first.`;
    const roomStake = Math.max(5, Math.min(30, room.cardsPerPlayer || 15));

    if (room.ruleMode === 'memory') {
      const minDeck = Math.min(
        ...room.playerIds.map((id) => nextPlayers[id]?.deck.length || 0),
      );
      if (minDeck < 5) {
        throw new Error(
          'Each player needs at least 5 cards for Memory Guess. Search the 3D Village to collect more cards.',
        );
      }
      const effectiveStake = Math.max(5, Math.min(roomStake, minDeck, 30));
      const pool: MatchboxBrandId[] = [];
      const scores: Record<string, number> = {};

      for (const pid of room.playerIds) {
        const seat = nextPlayers[pid];
        if (!seat) continue;
        const drawn = seat.deck.splice(0, effectiveStake);
        seat.cardCount = seat.deck.length;
        pool.push(...drawn);
        scores[pid] = 0;
      }

      const shuffledPool = shuffleArray(pool);
      const board: MemoryBoardCard[] = shuffledPool.map((brand, idx) => ({
        idx,
        brand,
        faceUp: true,
        claimedById: null,
      }));
      const revealMs = Math.min(18000, Math.max(7000, board.length * 350));

      firstIdx = 0;
      nextMemoryState = {
        phase: 'reveal',
        cardsPerPlayer: effectiveStake,
        revealEndsAt: ts + revealMs,
        board,
        askerIndex: 0,
        guesserIndex: room.playerIds.length > 1 ? 1 : 0,
        selectedCardIdx: null,
        guessedBrand: null,
        lastWasCorrect: null,
        lastWinnerId: null,
        lastWinnerName: null,
        scores,
      };
      bannerMsg = `Memory Guess! Study all ${board.length} cards (${effectiveStake} each) before they flip.`;
    }

    const nextDoc: FirestoreRoomDoc = {
      ...room,
      status: 'playing',
      cardsPerPlayer: roomStake,
      players: nextPlayers,
      centerPile: [],
      matchWindowActive: false,
      matchBrand: null,
      memoryState: nextMemoryState,
      deciderState: null,
      winnerId: null,
      winnerName: null,
      currentTurnIndex: firstIdx,
      lastEvent: {
        type: 'info',
        message: bannerMsg.slice(0, 200),
        timestamp: ts,
      },
    };

    tx.update(roomRef, {
      status: nextDoc.status,
      cardsPerPlayer: nextDoc.cardsPerPlayer,
      players: nextDoc.players,
      centerPile: nextDoc.centerPile,
      matchWindowActive: nextDoc.matchWindowActive,
      matchBrand: nextDoc.matchBrand,
      memoryState: nextDoc.memoryState,
      deciderState: nextDoc.deciderState,
      winnerId: nextDoc.winnerId,
      winnerName: nextDoc.winnerName,
      currentTurnIndex: nextDoc.currentTurnIndex,
      lastEvent: nextDoc.lastEvent,
      updatedAt: serverTimestamp(),
    });

    if (ctrl && ctrl.myUid === uid) {
      ctrl.latestDoc = cloneRoomDoc(nextDoc);
      ctrl.latestEventTs = ts;
      ctrl.lastCheckpointedTs = ts;
      ctrl.p2pSeq += 1;
      ctrl.hasP2PBaseline = true;
      ctrl.p2p.broadcastState(ctrl.p2pSeq, toWireDoc(nextDoc));
    }
  });
}

export async function playOnlineCard(code: string, uid: string): Promise<void> {
  const ctrl = activeControllers.get(code);

  if (ctrl && ctrl.latestDoc && ctrl.latestDoc.hostId === uid) {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = applyPlayCardMutation(working, uid);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;
    publishHostDeltaPlay(ctrl, working, uid, res);
    return;
  }

  if (ctrl && ctrl.p2p.isHostChannelOpen()) {
    const sent = ctrl.p2p.sendActionToHost(
      'play_card',
      `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    );
    if (sent) return;
  }

  if (ctrl && ctrl.latestDoc && ctrl.latestDoc.status === 'playing') {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = applyPlayCardMutation(working, uid);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;
    ctrl.latestDoc = working;
    ctrl.latestEventTs = Math.max(ctrl.latestEventTs, working.lastEvent?.timestamp || 0);
    ctrl.emit(toPublicState(working, uid));
    try {
      await writePlayingStateUpdate(working);
      return;
    } catch {
      // Fall through to transaction
    }
  }

  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    const res = applyPlayCardMutation(room, uid);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;

    tx.update(roomRef, {
      status: room.status,
      players: room.players,
      currentTurnIndex: room.currentTurnIndex,
      centerPile: room.centerPile,
      matchWindowActive: room.matchWindowActive,
      matchBrand: room.matchBrand,
      memoryState: room.memoryState ?? null,
      deciderState: room.deciderState ?? null,
      lastEvent: room.lastEvent,
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      updatedAt: serverTimestamp(),
    });
  });
}

async function runRoomAction(
  code: string,
  uid: string,
  p2pAction: Exclude<GuestActionType, 'play_card'>,
  mutator: (room: RoomDocState) => { changed: boolean; error?: string },
  payload?: GuestActionPayload,
): Promise<void> {
  const ctrl = activeControllers.get(code);

  if (ctrl && ctrl.latestDoc && ctrl.latestDoc.hostId === uid) {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = mutator(working);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;
    publishHostFullState(ctrl, working);
    return;
  }

  if (ctrl && ctrl.p2p.isHostChannelOpen()) {
    const sent = ctrl.p2p.sendActionToHost(
      p2pAction,
      `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      payload,
    );
    if (sent) return;
  }

  if (
    ctrl &&
    ctrl.latestDoc &&
    (ctrl.latestDoc.status === 'playing' ||
      (ctrl.latestDoc.status === 'finished' && p2pAction === 'mixup_deck'))
  ) {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = mutator(working);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;
    ctrl.latestDoc = working;
    ctrl.latestEventTs = Math.max(ctrl.latestEventTs, working.lastEvent?.timestamp || 0);
    ctrl.emit(toPublicState(working, uid));
    try {
      await writePlayingStateUpdate(working);
      return;
    } catch {
      // Fall through to transaction
    }
  }

  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    const res = mutator(room);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;

    tx.update(roomRef, {
      status: room.status,
      players: room.players,
      currentTurnIndex: room.currentTurnIndex,
      centerPile: room.centerPile,
      matchWindowActive: room.matchWindowActive,
      matchBrand: room.matchBrand,
      memoryState: room.memoryState ?? null,
      deciderState: room.deciderState ?? null,
      lastEvent: room.lastEvent,
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      updatedAt: serverTimestamp(),
    });
  });
}

export function mixupOnlineDeck(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'mixup_deck', (room) =>
    applyMixupDeckMutation(room, uid),
  );
}

export function triggerOnlineThappa(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'decider_thappa', (room) =>
    applyDeciderThappaMutation(room, uid),
  );
}

export function pickOnlineDeciderCard(
  code: string,
  uid: string,
  targetUid: string,
): Promise<void> {
  return runRoomAction(
    code,
    uid,
    'decider_pick',
    (room) => applyDeciderPickMutation(room, uid, targetUid),
    { targetUid },
  );
}

export function shuffleOnlineDeciderStack(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'decider_shuffle', (room) =>
    applyDeciderShuffleMutation(room, uid),
  );
}

export function moveOnlineDeciderTarget(
  code: string,
  uid: string,
  insertIndex: number,
): Promise<void> {
  return runRoomAction(
    code,
    uid,
    'decider_move',
    (room) => applyDeciderMoveMutation(room, uid, insertIndex),
    { insertIndex },
  );
}

export function confirmOnlineDeciderHide(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'decider_confirm_hide', (room) =>
    applyDeciderConfirmHideMutation(room, uid),
  );
}

export function chooseOnlineDeciderStarter(
  code: string,
  uid: string,
  starterSide: 'chooser' | 'holder',
): Promise<void> {
  return runRoomAction(
    code,
    uid,
    'decider_choose_starter',
    (room) => applyDeciderChooseStarterMutation(room, uid, starterSide),
    { starterSide },
  );
}

export function resolveOnlineDecider(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'decider_resolve', (room) =>
    applyDeciderResolveMutation(room),
  );
}

export function hideOnlineMemoryCards(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'memory_hide', (room) =>
    applyMemoryHideMutation(room, uid),
  );
}

export function askOnlineMemoryCard(
  code: string,
  uid: string,
  cardIdx: number,
): Promise<void> {
  return runRoomAction(
    code,
    uid,
    'memory_ask',
    (room) => applyMemoryAskMutation(room, uid, cardIdx),
    { cardIdx },
  );
}

export function guessOnlineMemoryCard(
  code: string,
  uid: string,
  brand: MatchboxBrandId,
): Promise<void> {
  return runRoomAction(
    code,
    uid,
    'memory_guess',
    (room) => applyMemoryGuessMutation(room, uid, brand),
    { brand },
  );
}

export function advanceOnlineMemoryTurn(code: string, uid: string): Promise<void> {
  return runRoomAction(code, uid, 'memory_next', (room) =>
    applyMemoryNextTurnMutation(room),
  );
}
