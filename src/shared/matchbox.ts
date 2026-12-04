export type MatchboxBrandId =
  | 'nandi_red'
  | 'nandi_yellow'
  | 'ice_cream_blue'
  | 'ice_cream_orange'
  | 'patang_kite'
  | 'vijay_red'
  | 'vijay_white'
  | 'ginni_murga'
  | 'ginni_skier'
  | 'maa_safety'
  | 'cycle_green'
  | 'coolie_blue'
  | 'fortune_extra'
  | 'vijay_raj'
  | 'asvam_horses'
  | 'juice_berry'
  | 'coolie_yellow'
  | 'special_flame'
  | 'deep_diya'
  | 'bilal_kitchen'
  | 'mechanic_wrench';

export interface MatchboxBrand {
  id: MatchboxBrandId;
  name: string;
  label: string;
  tagline: string;
  image: string;
  primary: string;
  secondary: string;
  accent: string;
  rarity: 'Common' | 'Rare';
}

export const MATCHBOX_BRANDS: MatchboxBrand[] = [
  // 9 Common Cards (75% of starter deck & village spawns)
  {
    id: 'nandi_red',
    name: 'Nandi Red',
    label: 'Super Deluxe',
    tagline: 'ARCHANA MATCH',
    image: '/assets/cards/nandi_red.webp',
    primary: '#B91C1C',
    secondary: '#FDE047',
    accent: '#7F1D1D',
    rarity: 'Common',
  },
  {
    id: 'nandi_yellow',
    name: 'Nandi Gold',
    label: 'Nandi Heritage',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/nandi_yellow.webp',
    primary: '#CA8A04',
    secondary: '#DC2626',
    accent: '#FEF08A',
    rarity: 'Common',
  },
  {
    id: 'ice_cream_blue',
    name: 'Ice Cream Blue',
    label: 'Deluxe Matches',
    tagline: 'CLASSIC BLUE',
    image: '/assets/cards/ice_cream_blue.webp',
    primary: '#1E3A8A',
    secondary: '#F8FAFC',
    accent: '#D97706',
    rarity: 'Common',
  },
  {
    id: 'ice_cream_orange',
    name: 'Ice Cream Flame',
    label: 'Kalugumalai',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/ice_cream_orange.webp',
    primary: '#EA580C',
    secondary: '#1E1B4B',
    accent: '#FED7AA',
    rarity: 'Common',
  },
  {
    id: 'patang_kite',
    name: 'Patang',
    label: 'Kite Classic',
    tagline: 'HERITAGE PRINT',
    image: '/assets/cards/patang_kite.webp',
    primary: '#B45309',
    secondary: '#FEF08A',
    accent: '#DC2626',
    rarity: 'Common',
  },
  {
    id: 'vijay_red',
    name: 'Vijay Red',
    label: 'RCJ Duck',
    tagline: 'ARUN MATCH',
    image: '/assets/cards/vijay_red.webp',
    primary: '#DC2626',
    secondary: '#FEF08A',
    accent: '#0F766E',
    rarity: 'Common',
  },
  {
    id: 'vijay_white',
    name: 'Vijay Original',
    label: 'Original Duck',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/vijay_white.webp',
    primary: '#15803D',
    secondary: '#F8FAFC',
    accent: '#DC2626',
    rarity: 'Common',
  },
  {
    id: 'ginni_murga',
    name: 'Ginni Murga',
    label: 'Yellow Bird',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/ginni_murga.webp',
    primary: '#EAB308',
    secondary: '#DC2626',
    accent: '#1E293B',
    rarity: 'Common',
  },
  {
    id: 'ginni_skier',
    name: 'Ginni Skier',
    label: 'Snow Mountain',
    tagline: 'RAJANS MATCH',
    image: '/assets/cards/ginni_skier.webp',
    primary: '#0284C7',
    secondary: '#FDE047',
    accent: '#15803D',
    rarity: 'Common',
  },

  // 12 Rare Cards (25% of starter deck & village spawns)
  {
    id: 'maa_safety',
    name: 'Maa',
    label: 'Mother Heart',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/maa_safety.webp',
    primary: '#18181B',
    secondary: '#EC4899',
    accent: '#F4F4F5',
    rarity: 'Rare',
  },
  {
    id: 'cycle_green',
    name: 'Cycle',
    label: 'Karthik Classic',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/cycle_green.webp',
    primary: '#15803D',
    secondary: '#FACC15',
    accent: '#1E293B',
    rarity: 'Rare',
  },
  {
    id: 'coolie_blue',
    name: 'Coolie Blue',
    label: 'Bada Size',
    tagline: 'DELUXE MATCHES',
    image: '/assets/cards/coolie_blue.webp',
    primary: '#0284C7',
    secondary: '#FDE047',
    accent: '#DC2626',
    rarity: 'Rare',
  },
  {
    id: 'fortune_extra',
    name: 'Fortune',
    label: 'Extra Safe',
    tagline: 'KOVILPATTI',
    image: '/assets/cards/fortune_extra.webp',
    primary: '#DC2626',
    secondary: '#15803D',
    accent: '#FACC15',
    rarity: 'Rare',
  },
  {
    id: 'vijay_raj',
    name: 'Naya Vijay Raj',
    label: 'Royal Duck',
    tagline: 'KODUKOTA',
    image: '/assets/cards/vijay_raj.webp',
    primary: '#1D4ED8',
    secondary: '#EF4444',
    accent: '#FDE047',
    rarity: 'Rare',
  },
  {
    id: 'asvam_horses',
    name: 'Asvam Deluxe',
    label: 'Three Stallions',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/asvam_horses.webp',
    primary: '#0369A1',
    secondary: '#FACC15',
    accent: '#F8FAFC',
    rarity: 'Rare',
  },
  {
    id: 'juice_berry',
    name: 'Juice',
    label: 'Berry Sundae',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/juice_berry.webp',
    primary: '#2563EB',
    secondary: '#EF4444',
    accent: '#FACC15',
    rarity: 'Rare',
  },
  {
    id: 'coolie_yellow',
    name: 'Coolie Gold',
    label: 'Kalugumalai',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/coolie_yellow.webp',
    primary: '#CA8A04',
    secondary: '#1E3A8A',
    accent: '#F8FAFC',
    rarity: 'Rare',
  },
  {
    id: 'special_flame',
    name: 'Special Flame',
    label: '35 Sticks',
    tagline: 'DHANALAKSHMI',
    image: '/assets/cards/special_flame.webp',
    primary: '#EAB308',
    secondary: '#DC2626',
    accent: '#18181B',
    rarity: 'Rare',
  },
  {
    id: 'deep_diya',
    name: 'New Deep',
    label: 'Golden Diya',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/deep_diya.webp',
    primary: '#B91C1C',
    secondary: '#FDE047',
    accent: '#F8FAFC',
    rarity: 'Rare',
  },
  {
    id: 'bilal_kitchen',
    name: 'Kitchen Lites',
    label: 'Bilal Premium',
    tagline: 'ISO CERTIFIED',
    image: '/assets/cards/bilal_kitchen.webp',
    primary: '#CA8A04',
    secondary: '#DC2626',
    accent: '#18181B',
    rarity: 'Rare',
  },
  {
    id: 'mechanic_wrench',
    name: 'Mechanic',
    label: 'Rajans Steel',
    tagline: 'SAFETY MATCHES',
    image: '/assets/cards/mechanic_wrench.webp',
    primary: '#166534',
    secondary: '#FACC15',
    accent: '#DC2626',
    rarity: 'Rare',
  },
];

