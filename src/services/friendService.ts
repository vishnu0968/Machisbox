import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  type Timestamp,
  type Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type { RuleMode } from '../shared/matchbox';

export interface FriendshipRecord {
  id: string;
  uid1: string;
  uid2: string;
  users: [string, string];
  names: Record<string, string>;
  requestedBy: string;
  status: 'pending' | 'accepted';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface FriendshipItem {
  id: string;
  friendUid: string;
  friendName: string;
  status: 'pending' | 'accepted';
  requestedBy: string;
  isIncoming: boolean;
  isOutgoing: boolean;
  updatedAtMs: number;
}

export interface RoomInviteItem {
  id: string;
  roomCode: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  ruleMode: RuleMode;
  status: 'pending' | 'accepted' | 'declined';
  createdAtMs: number;
}

export function getPairId(uidA: string, uidB: string): { pairId: string; uid1: string; uid2: string } {
  const [uid1, uid2] = uidA < uidB ? [uidA, uidB] : [uidB, uidA];
  return { pairId: `${uid1}__${uid2}`, uid1, uid2 };
}

function cleanName(name: string | undefined | null, fallbackId?: string): string {
  const base = (name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (base.length > 0) return base;
  return fallbackId ? `Player ${fallbackId.slice(-4).toUpperCase()}` : 'Player';
}

export async function sendFriendRequest(params: {
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
}): Promise<'sent' | 'accepted' | 'already_friends' | 'already_sent'> {
  const { fromUid, toUid } = params;
  if (!fromUid || !toUid || fromUid === toUid) {
    throw new Error('Cannot send friend request to yourself.');
  }

  const { pairId, uid1, uid2 } = getPairId(fromUid, toUid);
  const path = `friendships/${pairId}`;
  const ref = doc(db, 'friendships', pairId);
  const myCleanName = cleanName(params.fromName, fromUid);
  const targetCleanName = cleanName(params.toName, toUid);

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        const data = snap.data() as FriendshipRecord;
        if (data.status === 'accepted') {
          return 'already_friends';
        }
        if (data.requestedBy !== fromUid) {
          tx.update(ref, {
            status: 'accepted',
            names: {
              ...data.names,
              [fromUid]: myCleanName,
            },
            updatedAt: serverTimestamp(),
          });
          return 'accepted';
        }
        return 'already_sent';
      }

      tx.set(ref, {
        id: pairId,
        uid1,
        uid2,
        users: [uid1, uid2],
        names: {
          [fromUid]: myCleanName,
          [toUid]: targetCleanName,
        },
        requestedBy: fromUid,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return 'sent';
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function sendFriendRequestByPlayerId(params: {
  fromUid: string;
  fromName: string;
  targetPlayerId: string;
}): Promise<{ outcome: 'sent' | 'accepted' | 'already_friends' | 'already_sent'; targetName: string }> {
  const targetId = params.targetPlayerId.trim();
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetId)) {
    throw new Error('Enter a valid Player ID.');
  }
  if (targetId === params.fromUid) {
    throw new Error('This is your own Player ID.');
  }

  const playerRef = doc(db, 'players', targetId);
  let targetName = `Player ${targetId.slice(-4).toUpperCase()}`;
  try {
    const snap = await getDoc(playerRef);
    if (!snap.exists()) {
      throw new Error(`Player ID "${targetId}" not found.`);
    }
    const data = snap.data();
    if (typeof data.displayName === 'string' && data.displayName.trim()) {
      targetName = cleanName(data.displayName, targetId);
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('not found')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.GET, `players/${targetId}`);
  }

  const outcome = await sendFriendRequest({
    fromUid: params.fromUid,
    fromName: params.fromName,
    toUid: targetId,
    toName: targetName,
  });

  return { outcome, targetName };
}

export async function acceptFriendRequest(
  pairId: string,
  myUid: string,
  myName: string,
): Promise<void> {
  const path = `friendships/${pairId}`;
  const ref = doc(db, 'friendships', pairId);
  const myCleanName = cleanName(myName, myUid);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      const data = snap.data() as FriendshipRecord;
      if (data.status === 'accepted') return;
      tx.update(ref, {
        status: 'accepted',
        names: {
          ...data.names,
          [myUid]: myCleanName,
        },
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeFriendship(pairId: string): Promise<void> {
  const path = `friendships/${pairId}`;
  try {
    await deleteDoc(doc(db, 'friendships', pairId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeFriendships(
  myUid: string,
  onData: (items: FriendshipItem[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'friendships';
  const q1 = query(collection(db, path), where('uid1', '==', myUid), limit(100));
  const q2 = query(collection(db, path), where('uid2', '==', myUid), limit(100));

  const map1 = new Map<string, FriendshipItem>();
  const map2 = new Map<string, FriendshipItem>();

  const toItem = (id: string, data: FriendshipRecord): FriendshipItem => {
    const friendUid = data.uid1 === myUid ? data.uid2 : data.uid1;
    const friendName = cleanName(data.names?.[friendUid], friendUid);
    const status: 'pending' | 'accepted' =
      data.status === 'accepted' ? 'accepted' : 'pending';
    const updatedAtMs = data.updatedAt?.toMillis?.() ?? Date.now();
    return {
      id,
      friendUid,
      friendName,
      status,
      requestedBy: data.requestedBy,
      isIncoming: status === 'pending' && data.requestedBy !== myUid,
      isOutgoing: status === 'pending' && data.requestedBy === myUid,
      updatedAtMs,
    };
  };

  const emit = () => {
    const merged = new Map<string, FriendshipItem>([...map1, ...map2]);
    const list = Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    onData(list);
  };

  const handleErr = (err: unknown) => {
    try {
      handleFirestoreError(err, OperationType.LIST, path);
    } catch (wrapped) {
      if (onError && wrapped instanceof Error) {
        onError(wrapped);
      }
    }
  };

  const unsub1 = onSnapshot(
    q1,
    (snapshot) => {
      map1.clear();
      for (const d of snapshot.docs) {
        map1.set(d.id, toItem(d.id, d.data() as FriendshipRecord));
      }
      emit();
    },
    handleErr,
  );

  const unsub2 = onSnapshot(
    q2,
    (snapshot) => {
      map2.clear();
      for (const d of snapshot.docs) {
        map2.set(d.id, toItem(d.id, d.data() as FriendshipRecord));
      }
      emit();
    },
    handleErr,
  );

  return () => {
    unsub1();
    unsub2();
  };
}

export async function sendRoomInvite(params: {
  roomCode: string;
  fromUid: string;
  fromName: string;
  toUid: string;
  toName: string;
  ruleMode: RuleMode;
}): Promise<void> {
  const cleanCode = params.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
  const inviteId = `${cleanCode}__${params.toUid}`;
  const path = `roomInvites/${inviteId}`;
  const ref = doc(db, 'roomInvites', inviteId);
  const fromCleanName = cleanName(params.fromName, params.fromUid);
  const toCleanName = cleanName(params.toName, params.toUid);
  const cleanRuleMode = params.ruleMode === 'memory' ? 'memory' : 'classic';

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        tx.update(ref, {
          fromName: fromCleanName,
          toName: toCleanName,
          ruleMode: cleanRuleMode,
          status: 'pending',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(ref, {
          id: inviteId,
          roomCode: cleanCode,
          fromUid: params.fromUid,
          fromName: fromCleanName,
          toUid: params.toUid,
          toName: toCleanName,
          ruleMode: cleanRuleMode,
          status: 'pending',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function respondToRoomInvite(
  inviteId: string,
  status: 'accepted' | 'declined',
): Promise<void> {
  const path = `roomInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'roomInvites', inviteId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeIncomingRoomInvites(
  myUid: string,
  onData: (invites: RoomInviteItem[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'roomInvites';
  const q = query(collection(db, path), where('toUid', '==', myUid), limit(25));

  return onSnapshot(
    q,
    (snapshot) => {
      const now = Date.now();
      const pending: RoomInviteItem[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const createdAtMs =
            (data.updatedAt as Timestamp | undefined)?.toMillis?.() ??
            (data.createdAt as Timestamp | undefined)?.toMillis?.() ??
            now;
          return {
            id: d.id,
            roomCode: String(data.roomCode || ''),
            fromUid: String(data.fromUid || ''),
            fromName: cleanName(typeof data.fromName === 'string' ? data.fromName : 'Friend'),
            toUid: String(data.toUid || ''),
            toName: cleanName(typeof data.toName === 'string' ? data.toName : 'You'),
            ruleMode: (data.ruleMode === 'memory' ? 'memory' : 'classic') as RuleMode,
            status: (data.status || 'pending') as RoomInviteItem['status'],
            createdAtMs,
          };
        })
        // Show pending invites from the last 15 minutes
        .filter((inv) => inv.status === 'pending' && now - inv.createdAtMs < 15 * 60 * 1000)
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(pending);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError && wrapped instanceof Error) {
          onError(wrapped);
        }
      }
    },
  );
}

export function subscribeSentRoomInvites(
  roomCode: string,
  onData: (sentToUids: Set<string>) => void,
): Unsubscribe {
  const q = query(collection(db, 'roomInvites'), where('roomCode', '==', roomCode), limit(30));
  return onSnapshot(
    q,
    (snapshot) => {
      const set = new Set<string>();
      for (const d of snapshot.docs) {
        const data = d.data();
        if (data.status === 'pending' && typeof data.toUid === 'string') {
          set.add(data.toUid);
        }
      }
      onData(set);
    },
    () => {
      // ignore transient listen failure
    },
  );
}
