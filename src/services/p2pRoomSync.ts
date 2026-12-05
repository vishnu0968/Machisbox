import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase';
import type {
  DeciderGameState,
  MatchboxBrandId,
  MemoryGameState,
  PlayedCardEntry,
  RoomEventBanner,
  RuleMode,
} from '../shared/matchbox';

export interface RoomPlayerRecord {
  id: string;
  name: string;
  uid: string;
  cardCount: number;
  connected: boolean;
  seatIndex: number;
  deck: MatchboxBrandId[];
}

export interface RoomDocState {
  code: string;
  hostId: string;
  status: 'lobby' | 'playing' | 'finished';
  ruleMode: RuleMode;
  cardsPerPlayer: number;
  playerIds: string[];
  players: Record<string, RoomPlayerRecord>;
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

export interface PlayDeltaPacket {
  type: 'dp';
  s: number;
  u: string;
  b: MatchboxBrandId;
  ts: number;
  r: number;
  x: number;
  y: number;
}

export type GuestActionType =
  | 'play_card'
  | 'mixup_deck'
  | 'decider_thappa'
  | 'decider_pick'
  | 'decider_shuffle'
  | 'decider_move'
  | 'decider_confirm_hide'
  | 'decider_choose_starter'
  | 'decider_resolve'
  | 'memory_hide'
  | 'memory_ask'
  | 'memory_guess'
  | 'memory_next';

export interface GuestActionPayload {
  cardIdx?: number;
  brand?: MatchboxBrandId;
  targetUid?: string;
  insertIndex?: number;
  starterSide?: 'chooser' | 'holder';
}

type P2PWireMessage =
  | {
      type: 'p2p_state';
      seq: number;
      doc: RoomDocState;
    }
  | PlayDeltaPacket
  | {
      type: 'rq';
      s: number;
    }
  | {
      type: 'p2p_action';
      fromUid: string;
      action: GuestActionType;
      reqId: string;
      cardIdx?: number;
      brand?: MatchboxBrandId;
      targetUid?: string;
      insertIndex?: number;
      starterSide?: 'chooser' | 'holder';
    };

interface SignalDocPayload {
  fromUid: string;
  toUid: string;
  sessionEpoch: number;
  offerSdp: string | null;
  answerSdp: string | null;
  candidates: string[];
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
  iceCandidatePoolSize: 4,
};

interface PeerLink {
  peerUid: string;
  isInitiator: boolean;
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  unsubSignal: Unsubscribe | null;
  sessionEpoch: number;
  offerSdp: string | null;
  answerSdp: string | null;
  localCandidates: string[];
  flushTimer: number | null;
  appliedRemoteEpoch: number;
  appliedRemoteCandidates: Set<string>;
  pendingRemoteCandidates: RTCIceCandidateInit[];
  remoteDescriptionSet: boolean;
  reconnectTimer: number | null;
  closed: boolean;
}

export interface P2PSessionCallbacks {
  onStateFromHost: (seq: number, doc: RoomDocState) => void;
  onPlayDeltaFromHost: (delta: PlayDeltaPacket) => void;
  onResyncRequestedByGuest: (guestUid: string, lastSeq: number) => void;
  onActionFromGuest: (
    fromUid: string,
    action: GuestActionType,
    reqId: string,
    payload?: GuestActionPayload,
  ) => void;
  onChannelStateChange?: () => void;
}

export class RoomP2PSession {
  private readonly roomCode: string;
  private readonly myUid: string;
  private readonly callbacks: P2PSessionCallbacks;
  private readonly peers = new Map<string, PeerLink>();
  private hostId: string | null = null;
  private disposed = false;

  constructor(roomCode: string, myUid: string, callbacks: P2PSessionCallbacks) {
    this.roomCode = roomCode;
    this.myUid = myUid;
    this.callbacks = callbacks;
  }

