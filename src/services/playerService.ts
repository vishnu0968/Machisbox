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

function isValidPlayerId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(value);
}

function generateFreshPlayerId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return `mb_${rand}${ts}`;
}

export function getOrCreateClientPlayerId(): string {
  try {
    const existing = localStorage.getItem(PLAYER_ID_KEY);
    if (isValidPlayerId(existing)) {
      return existing;
    }
    const rawProfile = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (rawProfile) {
      const parsed = JSON.parse(rawProfile) as Partial<PlayerProfile>;
      if (isValidPlayerId(parsed.uid)) {
        localStorage.setItem(PLAYER_ID_KEY, parsed.uid);
        return parsed.uid;
      }
    }
    const fresh = generateFreshPlayerId();
    localStorage.setItem(PLAYER_ID_KEY, fresh);
    return fresh;
  } catch {
    return generateFreshPlayerId();
  }
}

export function loadLocalProfile(): PlayerProfile {
  const canonicalUid = getOrCreateClientPlayerId();
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
      const inv = normalizeInventory(parsed.inventory);
      const profile: PlayerProfile = {
        uid: canonicalUid,
        displayName:
          typeof parsed.displayName === 'string' && parsed.displayName.trim().length > 0
            ? parsed.displayName.trim().slice(0, 40)
            : `Player ${canonicalUid.slice(-4).toUpperCase()}`,
        totalCards: countInventory(inv),
        inventory: inv,
        wins: Math.max(0, Math.floor(Number(parsed.wins) || 0)),
        matchesPlayed: Math.max(0, Math.floor(Number(parsed.matchesPlayed) || 0)),
        biggestLoot: Math.max(0, Math.floor(Number(parsed.biggestLoot) || 0)),
        villageCollected: Math.max(0, Math.floor(Number(parsed.villageCollected) || 0)),
        winStreak: Math.max(0, Math.floor(Number(parsed.winStreak) || 0)),
      };
      if (parsed.uid !== canonicalUid) {
        saveLocalProfile(profile);
      }
      return profile;
    }
  } catch {
    // ignore storage errors
  }
  const starter = createStarterInventory();
  const fresh: PlayerProfile = {
    uid: canonicalUid,
    displayName: `Player ${canonicalUid.slice(-4).toUpperCase()}`,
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
    localStorage.setItem(PLAYER_ID_KEY, profile.uid);
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage errors
  }
}

function sanitizeDisplayName(name: string | null | undefined, fallbackId?: string): string {
  const defaultName = fallbackId
    ? `Player ${fallbackId.slice(-4).toUpperCase()}`
    : 'Player One';
  const cleaned = (name || defaultName).trim().replace(/\s+/g, ' ').slice(0, 40);
  return cleaned.length > 0 ? cleaned : defaultName;
}

function isTransientOfflineError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  const msg = error instanceof Error ? error.message : String(error);
  return (
    code === 'unavailable' ||
    msg.includes('the client is offline') ||
    msg.includes('Could not reach Cloud Firestore')
  );
}

const inFlightProfileSync = new Map<string, Promise<PlayerProfile>>();

export async function ensureCloudPlayerProfile(
  playerId: string,
  localFallback?: PlayerProfile,
): Promise<PlayerProfile> {
  const existingPromise = inFlightProfileSync.get(playerId);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const path = `players/${playerId}`;
    const docRef = doc(db, 'players', playerId);
    let snap;
    try {
      snap = await getDoc(docRef);
    } catch (error) {
      if (isTransientOfflineError(error)) {
        return localFallback || loadLocalProfile();
      }
      handleFirestoreError(error, OperationType.GET, path);
    }

    if (snap.exists()) {
      const data = snap.data();
      const inv = normalizeInventory(data.inventory);
      return {
        uid: playerId,
        displayName: sanitizeDisplayName(
          typeof data.displayName === 'string' ? data.displayName : localFallback?.displayName,
          playerId,
        ),
        totalCards: Math.min(2100000, countInventory(inv)),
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
      uid: playerId,
      displayName: sanitizeDisplayName(localFallback?.displayName, playerId),
      totalCards: Math.min(2100000, countInventory(baseInv)),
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
      if (isTransientOfflineError(error)) {
        return initialProfile;
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  })();

  inFlightProfileSync.set(playerId, run);
  try {
    return await run;
  } finally {
    inFlightProfileSync.delete(playerId);
  }
}

export async function updateCloudPlayerProfile(
  uid: string,
  profile: PlayerProfile,
): Promise<void> {
  const path = `players/${uid}`;
  const docRef = doc(db, 'players', uid);
  const inv = normalizeInventory(profile.inventory);
  const sanitizedPayload = {
    displayName: sanitizeDisplayName(profile.displayName, uid),
    totalCards: Math.min(2100000, countInventory(inv)),
    inventory: inv,
    wins: Math.max(0, Math.min(1000000, Math.floor(profile.wins))),
    matchesPlayed: Math.max(0, Math.min(1000000, Math.floor(profile.matchesPlayed))),
    biggestLoot: Math.max(0, Math.min(100000, Math.floor(profile.biggestLoot))),
    villageCollected: Math.max(0, Math.min(1000000, Math.floor(profile.villageCollected))),
    winStreak: Math.max(0, Math.min(100000, Math.floor(profile.winStreak))),
  };

  try {
    await updateDoc(docRef, {
      ...sanitizedPayload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
    if (code === 'not-found') {
      try {
        await setDoc(docRef, {
          uid,
          ...sanitizedPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      } catch (createErr) {
        if (isTransientOfflineError(createErr)) {
          return;
        }
        handleFirestoreError(createErr, OperationType.CREATE, path);
      }
    }
    if (isTransientOfflineError(error)) {
      return;
    }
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
            d.id,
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
