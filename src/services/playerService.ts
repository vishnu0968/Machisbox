import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  CardInventory,
  countInventory,
  createStarterInventory,
  normalizeInventory,
} from '../shared/matchbox';

export interface PlayerProfile {
  uid: string;
  displayName: string;
  totalCards: number;
  inventory: CardInventory;
  wins: number;
  matchesPlayed: number;
  biggestLoot: number;
  villageCollected: number;
  winStreak: number;
}

const LOCAL_STORAGE_KEY = 'matchbox_deck_local_profile_v2';
const PLAYER_ID_KEY = 'matchbox_deck_client_player_id';

export function getOrCreateClientPlayerId(): string {
  try {
    const existing = localStorage.getItem(PLAYER_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,64}$/.test(existing)) {
      return existing;
    }
    const fresh = `p_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(PLAYER_ID_KEY, fresh);
    return fresh;
  } catch {
    return `p_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function loadLocalProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
      const inv = normalizeInventory(parsed.inventory);
      return {
        uid: typeof parsed.uid === 'string' ? parsed.uid : getOrCreateClientPlayerId(),
        displayName:
          typeof parsed.displayName === 'string' && parsed.displayName.trim().length > 0
            ? parsed.displayName.trim().slice(0, 40)
            : 'Player One',
        totalCards: countInventory(inv),
        inventory: inv,
        wins: Math.max(0, Math.floor(Number(parsed.wins) || 0)),
        matchesPlayed: Math.max(0, Math.floor(Number(parsed.matchesPlayed) || 0)),
        biggestLoot: Math.max(0, Math.floor(Number(parsed.biggestLoot) || 0)),
        villageCollected: Math.max(0, Math.floor(Number(parsed.villageCollected) || 0)),
        winStreak: Math.max(0, Math.floor(Number(parsed.winStreak) || 0)),
      };
    }
  } catch {
    // ignore storage errors
  }
  const starter = createStarterInventory();
  const fresh: PlayerProfile = {
    uid: getOrCreateClientPlayerId(),
    displayName: 'Player One',
    totalCards: countInventory(starter),
    inventory: starter,
    wins: 0,
    matchesPlayed: 0,
    biggestLoot: 0,
    villageCollected: 0,
    winStreak: 0,
  };
  saveLocalProfile(fresh);
  return fresh;
}

export function saveLocalProfile(profile: PlayerProfile): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

function sanitizeDisplayName(name: string | null | undefined): string {
  const cleaned = (name || 'Player One').trim().replace(/\s+/g, ' ').slice(0, 40);
  return cleaned.length > 0 ? cleaned : 'Player One';
}

const inFlightProfileSync = new Map<string, Promise<PlayerProfile>>();

export async function ensureCloudPlayerProfile(
  user: User,
  localFallback?: PlayerProfile,
): Promise<PlayerProfile> {
  const existingPromise = inFlightProfileSync.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const path = `players/${user.uid}`;
    const docRef = doc(db, 'players', user.uid);
    let snap;
    try {
      snap = await getDoc(docRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (snap.exists()) {
      const data = snap.data();
      const inv = normalizeInventory(data.inventory);
      return {
        uid: user.uid,
        displayName: sanitizeDisplayName(
          typeof data.displayName === 'string' ? data.displayName : user.displayName,
        ),
        totalCards: Math.min(800000, countInventory(inv)),
        inventory: inv,
        wins: Math.max(0, Math.min(1000000, Math.floor(Number(data.wins) || 0))),
        matchesPlayed: Math.max(0, Math.min(1000000, Math.floor(Number(data.matchesPlayed) || 0))),
        biggestLoot: Math.max(0, Math.min(100000, Math.floor(Number(data.biggestLoot) || 0))),
        villageCollected: Math.max(
          0,
          Math.min(1000000, Math.floor(Number(data.villageCollected) || 0)),
        ),
        winStreak: Math.max(0, Math.min(100000, Math.floor(Number(data.winStreak) || 0))),
      };
    }

    const baseInv = localFallback
      ? normalizeInventory(localFallback.inventory)
      : createStarterInventory();
    const initialProfile: PlayerProfile = {
      uid: user.uid,
      displayName: sanitizeDisplayName(user.displayName || localFallback?.displayName),
      totalCards: Math.min(800000, countInventory(baseInv)),
      inventory: baseInv,
      wins: Math.max(0, Math.min(1000000, Math.floor(localFallback?.wins ?? 0))),
      matchesPlayed: Math.max(0, Math.min(1000000, Math.floor(localFallback?.matchesPlayed ?? 0))),
      biggestLoot: Math.max(0, Math.min(100000, Math.floor(localFallback?.biggestLoot ?? 0))),
      villageCollected: Math.max(
        0,
        Math.min(1000000, Math.floor(localFallback?.villageCollected ?? 0)),
      ),
      winStreak: Math.max(0, Math.min(100000, Math.floor(localFallback?.winStreak ?? 0))),
    };

    try {
      await setDoc(docRef, {
        ...initialProfile,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return initialProfile;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })();

  inFlightProfileSync.set(user.uid, run);
  try {
    return await run;
  } finally {
    inFlightProfileSync.delete(user.uid);
  }
}

export async function updateCloudPlayerProfile(
  uid: string,
  profile: PlayerProfile,
): Promise<void> {
  const path = `players/${uid}`;
  const docRef = doc(db, 'players', uid);
  const inv = normalizeInventory(profile.inventory);
  try {
    await updateDoc(docRef, {
      displayName: sanitizeDisplayName(profile.displayName),
      totalCards: countInventory(inv),
      inventory: inv,
      wins: Math.max(0, Math.min(1000000, Math.floor(profile.wins))),
      matchesPlayed: Math.max(0, Math.min(1000000, Math.floor(profile.matchesPlayed))),
      biggestLoot: Math.max(0, Math.min(100000, Math.floor(profile.biggestLoot))),
      villageCollected: Math.max(0, Math.min(1000000, Math.floor(profile.villageCollected))),
      winStreak: Math.max(0, Math.min(100000, Math.floor(profile.winStreak))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeLeaderboard(
  onData: (players: PlayerProfile[]) => void,
  onError?: (err: Error) => void,
): () => void {
  const path = 'players';
  const q = query(
    collection(db, path),
    where('wins', '>=', 0),
    orderBy('wins', 'desc'),
    limit(25),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list: PlayerProfile[] = snapshot.docs.map((d) => {
        const data = d.data();
        const inv = normalizeInventory(data.inventory);
        return {
          uid: d.id,
          displayName: sanitizeDisplayName(
            typeof data.displayName === 'string' ? data.displayName : 'Player',
          ),
          totalCards: countInventory(inv),
          inventory: inv,
          wins: Math.max(0, Math.floor(Number(data.wins) || 0)),
          matchesPlayed: Math.max(0, Math.floor(Number(data.matchesPlayed) || 0)),
          biggestLoot: Math.max(0, Math.floor(Number(data.biggestLoot) || 0)),
          villageCollected: Math.max(0, Math.floor(Number(data.villageCollected) || 0)),
          winStreak: Math.max(0, Math.floor(Number(data.winStreak) || 0)),
        };
      });
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}