  public syncPeers(hostId: string, playerIds: string[]): void {
    if (this.disposed || typeof RTCPeerConnection === 'undefined') return;

    const hostChanged = this.hostId !== null && this.hostId !== hostId;
    this.hostId = hostId;
    if (hostChanged) {
      this.closeAllPeers();
    }

    const desiredPeers = new Set<string>();
    if (this.myUid === hostId) {
      for (const pid of playerIds) {
        if (pid && pid !== this.myUid) {
          desiredPeers.add(pid);
        }
      }
    } else if (hostId && playerIds.includes(this.myUid)) {
      desiredPeers.add(hostId);
    }

    for (const [pid, link] of this.peers.entries()) {
      if (!desiredPeers.has(pid)) {
        this.destroyPeer(link);
        this.peers.delete(pid);
      }
    }

    for (const pid of desiredPeers) {
      if (!this.peers.has(pid)) {
        const isInitiator = this.myUid === hostId;
        this.createPeerLink(pid, isInitiator);
      }
    }
  }

  public isHostChannelOpen(): boolean {
    if (!this.hostId || this.myUid === this.hostId) return false;
    const link = this.peers.get(this.hostId);
    return Boolean(link?.dc && link.dc.readyState === 'open');
  }

  public getConnectedGuestCount(): number {
    let count = 0;
    for (const link of this.peers.values()) {
      if (link.dc && link.dc.readyState === 'open') {
        count++;
      }
    }
    return count;
  }

  public hasAllGuestsConnected(playerIds: string[]): boolean {
    if (!this.hostId || this.myUid !== this.hostId) return false;
    const expectedGuests = playerIds.filter((id) => id && id !== this.myUid);
    if (expectedGuests.length === 0) return true;
    return expectedGuests.every((id) => {
      const link = this.peers.get(id);
      return Boolean(link?.dc && link.dc.readyState === 'open');
    });
  }

  public broadcastState(seq: number, roomDoc: RoomDocState, targetPeerUid?: string): number {
    const payload = JSON.stringify({
      type: 'p2p_state',
      seq,
      doc: roomDoc,
    } satisfies P2PWireMessage);

    return this.broadcastRaw(payload, targetPeerUid);
  }

  public broadcastDelta(delta: PlayDeltaPacket): number {
    return this.broadcastRaw(JSON.stringify(delta));
  }

