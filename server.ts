import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BRAND_MAP,
  type ClientWsMessage,
  deckToInventory,
  inventoryToShuffledDeck,
  type MatchboxBrandId,
  normalizeInventory,
  type PlayedCardEntry,
  type PublicRoomState,
  type RoomEventBanner,
  type RuleMode,
  type ServerWsMessage,
  shuffleArray,
} from './src/shared/matchbox.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ServerPlayer {
  id: string;
  name: string;
  uid: string | null;
  deck: MatchboxBrandId[];
  connected: boolean;
  seatIndex: number;
  ws: WebSocket | null;
}

interface ServerRoom {
  code: string;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  ruleMode: RuleMode;
  players: ServerPlayer[];
  currentTurnIndex: number;
  centerPile: PlayedCardEntry[];
  matchWindowActive: boolean;
  matchBrand: MatchboxBrandId | null;
  lastEvent: RoomEventBanner | null;
  winnerId: string | null;
  winnerName: string | null;
  updatedAt: number;
}

const rooms = new Map<string, ServerRoom>();
const socketMeta = new Map<WebSocket, { roomCode: string; playerId: string }>();

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `MB${Date.now().toString().slice(-4)}`;
}

function sanitizeName(name: unknown): string {
  if (typeof name !== 'string') return 'Player';
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 24);
  return trimmed.length > 0 ? trimmed : 'Player';
}

function sanitizeId(id: unknown): string {
  if (typeof id !== 'string') return '';
  return id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

function toPublicRoom(room: ServerRoom): PublicRoomState {
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    ruleMode: room.ruleMode,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      uid: p.uid,
      cardCount: p.deck.length,
      connected: p.connected,
      seatIndex: p.seatIndex,
    })),
    currentTurnIndex: room.currentTurnIndex,
    centerPile: room.centerPile.slice(-18),
    matchWindowActive: room.matchWindowActive,
    matchBrand: room.matchBrand,
    lastEvent: room.lastEvent,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
  };
}

function sendJson(ws: WebSocket | null, payload: ServerWsMessage): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // ignore closed socket error
  }
}

function broadcastRoom(room: ServerRoom): void {
  room.updatedAt = Date.now();
  const publicState = toPublicRoom(room);
  for (const player of room.players) {
    if (player.ws && player.connected) {
      sendJson(player.ws, {
        type: 'room_state',
        room: publicState,
        myInventory: deckToInventory(player.deck),
        myDeckCount: player.deck.length,
      });
    }
  }
}

function advanceTurnToNextWithCards(room: ServerRoom): void {
  if (room.players.length === 0) return;
  for (let offset = 1; offset <= room.players.length; offset++) {
    const idx = (room.currentTurnIndex + offset) % room.players.length;
    if (room.players[idx].deck.length > 0) {
      room.currentTurnIndex = idx;
      return;
    }
  }
}

function checkGameVictory(room: ServerRoom): boolean {
  const activePlayers = room.players.filter((p) => p.deck.length > 0);
  if (activePlayers.length === 1 && room.players.length >= 2) {
    const champ = activePlayers[0];
    if (room.centerPile.length > 0) {
      const leftover = room.centerPile.map((c) => c.brand);
      champ.deck.push(...leftover);
      room.centerPile = [];
    }
    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.winnerId = champ.id;
    room.winnerName = champ.name;
    room.lastEvent = {
      type: 'win',
      message: `${champ.name} won the match with ${champ.deck.length} cards!`,
      winnerId: champ.id,
      winnerName: champ.name,
      timestamp: Date.now(),
    };
    return true;
  }
  if (activePlayers.length === 0 && room.players.length > 0) {
    room.status = 'finished';
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.winnerId = null;
    room.winnerName = 'Draw';
    room.lastEvent = {
      type: 'win',
      message: 'All players ran out of cards — Match Draw!',
      timestamp: Date.now(),
    };
    return true;
  }
  return false;
}