export const COMMON_BRANDS: MatchboxBrandId[] = MATCHBOX_BRANDS.filter(
  (b) => b.rarity === 'Common',
).map((b) => b.id);

export const RARE_BRANDS: MatchboxBrandId[] = MATCHBOX_BRANDS.filter(
  (b) => b.rarity === 'Rare',
).map((b) => b.id);

export const BRAND_MAP: Record<MatchboxBrandId, MatchboxBrand> = MATCHBOX_BRANDS.reduce(
  (acc, brand) => {
    acc[brand.id] = brand;
    return acc;
  },
  {} as Record<MatchboxBrandId, MatchboxBrand>,
);

export type CardInventory = Record<MatchboxBrandId, number>;

export const EMPTY_INVENTORY: CardInventory = {
  nandi_red: 0,
  nandi_yellow: 0,
  ice_cream_blue: 0,
  ice_cream_orange: 0,
  patang_kite: 0,
  vijay_red: 0,
  vijay_white: 0,
  ginni_murga: 0,
  ginni_skier: 0,
  maa_safety: 0,
  cycle_green: 0,
  coolie_blue: 0,
  fortune_extra: 0,
  vijay_raj: 0,
  asvam_horses: 0,
  juice_berry: 0,
  coolie_yellow: 0,
  special_flame: 0,
  deep_diya: 0,
  bilal_kitchen: 0,
  mechanic_wrench: 0,
};