  public requestResync(lastKnownSeq: number): boolean {
    if (!this.hostId || this.myUid === this.hostId) return false;
    const link = this.peers.get(this.hostId);
    if (!link?.dc || link.dc.readyState !== 'open') return false;
    try {
      const msg: P2PWireMessage = { type: 'rq', s: lastKnownSeq };
      link.dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public sendActionToHost(
    action: GuestActionType,
    reqId: string,
    payload?: GuestActionPayload,
  ): boolean {
    if (!this.hostId || this.myUid === this.hostId) return false;
    const link = this.peers.get(this.hostId);
    if (!link?.dc || link.dc.readyState !== 'open') return false;
    try {
      const msg: P2PWireMessage = {
        type: 'p2p_action',
        fromUid: this.myUid,
        action,
        reqId,
        ...(payload?.cardIdx !== undefined ? { cardIdx: payload.cardIdx } : {}),
        ...(payload?.brand !== undefined ? { brand: payload.brand } : {}),
        ...(payload?.targetUid !== undefined ? { targetUid: payload.targetUid } : {}),
        ...(payload?.insertIndex !== undefined ? { insertIndex: payload.insertIndex } : {}),
        ...(payload?.starterSide !== undefined ? { starterSide: payload.starterSide } : {}),
      };
      link.dc.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closeAllPeers();
  }

  private broadcastRaw(payload: string, targetPeerUid?: string): number {
    let sent = 0;
    for (const [pid, link] of this.peers.entries()) {
      if (targetPeerUid && pid !== targetPeerUid) continue;
      if (link.dc && link.dc.readyState === 'open') {
        try {
          link.dc.send(payload);
          sent++;
        } catch {
          // ignore transient send errors
        }
      }
    }
    return sent;
  }

  private closeAllPeers(): void {
    for (const link of this.peers.values()) {
      this.destroyPeer(link);
    }
    this.peers.clear();
  }

  private destroyPeer(link: PeerLink): void {
    link.closed = true;
    if (link.flushTimer !== null) {
      window.clearTimeout(link.flushTimer);
      link.flushTimer = null;
    }
    if (link.reconnectTimer !== null) {
      window.clearTimeout(link.reconnectTimer);
      link.reconnectTimer = null;
    }
    if (link.unsubSignal) {
      link.unsubSignal();
      link.unsubSignal = null;
    }
    if (link.dc) {
      try {
        link.dc.onopen = null;
        link.dc.onclose = null;
        link.dc.onmessage = null;
        link.dc.close();
      } catch {
        // ignore
      }
      link.dc = null;
    }
    try {
      link.pc.onicecandidate = null;
      link.pc.oniceconnectionstatechange = null;
      link.pc.ondatachannel = null;
      link.pc.close();
    } catch {
      // ignore
    }
  }

  private createPeerLink(peerUid: string, isInitiator: boolean): void {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const link: PeerLink = {
      peerUid,
      isInitiator,
      pc,
      dc: null,
      unsubSignal: null,
      sessionEpoch: Date.now(),
      offerSdp: null,
      answerSdp: null,
      localCandidates: [],
      flushTimer: null,
      appliedRemoteEpoch: 0,
      appliedRemoteCandidates: new Set(),
      pendingRemoteCandidates: [],
      remoteDescriptionSet: false,
      reconnectTimer: null,
      closed: false,
    };

    this.peers.set(peerUid, link);

    if (isInitiator) {
      const dc = pc.createDataChannel('matchbox-fast', { ordered: true });
      this.attachDataChannel(link, dc);
    } else {
      pc.ondatachannel = (event) => {
        if (link.closed) return;
        this.attachDataChannel(link, event.channel);
      };
    }

    pc.onicecandidate = (event) => {
      if (link.closed || !event.candidate) return;
      const serialized = JSON.stringify(event.candidate.toJSON());
      if (serialized.length <= 1024 && link.localCandidates.length < 32) {
        link.localCandidates.push(serialized);
        this.scheduleSignalFlush(link);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (link.closed) return;
      const state = pc.iceConnectionState;
      if (state === 'failed' || state === 'disconnected') {
        if (link.reconnectTimer === null) {
          link.reconnectTimer = window.setTimeout(() => {
            link.reconnectTimer = null;
            if (link.closed || this.disposed) return;
            if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
              this.destroyPeer(link);
              this.peers.delete(peerUid);
              if (this.hostId) {
                this.createPeerLink(peerUid, isInitiator);
              }
            }
          }, 3500);
        }
      } else if (state === 'connected' || state === 'completed') {
        if (link.reconnectTimer !== null) {
          window.clearTimeout(link.reconnectTimer);
          link.reconnectTimer = null;
        }
      }
    };

    const incomingSignalId = `${peerUid}_to_${this.myUid}`;
    const incomingRef = doc(db, 'rooms', this.roomCode, 'signals', incomingSignalId);
    link.unsubSignal = onSnapshot(
      incomingRef,
      (snap) => {
        if (link.closed || !snap.exists()) return;
        const data = snap.data() as Partial<SignalDocPayload>;
        void this.handleRemoteSignal(link, data);
      },
      () => {
        // Ignore transient permission or missing room races during room teardown
      },
    );

    if (isInitiator) {
      void this.startInitiatorOffer(link);
    }
  }

  private attachDataChannel(link: PeerLink, dc: RTCDataChannel): void {
    link.dc = dc;
    dc.onopen = () => {
      if (link.closed) return;
      this.callbacks.onChannelStateChange?.();
    };
    dc.onclose = () => {
      if (link.closed) return;
      this.callbacks.onChannelStateChange?.();
    };
    dc.onmessage = (event) => {
      if (link.closed || typeof event.data !== 'string') return;
      try {
        const msg = JSON.parse(event.data) as P2PWireMessage;
        if (msg.type === 'p2p_state' && msg.doc) {
          if (this.hostId && link.peerUid === this.hostId) {
            this.callbacks.onStateFromHost(msg.seq, msg.doc);
          }
        } else if (msg.type === 'dp') {
          if (this.hostId && link.peerUid === this.hostId) {
            this.callbacks.onPlayDeltaFromHost(msg);
          }
        } else if (msg.type === 'rq') {
          if (this.hostId === this.myUid) {
            this.callbacks.onResyncRequestedByGuest(link.peerUid, msg.s);
          }
        } else if (msg.type === 'p2p_action') {
          if (this.hostId === this.myUid) {
            this.callbacks.onActionFromGuest(link.peerUid, msg.action, msg.reqId, {
              cardIdx: msg.cardIdx,
              brand: msg.brand,
              targetUid: msg.targetUid,
              insertIndex: msg.insertIndex,
              starterSide: msg.starterSide,
            });
          }
        }
      } catch {
        // Ignore malformed packets
      }
    };
  }

  private async startInitiatorOffer(link: PeerLink): Promise<void> {
    try {
      const offer = await link.pc.createOffer();
      if (link.closed) return;
      await link.pc.setLocalDescription(offer);
      if (link.closed) return;
      link.offerSdp = (offer.sdp || '').slice(0, 16000);
      await this.flushSignalNow(link);
    } catch {
      // Fallback to Firestore seamlessly if WebRTC offer creation fails
    }
  }

  private async handleRemoteSignal(
    link: PeerLink,
    data: Partial<SignalDocPayload>,
  ): Promise<void> {
    if (link.closed) return;
    const epoch = typeof data.sessionEpoch === 'number' ? data.sessionEpoch : 0;

    try {
      if (!link.isInitiator && typeof data.offerSdp === 'string' && data.offerSdp.length > 0) {
        if (epoch !== link.appliedRemoteEpoch) {
          link.appliedRemoteEpoch = epoch;
          link.appliedRemoteCandidates.clear();
          link.pendingRemoteCandidates = [];
          link.remoteDescriptionSet = false;
          await link.pc.setRemoteDescription({ type: 'offer', sdp: data.offerSdp });
          if (link.closed) return;
          link.remoteDescriptionSet = true;
          const answer = await link.pc.createAnswer();
          if (link.closed) return;
          await link.pc.setLocalDescription(answer);
          if (link.closed) return;
          link.sessionEpoch = epoch;
          link.answerSdp = (answer.sdp || '').slice(0, 16000);
          this.scheduleSignalFlush(link, 20);
          await this.drainPendingRemoteCandidates(link);
        }
      } else if (
        link.isInitiator &&
        typeof data.answerSdp === 'string' &&
        data.answerSdp.length > 0 &&
        epoch === link.sessionEpoch &&
        !link.remoteDescriptionSet
      ) {
        await link.pc.setRemoteDescription({ type: 'answer', sdp: data.answerSdp });
        if (link.closed) return;
        link.remoteDescriptionSet = true;
        await this.drainPendingRemoteCandidates(link);
      }

      if (Array.isArray(data.candidates)) {
        for (const rawCand of data.candidates) {
          if (typeof rawCand !== 'string' || link.appliedRemoteCandidates.has(rawCand)) {
            continue;
          }
          link.appliedRemoteCandidates.add(rawCand);
          try {
            const parsed = JSON.parse(rawCand) as RTCIceCandidateInit;
            if (link.remoteDescriptionSet) {
              await link.pc.addIceCandidate(parsed);
            } else {
              link.pendingRemoteCandidates.push(parsed);
            }
          } catch {
            // ignore bad candidate
          }
        }
      }
    } catch {
      // Ignore transient signaling race; ICE reconnect timer recovers if needed
    }
  }

  private async drainPendingRemoteCandidates(link: PeerLink): Promise<void> {
    if (link.closed || !link.remoteDescriptionSet) return;
    const queue = link.pendingRemoteCandidates.splice(0, link.pendingRemoteCandidates.length);
    for (const cand of queue) {
      if (link.closed) return;
      try {
        await link.pc.addIceCandidate(cand);
      } catch {
        // ignore stale candidate
      }
    }
  }

  private scheduleSignalFlush(link: PeerLink, delayMs = 90): void {
    if (link.closed || link.flushTimer !== null) return;
    link.flushTimer = window.setTimeout(() => {
      link.flushTimer = null;
      void this.flushSignalNow(link);
    }, delayMs);
  }

  private async flushSignalNow(link: PeerLink): Promise<void> {
    if (link.closed) return;
    const outSignalId = `${this.myUid}_to_${link.peerUid}`;
    const outRef = doc(db, 'rooms', this.roomCode, 'signals', outSignalId);
    try {
      await setDoc(outRef, {
        fromUid: this.myUid,
        toUid: link.peerUid,
        sessionEpoch: link.sessionEpoch,
        offerSdp: link.offerSdp,
        answerSdp: link.answerSdp,
        candidates: link.localCandidates.slice(0, 32),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore transient write errors if room closed
    }
  }
}
