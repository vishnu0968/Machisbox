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
  BRAND_MAP,
  type CardInventory,
  deckToInventory,
  inventoryToShuffledDeck,
  type MatchboxBrandId,
  normalizeInventory,
  type PlayedCardEntry,
  type PublicRoomState,
  type RoomEventBanner,
  type RoomPlayer,
  type RuleMode,
  shuffleArray,
} from '../shared/matchbox';
import {
  type PlayDeltaPacket,
  type RoomDocState,
  type RoomPlayerRecord,
  RoomP2PSession,
  type SlapDeltaPacket,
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
    ruleMode: docData.ruleMode,
    playerIds: [...docData.playerIds],
    players: playersCopy,
    currentTurnIndex: docData.currentTurnIndex,
    centerPile: docData.centerPile.map((c) => ({ ...c })),
    matchWindowActive: docData.matchWindowActive,
    matchBrand: docData.matchBrand,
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
      ruleMode: data.ruleMode,
      players: orderedPlayers,
      currentTurnIndex: data.currentTurnIndex,
      centerPile: data.centerPile.slice(-18),
      matchWindowActive: data.matchWindowActive,
      matchBrand: data.matchBrand,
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

  if (activeSeats.length === 1 && room.playerIds.length >= 2) {
    const champ = activeSeats[0];
    if (room.centerPile.length > 0) {
      champ.deck.push(...room.centerPile.map((c) => c.brand));
      champ.cardCount = champ.deck.length;
      room.centerPile = [];
    }
    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.winnerId = champ.id;
    room.winnerName = champ.name.slice(0, 40);
    room.lastEvent = {
      type: 'win',
      message: `${champ.name} won the match with ${champ.deck.length} cards!`.slice(0, 200),
      winnerId: champ.id,
      winnerName: champ.name.slice(0, 40),
      timestamp: ts,
    };
    return true;
  }

  if (activeSeats.length === 0 && room.playerIds.length > 0) {
    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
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
  if (room.status !== 'playing') return { changed: false };
  if (room.matchWindowActive && room.ruleMode === 'jhapat') {
    return { changed: false, error: 'Card matched! Hit SNAP first!' };
  }

  const turnUid = room.playerIds[room.currentTurnIndex];
  if (turnUid !== uid) return { changed: false };
  const actor = room.players[uid];
  if (!actor || actor.deck.length === 0) return { changed: false };

  const ts = forced ? forced.ts : nextMonotonicTimestamp(room.lastEvent?.timestamp);
  const popped = actor.deck.shift()!;
  const brand = forced ? forced.brand : popped;
  if (forced && popped !== forced.brand) {
    // Re-align if local deck drifted
    return { changed: false };
  }
  actor.cardCount = actor.deck.length;

  const rotation = forced ? forced.rotation : Math.round((Math.random() - 0.5) * 26);
  const offsetX = forced ? forced.offsetX : Math.round((Math.random() - 0.5) * 14);
  const offsetY = forced ? forced.offsetY : Math.round((Math.random() - 0.5) * 12);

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
    if (room.ruleMode === 'classic') {
      const looted = room.centerPile.length;
      awardPile(
        room,
        actor,
        `MATCH! ${actor.name} paired ${brandName} and swept ${looted} cards!`,
        ts,
      );
    } else {
      room.matchWindowActive = true;
      room.matchBrand = brand;
      room.lastEvent = {
        type: 'match',
        message: `MATCHED ${brandName}! Tap SNAP now!`.slice(0, 200),
        timestamp: ts,
      };
    }
  } else {
    room.lastEvent = {
      type: 'play',
      message: `${actor.name} played ${brandName}`.slice(0, 200),
      timestamp: ts,
    };
    if (!checkVictory(room, ts)) {
      advanceTurn(room);
    }
  }

  return { changed: true, brand, ts, rotation, offsetX, offsetY };
}