// 100 starter cards: exact 75% (75 cards) from the 9 Common cards + 25% (25 cards) from the 12 Rare cards
export function createStarterInventory(): CardInventory {
  return {
    // Common (75 total)
    nandi_red: 9,
    nandi_yellow: 9,
    ice_cream_blue: 9,
    ice_cream_orange: 8,
    patang_kite: 8,
    vijay_red: 8,
    vijay_white: 8,
    ginni_murga: 8,
    ginni_skier: 8,
    // Rare (25 total)
    maa_safety: 3,
    cycle_green: 2,
    coolie_blue: 2,
    fortune_extra: 2,
    vijay_raj: 2,
    asvam_horses: 2,
    juice_berry: 2,
    coolie_yellow: 2,
    special_flame: 2,
    deep_diya: 2,
    bilal_kitchen: 2,
    mechanic_wrench: 2,
  };
}

export function createCustomCountInventory(targetTotal: number): CardInventory {
  const safe = Math.max(0, Math.floor(targetTotal));
  const inv: CardInventory = { ...EMPTY_INVENTORY };
  const commonTarget = Math.round(safe * 0.75);
  const rareTarget = safe - commonTarget;
  for (let i = 0; i < commonTarget; i++) {
    const brand = COMMON_BRANDS[i % COMMON_BRANDS.length];
    inv[brand] += 1;
  }
  for (let i = 0; i < rareTarget; i++) {
    const brand = RARE_BRANDS[i % RARE_BRANDS.length];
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
    const hasAll21Keys = MATCHBOX_BRANDS.every((b) => b.id in obj);
    if (!hasAll21Keys) {
      // Upgrade legacy 8-card / 9-card saves directly to the canonical 75/25 100-card starter split
      return createStarterInventory();
    }
    for (const brand of MATCHBOX_BRANDS) {
      const val = obj[brand.id];
      if (typeof val === 'number' && Number.isFinite(val)) {
        inv[brand.id] = Math.max(0, Math.min(100000, Math.floor(val)));
      }
    }
    return inv;
  }
  return createStarterInventory();
}

export type RuleMode = 'classic' | 'memory';

export type MemoryPhase = 'reveal' | 'ask' | 'guess' | 'result';

export interface MemoryBoardCard {
  idx: number;
  brand: MatchboxBrandId;
  faceUp: boolean;
  claimedById: string | null;
}

export interface MemoryGameState {
  phase: MemoryPhase;
  cardsPerPlayer: number;
  revealEndsAt: number;
  board: MemoryBoardCard[];
  askerIndex: number;
  guesserIndex: number;
  selectedCardIdx: number | null;
  guessedBrand: MatchboxBrandId | null;
  lastWasCorrect: boolean | null;
  lastWinnerId: string | null;
  lastWinnerName: string | null;
  scores: Record<string, number>;
}

export interface DeciderCard {
  uid: string;
  brand: MatchboxBrandId;
  isTarget: boolean;
}

export type DeciderPhase =
  | 'choose_card'
  | 'arrange'
  | 'choose_starter'
  | 'dealing'
  | 'resolved';

export interface DeciderGameState {
  phase: DeciderPhase;
  holderId: string;
  holderName: string;
  chooserId: string;
  chooserName: string;
  stack: DeciderCard[];
  targetUid: string | null;
  targetBrand: MatchboxBrandId | null;
  hasDuplicateBrand: boolean;
  starterSide: 'chooser' | 'holder' | null;
  winnerId: string | null;
  winnerName: string | null;
}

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
  actorId?: string;
  actorName?: string;
  previousCardByName?: string;
  matchedBrand?: MatchboxBrandId;
  lootedCount?: number;
  timestamp: number;
}

export interface PublicRoomState {
  code: string;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  ruleMode: RuleMode;
  cardsPerPlayer: number;
  players: RoomPlayer[];
  currentTurnIndex: number;
  centerPile: PlayedCardEntry[];
  matchWindowActive: boolean;
  matchBrand: MatchboxBrandId | null;
  memoryState: MemoryGameState | null;
  deciderState: DeciderGameState | null;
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
      cardsPerPlayer?: number;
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
      cardsPerPlayer?: number;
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
      type: 'memory_hide';
    }
  | {
      type: 'memory_ask';
      cardIdx: number;
    }
  | {
      type: 'memory_guess';
      brand: MatchboxBrandId;
    }
  | {
      type: 'memory_next';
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
