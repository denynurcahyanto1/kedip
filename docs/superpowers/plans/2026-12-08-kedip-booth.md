# Kedip Booth Couple Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Let two linked Kedip accounts join a private room, video chat P2P, and capture a temporary four-frame couple strip in sync.

**Architecture:** Add server-validated Supabase room RPCs and private Realtime authorization, then use Supabase Broadcast/Presence only for signaling and a WebRTC peer connection for media and sync messages. Capture and compose both video feeds locally in each browser; add a booth page and a dashboard entry point.

**Tech Stack:** Existing Vite multi-page app, vanilla JavaScript, Supabase JS v2, PostgreSQL/Supabase Realtime, native WebRTC and Canvas APIs, Node `node:test`. No new package dependencies.

**Spec:** `docs/superpowers/specs/2026-12-08-kedip-booth-design.md`

**Execution:** Native implementation in this session, then one whole-branch review.

## Global Constraints

- Rooms are for exactly the two members of one linked pair, with one active room per pair and a 10-minute lifetime.
- Room codes are 8 uppercase hexadecimal characters; code validation is not a substitute for checking pair membership.
- A room moves through `waiting`, `connecting`, `active`, `closed`, and `expired`; initial connection timeout is 30 seconds and ICE restart is attempted for 20 seconds.
- WebRTC carries audio/video P2P. Supabase Realtime carries only private signaling and presence; media and captured images are never uploaded.
- The alpha uses STUN only. A managed TURN service is required before a wider release; never expose permanent TURN credentials or Supabase service-role keys in browser code.
- After one 3-2-1 countdown, capture four paired frames at 2-second intervals; measured capture-time difference must be at most 300 ms.
- Target current Chrome, Edge, Firefox, desktop Safari, Android Chrome, and iOS Safari. Camera and microphone permission must follow an explicit user action.
- Editor, gallery, Storage upload, downloads, watermark, payments, and solo mode are out of scope.
- Implement in a new worktree based on the merged `origin/main`; preserve the existing dirty root checkout and never read or expose `.env`.

## Review Focus

- A copied booth link opened before login must preserve its code through auth without allowing an external `next` redirect. **Test:** `auth-navigation.test.js` accepts only the booth route and its validated room code.
- An unrelated account, invalid/expired code, or a third participant must not gain room or channel access. **Test:** `booth-migration.test.js`; verify with two linked test accounts and one unrelated account after applying the migration.
- Rejoining must work for either member of the same pair without creating a second room. **Test:** migration/RPC tests cover concurrent create, valid rejoin, closed, and expired rooms.
- Missing/denied camera or microphone permission must not start a countdown and must leave the room recoverable. **Test:** `booth-media.test.js` covers denied permission, missing devices, unsupported API, and track cleanup.
- Clock offset, network delay, and disconnects must not produce a false successful capture. **Test:** `booth-capture.test.js` covers offset samples and the exact four-shot schedule; two-browser validation measures actual capture timestamps.

---

## File Map

- Create `supabase/migrations/202612080001_booth_rooms.sql` for room data, authenticated RPCs, and private Realtime policies.
- Create `src/booth-service.js` for typed-by-contract RPC wrappers and `tests/booth-service.test.js` for their behavior.
- Create `src/booth-session.js` for private channel signaling, WebRTC setup, connection state, and sync DataChannel; add `tests/booth-session.test.js`.
- Create `src/booth-media.js` for explicit camera/microphone acquisition, user-facing permission errors, and track cleanup; add `tests/booth-media.test.js`.
- Create `src/booth-capture.js` for clock offset estimation, scheduled capture, and local composite frames; add `tests/booth-capture.test.js`.
- Create `booth.html` and `src/booth-main.js` for the room/join, permissions, video, countdown, and temporary strip flow.
- Modify `dashboard.html`, `src/dashboard-main.js`, and `src/styles.css` to expose room creation only after partner linking and show the invite/share flow.
- Modify `src/auth-main.js` and `src/auth-navigation.js` to safely return a logged-in user to a validated booth link.
- Modify `vite.config.js` to include the new page and `docs/supabase-auth-setup.md` with migration and Realtime settings.
- Add `tests/booth-page.test.js` and focused dashboard/auth assertions to existing test files.

## Task 1: Secure Room Data and Realtime Authorization

**Files:**
- Create: `supabase/migrations/202612080001_booth_rooms.sql`
- Create: `tests/booth-migration.test.js`
- Modify: `docs/supabase-auth-setup.md`