function applySlapMutation(
  room: RoomDocState,
  uid: string,
  forcedTs?: number,
): { changed: boolean; ts?: number } {
  if (room.status !== 'playing' || room.ruleMode !== 'jhapat') return { changed: false };
  const actor = room.players[uid];
  if (!actor) return { changed: false };

  const ts = forcedTs ?? nextMonotonicTimestamp(room.lastEvent?.timestamp);

  if (room.matchWindowActive) {
    const looted = room.centerPile.length;
    const matchedName = room.matchBrand ? BRAND_MAP[room.matchBrand].name : 'CARD';
    awardPile(
      room,
      actor,
      `SNAP! ${actor.name} reacted fastest and won ${looted} ${matchedName} cards!`,
      ts,
    );
  } else {
    const penaltyCount = Math.min(2, actor.deck.length);
    for (let i = 0; i < penaltyCount; i++) {
      const penaltyCard = actor.deck.shift()!;
      if (room.centerPile.length >= 400) {
        room.centerPile.pop();
      }
      room.centerPile.unshift({
        uid: `pen_${ts}_${i}`,
        brand: penaltyCard,
        playedById: actor.id,
        playedByName: actor.name,
        rotation: Math.round((Math.random() - 0.5) * 20),
        offsetX: Math.round((Math.random() - 0.5) * 10),
        offsetY: Math.round((Math.random() - 0.5) * 10),
      });
    }
    actor.cardCount = actor.deck.length;
    room.lastEvent = {
      type: 'penalty',
      message: `False snap! ${actor.name} lost ${penaltyCount} penalty cards to the pile.`.slice(
        0,
        200,
      ),
      timestamp: ts,
    };
    checkVictory(room, ts);
  }

  return { changed: true, ts };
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

  const critical = nextDoc.status === 'finished' || nextDoc.lastEvent?.type === 'match';
  scheduleHostCheckpoint(ctrl, critical);
}

function publishHostDeltaSlap(
  ctrl: ActiveRoomController,
  nextDoc: FirestoreRoomDoc,
  actorUid: string,
  ts: number,
): void {
  ctrl.latestDoc = nextDoc;
  ctrl.latestEventTs = Math.max(ctrl.latestEventTs, nextDoc.lastEvent?.timestamp || 0);
  ctrl.p2pSeq += 1;

  ctrl.emit(toPublicState(nextDoc, ctrl.myUid));

  const packet: SlapDeltaPacket = {
    type: 'ds',
    s: ctrl.p2pSeq,
    u: actorUid,
    ts,
  };
  ctrl.p2p.broadcastDelta(packet);
  scheduleHostCheckpoint(ctrl, true);
}

