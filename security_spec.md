# Security Specification — Matchbox Deck

## 1. Data Invariants
- Every `/players/{userId}` document maps strictly to a generated persistent `playerId` (`^[a-zA-Z0-9_\-]+$`, max 128 chars) where `incoming().uid == userId`.
- No PII (`email`, `phone`, `address`) is ever written to `/players/{userId}` so leaderboard list queries remain safe for public display.
- `inventory` must contain strictly all 21 valid matchbox brand keys (9 Common: `nandi_red`, `nandi_yellow`, `ice_cream_blue`, `ice_cream_orange`, `patang_kite`, `vijay_red`, `vijay_white`, `ginni_murga`, `ginni_skier`; 12 Rare: `maa_safety`, `cycle_green`, `coolie_blue`, `fortune_extra`, `vijay_raj`, `asvam_horses`, `juice_berry`, `coolie_yellow`, `special_flame`, `deep_diya`, `bilal_kitchen`, `mechanic_wrench`), each a non-negative integer bounded within `0..100000`, with `totalCards` bounded within `0..2100000`.
- `wins`, `matchesPlayed`, `biggestLoot`, `villageCollected`, and `winStreak` must be non-negative integers bounded within safe limits.
- `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
- Multiplayer rooms under `/rooms/{roomCode}` disallow collection listing (`allow list: if false`), restrict `ruleMode` to `['classic', 'memory']` with `cardsPerPlayer` bounded within `5..30`, validate optional `memoryState` board/phase/score and `deciderState` stack/phase/participant structure, and can only be read or joined by direct invite code (`4..10` uppercase alphanumeric).
- `lastEvent` on `/rooms/{roomCode}` strictly bounds optional matched-card reveal keys (`winnerId`, `winnerName`, `actorId`, `actorName`, `previousCardByName`, `matchedBrand`, `lootedCount`) so matched pair announcements cannot smuggle arbitrary data.
- WebRTC signaling under `/rooms/{roomCode}/signals/{signalId}` checks `exists(/databases/$(database)/documents/rooms/$(roomCode))` and verifies both `fromUid` and `toUid` are seated in `room.playerIds`.
- `/friendships/{pairId}` enforces canonical sorted IDs (`uid1 < uid2`, `pairId == uid1 + '__' + uid2`, `users == [uid1, uid2]`), exact 2-key `names` map, valid `requestedBy in [uid1, uid2]`, `pending -> accepted` transition only, immutable identity/timestamps, and list queries constrained by `resource.data.uid1 is string || resource.data.uid2 is string` (matching `uid1 == uid` and `uid2 == uid` queries).
- `/roomInvites/{inviteId}` enforces `inviteId == roomCode + '__' + toUid`, uppercase alphanumeric `roomCode`, `toUid != fromUid`, bounded display names (`1..40`), valid `ruleMode` (`classic` or `memory`) and `status`, list queries constrained by `resource.data.toUid is string || resource.data.roomCode is string`, and prevents deleting or altering immutable `roomCode`, `fromUid`, `toUid`, or `createdAt`.

## 2. Adversarial Payloads Guarded Against
1. Shadow field injection (`isAdmin: true` or extra unknown keys) on any collection -> blocked by `hasOnly(...)` and `affectedKeys().hasOnly(...)`.
2. Mismatched identity on player creation (`uid !== userId`) -> blocked by `incoming().uid == userId`.
3. Oversized `displayName`, `roomCode`, `pairId`, `inviteId`, or `userId` injection -> blocked by `isValidId()` and strict `.size()` bounds.
4. Negative card counts or negative win stats -> blocked by `>= 0` integer bounds.
5. Client-forged timestamps (`createdAt` / `updatedAt` != `request.time`) -> blocked by `== request.time`.
6. Modifying immutable `uid`, `code`, `uid1`, `uid2`, `roomCode`, `fromUid`, `toUid`, or `createdAt` on update -> blocked by equality checks and `affectedKeys().hasOnly(...)`.
7. Unvalidated inventory keys or forged `matchedBrand` values -> blocked by exact 21-brand key checks.
8. Profile or invite deletion -> blocked by `allow delete: if false` on `/players` and `/roomInvites`.
9. Collection scraping on rooms or signals -> blocked by `allow list: if false` on `/rooms` and `/rooms/{roomCode}/signals`.
10. Joining a full (`>= 4` players) or already started (`status != 'lobby'`) room -> blocked by `existing().status == 'lobby' && existing().playerIds.size() < 4`.
11. Unseated peers reading or writing `/rooms/{roomCode}/signals/{signalId}` -> blocked by checking `fromUid` and `toUid` membership in `get(/databases/$(database)/documents/rooms/$(roomCode)).data.playerIds`.
12. Duplicate or reversed friendship documents (e.g. `B__A` alongside `A__B`) or self-friending -> blocked by `data.uid1 < data.uid2 && pairId == data.uid1 + '__' + data.uid2`.
13. Self-invites or corrupted invite IDs -> blocked by `data.toUid != data.fromUid && inviteId == data.roomCode + '__' + data.toUid`.