**Interfaces:**
- `create_booth_room()` returns `{ roomId, code, expiresAt, state, createdBy, partnerId }`.
- `join_booth_room(p_code text)` returns the same room shape only to one of the linked pair members.
- `set_booth_room_state(p_room_id uuid, p_state text)` allows only `waiting -> connecting -> active` and `active -> connecting` transitions for pair members; `closed` is terminal and expiry is enforced from `expires_at`.
- `close_booth_room(p_room_id uuid)` closes a room for either pair member.
- `can_access_booth_room_topic(p_topic text)` is a pinned-search-path security-definer helper used by private Realtime RLS policies.
- Realtime topic is `booth:<roomId>`; the client uses only Broadcast and Presence. Disable Realtime “Allow public access” in the Supabase project settings.
- Generate 8-character codes with a cryptographically random server-side source, validate with `^[A-F0-9]{8}$`, and retry on collision.

- [ ] **Step 1: Write failing migration tests**

Add tests proving the migration:
- Enables RLS and revokes direct `anon`/`authenticated` access to booth tables.
- Exposes only authenticated RPC execution and checks `auth.uid()` against `partner_pair_members`.
- Enforces the 10-minute expiry, one open room per pair, and allowed room states.
- Adds `SELECT` and `INSERT` policies for private `realtime.messages` topics that validate pair membership, room state, and extension type without attempting to change `realtime.messages` RLS.

- [ ] **Step 2: Run the focused tests**

Run: `node --test tests/booth-migration.test.js`
Expected: FAIL because the migration and tests do not exist yet.

- [ ] **Step 3: Implement the migration**

Create `booth_rooms` with a unique room code, pair/creator references, state, timestamps, and a partial unique index for nonterminal rooms. Implement authenticated-only, security-definer RPCs with pinned empty `search_path`, code validation, lazy expiry, one-room reuse, and room membership checks. Add the private-channel helper and read/write policies for Broadcast/Presence. Do not alter ownership or RLS settings on `realtime.messages`.

- [ ] **Step 4: Add deployment instructions and verify**

Document how to apply the migration and disable Realtime “Allow public access”; explain that STUN-only may fail on restrictive networks and TURN is needed before wider release.