export async function createOnlineRoom(params: {
  uid: string;
  playerName: string;
  inventory: CardInventory;
  ruleMode: RuleMode;
}): Promise<string> {
  const deck = inventoryToShuffledDeck(normalizeInventory(params.inventory));
  if (deck.length < 1) {
    throw new Error('Your deck is empty. Search the 3D Village to collect cards first.');
  }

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
        ruleMode: params.ruleMode === 'jhapat' ? 'jhapat' : 'classic',
        playerIds: [params.uid],
        players: {
          [params.uid]: seat,
        },
        currentTurnIndex: 0,
        centerPile: [],
        matchWindowActive: false,
        matchBrand: null,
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
    onSlapDeltaFromHost: (delta) => {
      if (!ctrl.latestDoc || !ctrl.hasP2PBaseline || delta.s !== ctrl.p2pSeq + 1) {
        if (delta.s > ctrl.p2pSeq) {
          ctrl.p2p.requestResync(ctrl.p2pSeq);
        }
        return;
      }
      const working = cloneRoomDoc(ctrl.latestDoc);
      const res = applySlapMutation(working, delta.u, delta.ts);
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
    onActionFromGuest: (fromUid, action) => {
      if (!ctrl.latestDoc || ctrl.latestDoc.hostId !== myUid) return;
      const working = cloneRoomDoc(ctrl.latestDoc);
      if (action === 'play_card') {
        const res = applyPlayCardMutation(working, fromUid);
        if (!res.changed) return;
        publishHostDeltaPlay(ctrl, working, fromUid, res);
      } else if (action === 'slap') {
        const res = applySlapMutation(working, fromUid);
        if (!res.changed || res.ts === undefined) return;
        publishHostDeltaSlap(ctrl, working, fromUid, res.ts);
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
): Promise<void> {
  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    if (room.hostId !== uid || room.status !== 'lobby') return;
    tx.update(roomRef, {
      ruleMode: ruleMode === 'jhapat' ? 'jhapat' : 'classic',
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

    const firstIdx = Math.max(
      0,
      room.playerIds.findIndex((id) => (nextPlayers[id]?.deck.length || 0) > 0),
    );
    const firstName = nextPlayers[room.playerIds[firstIdx]]?.name || 'Player';
    const ts = nextMonotonicTimestamp(
      Math.max(room.lastEvent?.timestamp || 0, ctrl?.latestEventTs || 0),
    );

    const nextDoc: FirestoreRoomDoc = {
      ...room,
      status: 'playing',
      players: nextPlayers,
      centerPile: [],
      matchWindowActive: false,
      matchBrand: null,
      winnerId: null,
      winnerName: null,
      currentTurnIndex: firstIdx,
      lastEvent: {
        type: 'info',
        message: `Match started! ${firstName} plays first.`.slice(0, 200),
        timestamp: ts,
      },
    };

    tx.update(roomRef, {
      status: nextDoc.status,
      players: nextDoc.players,
      centerPile: nextDoc.centerPile,
      matchWindowActive: nextDoc.matchWindowActive,
      matchBrand: nextDoc.matchBrand,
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

  // Fast Path 1: Host executes locally in <0.5ms and broadcasts ~70-byte delta over WebRTC
  if (ctrl && ctrl.latestDoc && ctrl.latestDoc.hostId === uid) {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = applyPlayCardMutation(working, uid);
    if (res.error) throw new Error(res.error);
    if (!res.changed) return;
    publishHostDeltaPlay(ctrl, working, uid, res);
    return;
  }

  // Fast Path 2: Guest sends tiny ~40-byte action over direct WebRTC DataChannel
  if (ctrl && ctrl.p2p.isHostChannelOpen()) {
    const sent = ctrl.p2p.sendActionToHost(
      'play_card',
      `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    );
    if (sent) return;
  }

  // Fast Path 3: Single-RTT Firestore updateDoc using cached doc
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
      // Fall through to authoritative transaction if single-RTT write rejected
    }
  }

  // Fallback Path 4: Full Firestore transaction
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
      lastEvent: room.lastEvent,
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      updatedAt: serverTimestamp(),
    });
  });
}

export async function slapOnlinePile(code: string, uid: string): Promise<void> {
  const ctrl = activeControllers.get(code);

  // Fast Path 1: Host executes SNAP in <0.5ms and broadcasts ~45-byte delta over WebRTC
  if (ctrl && ctrl.latestDoc && ctrl.latestDoc.hostId === uid) {
    const working = cloneRoomDoc(ctrl.latestDoc);
    const res = applySlapMutation(working, uid);
    if (!res.changed || res.ts === undefined) return;
    publishHostDeltaSlap(ctrl, working, uid, res.ts);
    return;
  }

  // Fast Path 2: Guest sends SNAP over direct WebRTC DataChannel
  if (ctrl && ctrl.p2p.isHostChannelOpen()) {
    const sent = ctrl.p2p.sendActionToHost(
      'slap',
      `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    );
    if (sent) return;
  }

  // Fallback Path 3: Authoritative Firestore transaction
  const roomRef = doc(db, 'rooms', code);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const room = snap.data() as FirestoreRoomDoc;
    const res = applySlapMutation(room, uid);
    if (!res.changed) return;

    tx.update(roomRef, {
      status: room.status,
      players: room.players,
      currentTurnIndex: room.currentTurnIndex,
      centerPile: room.centerPile,
      matchWindowActive: room.matchWindowActive,
      matchBrand: room.matchBrand,
      lastEvent: room.lastEvent,
      winnerId: room.winnerId,
      winnerName: room.winnerName,
      updatedAt: serverTimestamp(),
    });
  });
}