function awardPileToPlayer(room: ServerRoom, winner: ServerPlayer, reason: string): void {
  const wonCards = room.centerPile.map((c) => c.brand);
  const lootCount = wonCards.length;
  winner.deck.push(...wonCards);
  room.centerPile = [];
  room.matchWindowActive = false;
  room.matchBrand = null;
  room.lastEvent = {
    type: 'match',
    message: reason,
    winnerId: winner.id,
    winnerName: winner.name,
    lootedCount: lootCount,
    timestamp: Date.now(),
  };

  const winnerIdx = room.players.findIndex((p) => p.id === winner.id);
  if (winnerIdx >= 0) {
    room.currentTurnIndex = winnerIdx;
  }
  checkGameVictory(room);
}

function handleMessage(ws: WebSocket, raw: string): void {
  let msg: ClientWsMessage;
  try {
    msg = JSON.parse(raw) as ClientWsMessage;
  } catch {
    sendJson(ws, { type: 'error', message: 'Invalid message payload.' });
    return;
  }

  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
    sendJson(ws, { type: 'error', message: 'Unknown action.' });
    return;
  }

  if (msg.type === 'create_room') {
    const playerId = sanitizeId(msg.playerId);
    if (!playerId) {
      sendJson(ws, { type: 'error', message: 'Invalid player ID.' });
      return;
    }
    const cleanInv = normalizeInventory(msg.inventory);
    const deck = inventoryToShuffledDeck(cleanInv);
    if (deck.length < 1) {
      sendJson(ws, {
        type: 'error',
        message: 'Your deck is empty! Search the 3D Village to collect cards first.',
      });
      return;
    }

    const code = generateRoomCode();
    const ruleMode: RuleMode = msg.ruleMode === 'jhapat' ? 'jhapat' : 'classic';
    const hostPlayer: ServerPlayer = {
      id: playerId,
      name: sanitizeName(msg.playerName),
      uid: typeof msg.uid === 'string' ? msg.uid.slice(0, 128) : null,
      deck,
      connected: true,
      seatIndex: 0,
      ws,
    };

    const room: ServerRoom = {
      code,
      hostId: playerId,
      status: 'lobby',
      ruleMode,
      players: [hostPlayer],
      currentTurnIndex: 0,
      centerPile: [],
      matchWindowActive: false,
      matchBrand: null,
      lastEvent: {
        type: 'info',
        message: `Room ${code} created. Share the code or invite link with friends.`,
        timestamp: Date.now(),
      },
      winnerId: null,
      winnerName: null,
      updatedAt: Date.now(),
    };

    rooms.set(code, room);
    socketMeta.set(ws, { roomCode: code, playerId });
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'join_room') {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase().slice(0, 10) : '';
    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, { type: 'error', message: `Room "${code}" not found. Check the code and try again.` });
      return;
    }
    const playerId = sanitizeId(msg.playerId);
    if (!playerId) {
      sendJson(ws, { type: 'error', message: 'Invalid player ID.' });
      return;
    }

    const existingPlayer = room.players.find((p) => p.id === playerId);
    if (existingPlayer) {
      existingPlayer.ws = ws;
      existingPlayer.connected = true;
      existingPlayer.name = sanitizeName(msg.playerName);
      socketMeta.set(ws, { roomCode: code, playerId });
      broadcastRoom(room);
      return;
    }

    if (room.status !== 'lobby') {
      sendJson(ws, { type: 'error', message: 'This match has already started.' });
      return;
    }
    if (room.players.length >= 4) {
      sendJson(ws, { type: 'error', message: 'Room is full (maximum 4 players).' });
      return;
    }

    const cleanInv = normalizeInventory(msg.inventory);
    const deck = inventoryToShuffledDeck(cleanInv);
    if (deck.length < 1) {
      sendJson(ws, {
        type: 'error',
        message: 'Your deck is empty! Search the 3D Village to collect cards first.',
      });
      return;
    }

    const newPlayer: ServerPlayer = {
      id: playerId,
      name: sanitizeName(msg.playerName),
      uid: typeof msg.uid === 'string' ? msg.uid.slice(0, 128) : null,
      deck,
      connected: true,
      seatIndex: room.players.length,
      ws,
    };

    room.players.push(newPlayer);
    room.lastEvent = {
      type: 'info',
      message: `${newPlayer.name} joined the table.`,
      timestamp: Date.now(),
    };
    socketMeta.set(ws, { roomCode: code, playerId });
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'rejoin_room') {
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase().slice(0, 10) : '';
    const room = rooms.get(code);
    const playerId = sanitizeId(msg.playerId);
    if (!room || !playerId) {
      sendJson(ws, { type: 'error', message: 'Room has expired.' });
      return;
    }
    const existingPlayer = room.players.find((p) => p.id === playerId);
    if (!existingPlayer) {
      sendJson(ws, { type: 'error', message: 'You are not part of this room.' });
      return;
    }
    existingPlayer.ws = ws;
    existingPlayer.connected = true;
    socketMeta.set(ws, { roomCode: code, playerId });
    broadcastRoom(room);
    return;
  }

  const meta = socketMeta.get(ws);
  if (!meta) {
    sendJson(ws, { type: 'error', message: 'Not connected to any room.' });
    return;
  }
  const room = rooms.get(meta.roomCode);
  if (!room) {
    sendJson(ws, { type: 'error', message: 'Room closed.' });
    return;
  }
  const actor = room.players.find((p) => p.id === meta.playerId);
  if (!actor) {
    sendJson(ws, { type: 'error', message: 'Player not found in room.' });
    return;
  }

  if (msg.type === 'leave_room') {
    socketMeta.delete(ws);
    if (room.status === 'lobby') {
      room.players = room.players.filter((p) => p.id !== actor.id);
      room.players.forEach((p, idx) => {
        p.seatIndex = idx;
      });
      if (room.hostId === actor.id && room.players.length > 0) {
        room.hostId = room.players[0].id;
      }
    } else {
      actor.connected = false;
      actor.ws = null;
    }
    sendJson(ws, { type: 'left_room' });
    if (room.players.length === 0 || room.players.every((p) => !p.connected)) {
      rooms.delete(room.code);
    } else {
      room.lastEvent = {
        type: 'info',
        message: `${actor.name} left the table.`,
        timestamp: Date.now(),
      };
      broadcastRoom(room);
    }
    return;
  }

  if (msg.type === 'set_rule_mode') {
    if (room.hostId !== actor.id || room.status !== 'lobby') return;
    room.ruleMode = msg.ruleMode === 'jhapat' ? 'jhapat' : 'classic';
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'sync_inventory') {
    if (room.status !== 'lobby' && room.status !== 'finished') return;
    const cleanInv = normalizeInventory(msg.inventory);
    actor.deck = inventoryToShuffledDeck(cleanInv);
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'start_game') {
    if (room.hostId !== actor.id) {
      sendJson(ws, { type: 'error', message: 'Only the host can start the match.' });
      return;
    }
    const readyPlayers = room.players.filter((p) => p.deck.length > 0);
    if (readyPlayers.length < 2) {
      sendJson(ws, { type: 'error', message: 'At least 2 players with cards are required.' });
      return;
    }
    room.players.forEach((p) => {
      p.deck = shuffleArray(p.deck);
    });
    room.status = 'playing';
    room.centerPile = [];
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.winnerId = null;
    room.winnerName = null;
    room.currentTurnIndex = Math.max(
      0,
      room.players.findIndex((p) => p.deck.length > 0),
    );
    room.lastEvent = {
      type: 'info',
      message: `Match started! ${room.players[room.currentTurnIndex].name} plays first.`,
      timestamp: Date.now(),
    };
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'rematch') {
    if (room.hostId !== actor.id) {
      sendJson(ws, { type: 'error', message: 'Only the host can start a rematch.' });
      return;
    }
    const withCards = room.players.filter((p) => p.deck.length > 0);
    if (withCards.length < 2) {
      sendJson(ws, {
        type: 'error',
        message: 'A player has 0 cards left — visit the 3D Village to collect more cards first.',
      });
      return;
    }
    room.players.forEach((p) => {
      p.deck = shuffleArray(p.deck);
    });
    room.status = 'playing';
    room.centerPile = [];
    room.matchWindowActive = false;
    room.matchBrand = null;
    room.winnerId = null;
    room.winnerName = null;
    room.currentTurnIndex = room.players.findIndex((p) => p.deck.length > 0);
    room.lastEvent = {
      type: 'info',
      message: `New round started! ${room.players[room.currentTurnIndex].name} plays first.`,
      timestamp: Date.now(),
    };
    broadcastRoom(room);
    return;
  }

  if (msg.type === 'play_card') {
    if (room.status !== 'playing') return;
    if (room.matchWindowActive && room.ruleMode === 'jhapat') {
      sendJson(ws, { type: 'error', message: 'Card matched! Hit SNAP first!' });
      return;
    }
    const turnPlayer = room.players[room.currentTurnIndex];
    if (!turnPlayer || turnPlayer.id !== actor.id) return;
    if (actor.deck.length === 0) return;

    const brand = actor.deck.shift()!;
    const prevTop =
      room.centerPile.length > 0 ? room.centerPile[room.centerPile.length - 1] : null;

    const entry: PlayedCardEntry = {
      uid: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      brand,
      playedById: actor.id,
      playedByName: actor.name,
      rotation: Math.round((Math.random() - 0.5) * 26),
      offsetX: Math.round((Math.random() - 0.5) * 14),
      offsetY: Math.round((Math.random() - 0.5) * 12),
    };
    room.centerPile.push(entry);

    const isMatch = prevTop !== null && prevTop.brand === brand;
    const brandName = BRAND_MAP[brand].name;

    if (isMatch) {
      if (room.ruleMode === 'classic') {
        const looted = room.centerPile.length;
        awardPileToPlayer(
          room,
          actor,
          `MATCH! ${actor.name} paired ${brandName} and swept ${looted} cards!`,
        );
      } else {
        room.matchWindowActive = true;
        room.matchBrand = brand;
        room.lastEvent = {
          type: 'match',
          message: `MATCHED ${brandName}! Tap SNAP now!`,
          timestamp: Date.now(),
        };
      }
    } else {
      room.lastEvent = {
        type: 'play',
        message: `${actor.name} played ${brandName}`,
        timestamp: Date.now(),
      };
      if (!checkGameVictory(room)) {
        advanceTurnToNextWithCards(room);
      }
    }

    broadcastRoom(room);
    return;
  }

  if (msg.type === 'slap') {
    if (room.status !== 'playing' || room.ruleMode !== 'jhapat') return;

    if (room.matchWindowActive) {
      const looted = room.centerPile.length;
      const matchedName = room.matchBrand ? BRAND_MAP[room.matchBrand].name : 'CARD';
      awardPileToPlayer(
        room,
        actor,
        `SNAP! ${actor.name} reacted fastest and won ${looted} ${matchedName} cards!`,
      );
      broadcastRoom(room);
    } else {
      const penaltyCount = Math.min(2, actor.deck.length);
      for (let i = 0; i < penaltyCount; i++) {
        const penaltyCard = actor.deck.shift()!;
        room.centerPile.unshift({
          uid: `pen_${Date.now()}_${i}`,
          brand: penaltyCard,
          playedById: actor.id,
          playedByName: actor.name,
          rotation: Math.round((Math.random() - 0.5) * 20),
          offsetX: Math.round((Math.random() - 0.5) * 10),
          offsetY: Math.round((Math.random() - 0.5) * 10),
        });
      }
      room.lastEvent = {
        type: 'penalty',
        message: `False snap! ${actor.name} lost ${penaltyCount} penalty cards to the pile.`,
        timestamp: Date.now(),
      };
      checkGameVictory(room);
      broadcastRoom(room);
    }
  }
}

setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const [code, room] of rooms.entries()) {
    if (room.updatedAt < cutoff && room.players.every((p) => !p.connected)) {
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000);

async function startServer(): Promise<void> {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', 'http://localhost');
      if (url.pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      handleMessage(ws, data.toString());
    });

    ws.on('close', () => {
      const meta = socketMeta.get(ws);
      if (!meta) return;
      socketMeta.delete(ws);
      const room = rooms.get(meta.roomCode);
      if (!room) return;
      const player = room.players.find((p) => p.id === meta.playerId);
      if (player) {
        player.connected = false;
        player.ws = null;
        broadcastRoom(room);
      }
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Matchbox Deck server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
