# Avalon Flow's sign-in rules

What Avalon Flow changes in [environment authentication](../internals/04_environment-auth.md) and [T3 Connect](../internals/06_t3-connect.md). Read it with them before changing auth on an Avalon Flow host.

## Two scopes

- **`kin:chat`** is a teammate's session: it reaches Avalon Flow's chats and nothing of the coding app. An invite grants it alone. A session holding only `kin:chat` may call Avalon Flow's `avalon.*` methods plus a short allowlist it needs to connect and to send files on Avalon Flow messages (`chatOnlyMayCall` in [chatOnlyConfig.ts](../../apps/server/src/auth/chatOnlyConfig.ts)), and connects with a config snapshot built from constants (`chatOnlyServerConfig`). Every other method is refused.
- **A standard session holds `kin:chat` implicitly.** `sessionGrantsScope` in [auth.ts](../../packages/contracts/src/auth.ts) grants it to any session holding all of `AuthStandardClientScopes`, so the owner's paired devices reach Avalon Flow without a new grant.
- **`kin:tasks`** is a person's coding-agent key. Only Avalon Flow's tasks endpoint accepts it ([audience.ts](../../apps/server/src/avalon/tasksKey/audience.ts)); pairing never grants it (`AuthGrantScope` leaves it out).
- Older clients don't know either scope, so a refusal for one names `orchestration:read` (`authScopeRequiredResponse`).
- The server calls a session chat-only when every scope it holds is `kin:chat` (`isChatOnly`); the clients' `sessionIsChatOnly` says chat-only for `kin:chat` without `orchestration:read`. They differ only for a session holding `kin:chat` and some other scope, which nothing grants today.

## Revoking and blocking a device

With Avalon Flow on, `SessionHooks` ([sessionHooks.ts](../../apps/server/src/avalon/auth/sessionHooks.ts), implemented in [ProofKeySessions.ts](../../apps/server/src/avalon/auth/ProofKeySessions.ts)) changes T3's rules:

- **The host CLI's revoke ends only the session.** T3 Code revokes a key-bound session's key with it; on an Avalon Flow host a revoke with no caller, or from the `cli` session, signs out that session and leaves the device's key trusted (`revokesSessionOnly`).
- **A revoked key stays blocked.** An individual revoke that ended an active session, or "sign out other devices", blocks that proof key: a fresh exchange with it, a cloud re-mint included, is refused (`checkExchange`) until the owner lets it back in: from Settings, on the device's row (`avalon.people.letDeviceBackIn`, from a session holding `access:write`), or on the host with `t3 auth pairing create --repair-proof-key`, a pairing link bound to that key. Settings lifts the block at once, after a confirm, without the device proving it holds the key. A device's row is its key's newest session (the owner's: newest owner-scope one; a teammate's: newest binding on that key), and a key's sign-outs are dated (`marked_at`, always moving forward), the row carrying the latest; Settings refuses the lift from any other session or once a newer sign-out has replaced that one, so a stale row never clears a newer block. In the same transaction it drops the device's push registrations, since the lazy push sweep only sees a key while it is blocked, its T3 Connect trust and that key's unspent Connect links: a blocked key that retries Connect is trusted again before `checkExchange` refuses it, and a link it was handed while trusted needs no approval, so either would otherwise skip Connect device approval once let in. The device then pairs the ordinary way, except that a device still signed in to the owner's linked T3 Connect account can re-mint a full session there with no new link while Connect device approval is off (the default): the confirm says so.
- **A teammate's session slides.** A session holding only `kin:chat` keeps its deadline on its session row and lasts 30 days from its last use: activity on a live socket extends it, at most once a day (`makeMemberSessionTouch`).
- **Signing out ends only what that session made.** Its open invites (a person's own device links and the teammate join links it sent), its bindings and the coding-agent keys it made end with it (`revokeLinkedDevices`, [linkedDevices.ts](../../apps/server/src/avalon/auth/linkedDevices.ts)); devices linked from it stay signed in. A replacement (a browser re-pairing itself, a desktop re-bootstrapping) moves its open sign-in links and teammate join links to the new session instead. A teammate join link outlives a maker session that only ran out; a sign-in link does not.
- **Whoever holds an invite may see whose it is.** `POST /api/avalon/invites/look` takes no session and answers with the company's name and the inviter's, and nothing else: no address book, no id, no expiry. It is asked with the SHA-256 of the link's secret, which takes no invite, so opening a link never puts the secret on the wire before the person joins. Every link that can't be taken now gets the same empty 400. The company's name alone was public already (`/api/avalon/invites/app`); the inviter's is new, and only for a link that would let its holder read it by joining.

## Recovery codes

An owner-level person can keep one recovery code ([recoveryCodes.ts](../../apps/server/src/avalon/auth/recoveryCodes.ts)), stored as a SHA-256 hash. `POST /api/avalon/recovery/redeem` takes it with no session and mints no session itself: in one transaction it marks the code used and returns the one-time credential the person's usual sign-in spends, a pairing link with the standard grant for the owner (`createPairingLink`, as `t3 auth pairing create`) or a join link for a co-owner (`AvalonPeople.accept`). So the session that follows is an ordinary pairing, listed and revoked as any other.

- **Who.** Only an owner-level person makes one for themself, and the owner only from a session holding `access:write`, since the code is a credential for the standard grant. Lowering or removing a person deletes theirs (triggers on `avalon_people`), and a redeem checks the level again.
- **Refusals.** Wrong, used and unknown codes, and those of a lowered or removed person, get the same empty 400 from a read-only lookup by hash: a failure writes nothing and tells no one. There is no lock, since one would let anyone lock the owner out and 140 bits need none; behind the public address nginx slows too many tries from one address (`$avalon_sensitive`, 429). The route takes only a small JSON body, and from a browser only this server's own origin.
- **Replaced only once seen.** A current client asks with `untilSeen`: the new code waits in memory, and takes the old one's place when that client says it arrived (below). If the answer is lost, the old code still works.
- **Told.** A success tells every owner-level person still in the company in their own chat with the Team agent, as a newly linked device is; with no Team agent, the lead's owner chat, which only the owner reads.

## Shown once

A teammate's link, a coding agent key and a recovery code are shown a single time, so one whose answer was lost would stay live with nobody holding it. A client that asks with `untilSeen` gets one that lasts ten minutes (`AVALON_UNSEEN_MINUTES`) until it calls `avalon.people.received`, which gives it its full time. Only the session that made it can say so, the call never carries the secret, and saying it twice changes nothing. Making another key from the same session ends one that never arrived. A device link and the owner's pairing link already run out within ten minutes, so they don't wait.

On screen, every window that shows one closes by the same rule (`avalonShownOnceAsk`): it asks first unless the thing was copied, shared, saved or used.

## A device paired before key-bound pairing

A device paired before the host offered key-bound pairing holds a bearer session with a fixed 30 days, which doesn't renew. When it ends, the device pairs once more; that pairing is key-bound and renews while the device is in use. Nothing moves an old pairing over automatically.

These rules apply to session proof keys. The separate keys used for [phone-signed approvals](./specs/approvals.md) were retired.
