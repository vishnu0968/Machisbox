# Security Specification — Gatta Tash

## 1. Data Invariants
- Every `/players/{userId}` document belongs strictly to the authenticated user whose `request.auth.uid == userId`.
- No PII (`email`, `phone`, `address`) is ever written to `/players/{userId}` so leaderboard list queries remain safe for public/signed-in display.
- `inventory` must contain strictly the 8 valid matchbox brand keys (`soni`, `chabi`, `ship`, `cycle`, `sher`, `rocket`, `patang`, `taj`), each a non-negative integer bounded within `0..100000`.
- `totalCards`, `wins`, `matchesPlayed`, `biggestLoot`, `villageCollected`, and `winStreak` must be non-negative integers bounded within safe limits.
- `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.

## 2. Adversarial Payloads Guarded Against
1. Shadow field injection (`isAdmin: true` or extra unknown keys) on create/update -> blocked by `hasOnly(...)` and `affectedKeys().hasOnly(...)`.
2. Identity spoofing (`uid !== request.auth.uid` or writing to another user's `{userId}`) -> blocked by `isOwner(userId)` and `incoming().uid == request.auth.uid`.
3. Unverified email write -> blocked by `request.auth.token.email_verified == true`.
4. Oversized `displayName` or `userId` injection -> blocked by `isValidId(userId)` and `displayName.size() >= 1 && displayName.size() <= 40`.
5. Negative card counts or negative win stats -> blocked by `>= 0` integer bounds.
6. Client-forged timestamps (`createdAt` / `updatedAt` != `request.time`) -> blocked by `== request.time`.
7. Modifying immutable `uid` or `createdAt` on update -> blocked by equality checks and `affectedKeys().hasOnly(...)`.
8. Unvalidated inventory keys -> blocked by `inventory.keys().hasAll(...) && inventory.keys().hasOnly(...)`.
9. Player profile deletion -> blocked by `allow delete: if false`.
10. Unauthenticated writes -> blocked by `isSignedIn()`.
11. Unseated user reading or writing `/rooms/{roomCode}/signals/{signalId}` -> blocked by Master Gate checking `request.auth.uid in get(/databases/$(database)/documents/rooms/$(roomCode)).data.playerIds`.
12. Signal `fromUid` spoofing, oversized SDP/ICE payloads, or shadow keys in `RoomSignal` -> blocked by `isValidRoomSignal(incoming())` (`hasOnly`, `<= 16000` SDP cap, `<= 32` ICE candidate cap, `fromUid == request.auth.uid`).

