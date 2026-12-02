# Security Specification — Matchbox Deck

## 1. Data Invariants
- Every `/players/{userId}` document maps strictly to a generated persistent `playerId` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) where `incoming().uid == userId`.
- No PII (`email`, `phone`, `address`) is ever written to `/players/{userId}` so leaderboard list queries remain safe for public display.
- `inventory` must contain strictly the 8 valid matchbox brand keys (`soni`, `chabi`, `ship`, `cycle`, `sher`, `rocket`, `patang`, `taj`), each a non-negative integer bounded within `0..100000`.
- `totalCards`, `wins`, `matchesPlayed`, `biggestLoot`, `villageCollected`, and `winStreak` must be non-negative integers bounded within safe limits.
- `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
- Multiplayer rooms under `/rooms/{roomCode}` disallow collection listing (`allow list: if false`) and can only be read or joined by direct invite code (`4..10` uppercase alphanumeric).
- WebRTC signaling under `/rooms/{roomCode}/signals/{signalId}` is gated via Master Gate checking `exists(/databases/$(database)/documents/rooms/$(roomCode))` and verifying both `fromUid` and `toUid` are seated in `room.playerIds`.

## 2. Adversarial Payloads Guarded Against
1. Shadow field injection (`isAdmin: true` or extra unknown keys) on create/update -> blocked by `hasOnly(...)` and `affectedKeys().hasOnly(...)`.
2. Mismatched identity on player creation (`uid !== userId`) -> blocked by `incoming().uid == userId`.
3. Oversized `displayName`, `roomCode`, or `userId` injection -> blocked by `isValidId()` and strict `.size()` bounds.
4. Negative card counts or negative win stats -> blocked by `>= 0` integer bounds.
5. Client-forged timestamps (`createdAt` / `updatedAt` != `request.time`) -> blocked by `== request.time`.
6. Modifying immutable `uid`, `code`, or `createdAt` on update -> blocked by equality checks and `affectedKeys().hasOnly(...)`.
7. Unvalidated inventory keys -> blocked by `inventory.keys().hasAll(...) && inventory.keys().hasOnly(...)`.
8. Player profile deletion -> blocked by `allow delete: if false`.
9. Collection scraping on rooms or signals -> blocked by `allow list: if false` on `/rooms` and `/rooms/{roomCode}/signals`.
10. Joining a full (`>= 4` players) or already started (`status != 'lobby'`) room -> blocked by `existing().status == 'lobby' && existing().playerIds.size() < 4`.
11. Unseated peers reading or writing `/rooms/{roomCode}/signals/{signalId}` -> blocked by Master Gate checking `fromUid` and `toUid` membership in `get(/databases/$(database)/documents/rooms/$(roomCode)).data.playerIds`.
12. Signal payload exhaustion (oversized SDP/ICE or extra keys) -> blocked by `isValidRoomSignal(incoming())` (`hasOnly`, `<= 16000` SDP cap, `<= 32` ICE candidate cap).