Run: `node --test tests/booth-migration.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

Commit as `feat: add secure couple booth rooms`.

## Task 2: Room Service and WebRTC Session

**Files:**
- Create: `src/booth-service.js`
- Create: `src/booth-session.js`
- Create: `tests/booth-service.test.js`
- Create: `tests/booth-session.test.js`

**Interfaces:**
- `createBoothRoom(client)`, `joinBoothRoom(client, code)`, `setBoothRoomState(client, roomId, state)`, and `closeBoothRoom(client, roomId)` throw Supabase errors and return RPC data.
- `normalizeBoothRoomCode(code)` trims and uppercases input, then accepts only 8 hexadecimal characters.
- `createBoothSession({ client, room, userId, localStream, onRemoteStream, onDataMessage, onState })` returns `{ sendData(message), close() }`.
- The room creator is the sole offerer. Signaling events are `offer`, `answer`, and `candidate`; the room topic is private and the sync DataChannel is named `kedip-booth-sync`.

- [ ] **Step 1: Write failing service and session tests**

Test RPC names/arguments, backend error propagation, private channel configuration, offerer selection, SDP/ICE event forwarding, channel failure, close/unsubscribe, and rejection of signals from an unexpected user.

- [ ] **Step 2: Run focused tests**

Run: `node --test tests/booth-service.test.js tests/booth-session.test.js`
Expected: FAIL because the modules do not exist yet.

- [ ] **Step 3: Implement service and session modules**

Use the existing Supabase v2 client. Join private Realtime using `{ config: { private: true } }`; use Presence to detect the peer and Broadcast for SDP/ICE. Add local tracks to `RTCPeerConnection`, expose the remote stream, and create the sync DataChannel from the creator side. Apply the 30-second initial connection timeout and 20-second ICE restart window. Surface errors to callbacks; do not silently mark failed connections successful.

- [ ] **Step 4: Run focused tests**

Run: `node --test tests/booth-service.test.js tests/booth-session.test.js`
Expected: PASS, including cleanup after signaling or peer-connection errors.

- [ ] **Step 5: Commit**

Commit as `feat: connect booth peers over private realtime`.

## Task 3: Camera Lifecycle and Synchronized Capture

**Files:**
- Create: `src/booth-media.js`
- Create: `src/booth-capture.js`
- Create: `tests/booth-media.test.js`
- Create: `tests/booth-capture.test.js`

**Interfaces:**
- `requestBoothMedia(mediaDevices = navigator.mediaDevices)` resolves with a local `MediaStream` only after a user action.
- `stopBoothMedia(stream)` stops every track.
- `getBoothMediaErrorMessage(error)` maps denied permission, missing device, and unsupported API to actionable Indonesian messages.
- `calculateClockOffset(samples)` accepts `{ t0, t1, t2, t3 }` ping/pong samples and returns the median estimated peer offset.
- `createShotSchedule(startAtMs, count = 4, spacingMs = 2000)` returns four target times.
- `calculateCaptureSkewMs(localCapturedAtMs, peerCapturedAtMs, peerOffsetMs)` returns the absolute capture-time difference on one clock.
- `captureCompositeFrame(localVideo, remoteVideo, { width, height })` resolves with `{ blob, capturedAtMs }` from both video feeds and rejects if either feed is not ready.

- [ ] **Step 1: Write failing helper tests**

Cover permission denial/no-device/unsupported browser, stopping all tracks, clock offsets with variable RTT, exact four-shot spacing, capture-skew boundary values of 299 ms and 301 ms, captured timestamps, and composite capture failing when either video is unavailable.

- [ ] **Step 2: Run focused tests**

Run: `node --test tests/booth-media.test.js tests/booth-capture.test.js`
Expected: FAIL because helper modules do not exist yet.

- [ ] **Step 3: Implement media and capture helpers**

Use `getUserMedia({ video: true, audio: true })` only from the explicit consent action. Estimate clock offset from several DataChannel ping/pong samples, choose low-RTT samples, schedule a 3-2-1 start followed by four shots at 2-second intervals, and use video-frame callbacks with a requestAnimationFrame fallback. Use `stun:stun.l.google.com:19302` for alpha ICE discovery; do not add TURN credentials. Compose local and remote frames on a browser canvas; keep only `Blob` objects in page memory. Exchange each frame's capture timestamp over the DataChannel; if any corrected pair differs by more than 300 ms, do not mark the strip synchronized and offer a retry.

- [ ] **Step 4: Run focused tests**

Run: `node --test tests/booth-media.test.js tests/booth-capture.test.js`
Expected: PASS, with no network or Storage calls from capture helpers.

- [ ] **Step 5: Commit**

Commit as `feat: synchronize local booth captures`.

## Task 4: Booth Page, Dashboard Entry, and End-to-End Validation

**Files:**
- Create: `booth.html`
- Create: `src/booth-main.js`
- Create: `tests/booth-page.test.js`
- Modify: `dashboard.html`
- Modify: `src/dashboard-main.js`
- Modify: `src/styles.css`
- Modify: `src/auth-main.js`
- Modify: `src/auth-navigation.js`
- Modify: `tests/auth-navigation.test.js`
- Modify: `tests/partner-dashboard.test.js`
- Modify: `vite.config.js`
- Modify: `docs/supabase-auth-setup.md`

**Interfaces:**
- Dashboard exposes “Mulai bilik” only when `getPartnerDashboard()` returns a linked partner. It creates/reuses a room, then navigates to `/booth.html?code=<room-code>`.
- Booth page can create a room or join from a code/link. It preserves room state when auth is required, then returns only to a validated `/booth.html` route; all other `next` values fall back to `/dashboard.html`.
- `getAuthNavigation(session, redirecting, next)` returns `/booth.html?code=<validated-code>` only for that same-origin route; otherwise an authenticated user goes to `/dashboard.html`.
- `src/booth-main.js` coordinates the service, media, session, and capture interfaces from Tasks 1–3.

- [ ] **Step 1: Write failing page, dashboard, and redirect tests**

Test the booth build entry, camera/microphone consent controls, both video regions, status/countdown and four-frame preview, linked-only dashboard action, and safe auth return behavior for valid, malformed, and external `next` values.

- [ ] **Step 2: Run focused tests**

Run: `node --test tests/booth-page.test.js tests/auth-navigation.test.js tests/partner-dashboard.test.js`
Expected: FAIL because the booth page and entry flow are not implemented.

- [ ] **Step 3: Implement the page and entry flow**

Add `booth.html` to Vite’s multi-page inputs. Add a linked-only dashboard CTA, code/link sharing and manual join, explicit camera/microphone consent, local/remote preview, muted/unmuted control, countdown, temporary four-frame strip preview, retry/close states, and track/channel cleanup on exit. Keep mobile controls touch-friendly and both videos inline on mobile Safari. Show the strip as synchronized only when all four corrected timestamp pairs are within 300 ms; otherwise offer a retry. Preserve a valid room link across auth without allowing open redirects. Do not upload or persist media.

- [ ] **Step 4: Run focused and full verification**

Run: `node --test tests/booth-page.test.js tests/auth-navigation.test.js tests/partner-dashboard.test.js`
Expected: PASS.

Run: `npm test`
Expected: all tests pass.

Run: `npm run build`
Expected: Vite emits `dist/booth.html` alongside the existing pages.

- [ ] **Step 5: Validate with two linked accounts**

Apply the documented migration and Realtime setting in Supabase, then test in two authenticated browsers:
- Creator creates a room; linked partner joins by shared link and by typed code.
- An unrelated account, invalid code, and expired room are rejected.
- Denied/missing camera permissions do not start a countdown; permission retry works.
- Both streams connect P2P, disconnection retry/cleanup works, and four composite frames are produced.
- Compare actual capture timestamps on both devices; each paired shot must differ by no more than 300 ms.
- Confirm no media/image request is sent to Supabase Storage or another upload endpoint.

- [ ] **Step 6: Commit**

Commit as `feat: add synchronized couple booth`.
