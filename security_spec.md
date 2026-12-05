# Security Specification — Agent Firestore Rules

## 1. Data Invariants
1. Every document in `/users/{userId}` and its subcollections belongs exclusively to the authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. PII (`email`, `lastLoginAt`) is isolated in `/users/{userId}/private/account` and readable/writable only by the owner (`isOwner(userId)`).
3. No unauthenticated access or cross-user reads/lists/writes are allowed anywhere (`match /{document=**} { allow read, write: if false; }`).
4. A chat message under `/users/{userId}/sessions/{sessionId}/messages/{messageId}` cannot be created unless the parent `/users/{userId}/sessions/{sessionId}` exists and is owned by `request.auth.uid` (Master Gate).
5. `ownerId` and `createdAt` are immutable after document creation (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`), and timestamps must equal `request.time`.
6. Session `roleIds` arrays are strictly bounded (`size() >= 1 && size() <= 5 && roleIds[0] is string`).
7. All document IDs (`userId`, `roleId`, `memoryId`, `sessionId`, `messageId`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` characters.
8. User `config` maps strictly allowlist synchronized connector/theme/voice fields, up to 200 saved connectors, and 9 themes (`light`, `dark`, `silver`, `paper`, `sage`, `nord`, `mint`, `aurora`, `sakura`), while keeping raw API secrets outside Firestore.

## 2. Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: `auth = null` reading `/users/alice/sessions/sess_1`.
2. **Cross-user get**: `auth.uid = "bob"` reading `/users/alice/private/account`.
3. **Unverified email write**: `auth.uid = "alice", email_verified = false` creating `/users/alice`.
4. **UID spoofing in body**: `auth.uid = "bob"` creating `/users/bob/sessions/sess_1` with `ownerId: "alice"`.
5. **Shadow / ghost field injection**: `auth.uid = "alice"` creating `/users/alice` with extra `"isAdmin": true`.
6. **ID poisoning**: `auth.uid = "alice"` creating `/users/alice/roles/bad$id/../../../x` or >128 chars.
7. **Timestamp forgery on create**: `auth.uid = "alice"` creating `/users/alice/memories/m1` with `createdAt` in the past instead of `request.time`.
8. **Immutable ownerId mutation on update**: `auth.uid = "alice"` updating `/users/alice/sessions/sess_1` changing `ownerId`.
9. **Immutable createdAt mutation on update**: `auth.uid = "alice"` updating `/users/alice/roles/r1` changing `createdAt`.
10. **Unbounded array / >5 roles overflow**: `auth.uid = "alice"` creating `/users/alice/sessions/s1` with 6 `roleIds`.
11. **Orphan message write**: `auth.uid = "alice"` creating `/users/alice/sessions/nonexistent/messages/m1`.
12. **Blanket list / cross-user list query**: `auth.uid = "bob"` listing `/users/alice/sessions`.
