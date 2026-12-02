export type MatchboxBrandId =
  | 'soni'
  | 'chabi'
  | 'ship'
  | 'cycle'
  | 'sher'
  | 'rocket'
  | 'patang'
  | 'taj';

export interface MatchboxBrand {
  id: MatchboxBrandId;
  name: string;
  label: string;
  tagline: string;
  primary: string;
  secondary: string;
  accent: string;
  rarity: 'Classic' | 'Rare' | 'Royal';
}

export const MATCHBOX_BRANDS: MatchboxBrand[] = [
  {
    id: 'soni',
    name: 'SONI',
    label: 'Star Brand',
    tagline: 'DELUXE MATCHES',
    primary: '#0F4C81',
    secondary: '#F5C518',
    accent: '#D92B2B',
    rarity: 'Classic',
  },
  {
    id: 'chabi',
    name: 'GOLDEN KEY',
    label: 'Key Brand',
    tagline: 'SAFETY QUALITY',
    primary: '#B91C1C',
    secondary: '#FDE047',
    accent: '#1E293B',
    rarity: 'Classic',
  },
  {
    id: 'ship',
    name: 'SHIP',
    label: 'Anchor Line',
    tagline: 'DAMP PROOF',
    primary: '#1D4ED8',
    secondary: '#FFFBEB',
    accent: '#EA580C',
    rarity: 'Classic',
  },
  {
    id: 'cycle',
    name: 'CYCLE',
    label: 'Roadster',
    tagline: 'EXTRA LONG',
    primary: '#15803D',
    secondary: '#FEF08A',
    accent: '#DC2626',
    rarity: 'Classic',
  },
  {
    id: 'sher',
    name: 'TIGER',
    label: 'Roar Edition',
    tagline: 'SUPERIOR STRIKE',
    primary: '#EA580C',
    secondary: '#18181B',
    accent: '#FACC15',
    rarity: 'Rare',
  },
  {
    id: 'rocket',
    name: 'ROCKET',
    label: 'Sky Spark',
    tagline: 'FESTIVAL SPECIAL',
    primary: '#312E81',
    secondary: '#F59E0B',
    accent: '#EF4444',
    rarity: 'Rare',
  },
  {
    id: 'patang',
    name: 'KITE',
    label: 'Wind Rider',
    tagline: 'HERITAGE PRINT',
    primary: '#0F766E',
    secondary: '#FDE68A',
    accent: '#DB2777',
    rarity: 'Rare',
  },
  {
    id: 'taj',
    name: 'CROWN',
    label: 'Royal Seal',
    tagline: 'COLLECTOR ISSUE',
    primary: '#7F1D1D',
    secondary: '#FBBF24',
    accent: '#FFFBEB',
    rarity: 'Royal',
  },
];

export const BRAND_MAP: Record<MatchboxBrandId, MatchboxBrand> = MATCHBOX_BRANDS.reduce(
  (acc, brand) => {
    acc[brand.id] = brand;
    return acc;
  },
  {} as Record<MatchboxBrandId, MatchboxBrand>,
);

export type CardInventory = Record<MatchboxBrandId, number>;

export const EMPTY_INVENTORY: CardInventory = {
  soni: 0,
  chabi: 0,
  ship: 0,
  cycle: 0,
  sher: 0,
  rocket: 0,
  patang: 0,
  taj: 0,
};

export function createStarterInventory(): CardInventory {
  return {
    soni: 6,
    chabi: 6,
    ship: 6,
    cycle: 6,
    sher: 5,
    rocket: 4,
    patang: 4,
    taj: 3,
  };
}

export function createCustomCountInventory(targetTotal: number): CardInventory {
  const safe = Math.max(0, Math.floor(targetTotal));
  const inv: CardInventory = { ...EMPTY_INVENTORY };
  const order: MatchboxBrandId[] = [
    'soni',
    'chabi',
    'ship',
    'cycle',
    'sher',
    'rocket',
    'patang',
    'taj',
  ];
  for (let i = 0; i < safe; i++) {
    const brand = order[i % order.length];
    inv[brand] += 1;
  }
  return inv;
}

export function countInventory(inv: CardInventory): number {
  return MATCHBOX_BRANDS.reduce((sum, b) => sum + Math.max(0, inv[b.id] || 0), 0);
}

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function inventoryToShuffledDeck(inv: CardInventory): MatchboxBrandId[] {
  const deck: MatchboxBrandId[] = [];
  for (const brand of MATCHBOX_BRANDS) {
    const count = Math.max(0, Math.floor(inv[brand.id] || 0));
    for (let i = 0; i < count; i++) {
      deck.push(brand.id);
    }
  }
  return shuffleArray(deck);
}

export function deckToInventory(deck: MatchboxBrandId[]): CardInventory {
  const inv: CardInventory = { ...EMPTY_INVENTORY };
  for (const brand of deck) {
    if (brand in inv) {
      inv[brand] += 1;
    }
  }
  return inv;
}

export function normalizeInventory(raw: unknown): CardInventory {
  const inv: CardInventory = { ...EMPTY_INVENTORY };
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const brand of MATCHBOX_BRANDS) {
      const val = obj[brand.id];
      if (typeof val === 'number' && Number.isFinite(val)) {
        inv[brand.id] = Math.max(0, Math.min(100000, Math.floor(val)));
      }
    }
  }
  return inv;
}

export type RuleMode = 'classic' | 'jhapat';

export interface RoomPlayer {
  id: string;
  name: string;
  uid?: string | null;
  cardCount: number;
  connected: boolean;
  seatIndex: number;
}

export interface PlayedCardEntry {
  uid: string;
  brand: MatchboxBrandId;
  playedById: string;
  playedByName: string;
  rotation: number;
  offsetX: number;
  offsetY: number;
}

export interface RoomEventBanner {
  type: 'play' | 'match' | 'penalty' | 'win' | 'info';
  message: string;
  winnerId?: string;
  winnerName?: string;
  lootedCount?: number;
  timestamp: number;
}

export interface PublicRoomState {
  code: string;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  ruleMode: RuleMode;
  players: RoomPlayer[];
  currentTurnIndex: number;
  centerPile: PlayedCardEntry[];
  matchWindowActive: boolean;
  matchBrand: MatchboxBrandId | null;
  lastEvent: RoomEventBanner | null;
  winnerId: string | null;
  winnerName: string | null;
}

export type ClientWsMessage =
  | {
      type: 'create_room';
      playerId: string;
      playerName: string;
      uid?: string | null;
      inventory: CardInventory;
      ruleMode: RuleMode;
    }
  | {
      type: 'join_room';
      code: string;
      playerId: string;
      playerName: string;
      uid?: string | null;
      inventory: CardInventory;
    }
  | {
      type: 'rejoin_room';
      code: string;
      playerId: string;
    }
  | {
      type: 'set_rule_mode';
      ruleMode: RuleMode;
    }
  | {
      type: 'sync_inventory';
      inventory: CardInventory;
    }
  | {
      type: 'start_game';
    }
  | {
      type: 'play_card';
    }
  | {
      type: 'slap';
    }
  | {
      type: 'rematch';
    }
  | {
      type: 'leave_room';
    };

export type ServerWsMessage =
  | {
      type: 'room_state';
      room: PublicRoomState;
      myInventory: CardInventory;
      myDeckCount: number;
    }
  | {
      type: 'error';
      message: string;
    }
  | {
      type: 'left_room';
    };
