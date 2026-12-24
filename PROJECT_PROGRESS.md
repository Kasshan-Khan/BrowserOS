# BrowserOS — Project Progress

## Current Phase
**Phase 3: Feature-complete MVP — All core systems implemented**

---

## Completed Work

### Phase 0 — Architecture & Design ✅
- System architecture diagram
- Prisma schema design (Users, Sessions, VFS, Desktop, Windows, Audit)
- Folder structure definition
- State management design (Zustand slices)
- Realtime architecture (Socket.IO + Redis Pub/Sub)
- Security model (RBAC, CSRF, Argon2id, rate limiting, audit logs)
- API specification

### Phase 1 — Foundation ✅
- Git repository initialized
- .gitignore, README.md, PROJECT_PROGRESS.md
- Docker Compose (Postgres 16 + Redis 7)
- Next.js 15 (App Router) + TypeScript + TailwindCSS
- Prisma schema with full data model
- Environment configuration (.env.example)

### Phase 2 — Authentication ✅
- `POST /api/auth/signup` — Argon2id hashing, user creation, home dir bootstrap
- `POST /api/auth/login` — Timing-safe verification, session creation
- `POST /api/auth/logout` — Redis + DB session cleanup
- `GET /api/auth/me` — Session validation
- `POST /api/auth/reset-password` — Password reset: emailed through Brevo's HTTPS API (`BREVO_API_KEY`, no domain needed; Render free blocks SMTP), sent without delaying the response (no account enumeration by timing); only a SHA-256 hash of the token is stored; one open link per account, 1 hour, single use, all links and sessions revoked on reset; links never logged in production
- `GET/DELETE /api/auth/sessions` — List signed-in devices / sign out all others
- `DELETE /api/auth/sessions/:sessionId` — Sign out one device; its open tabs go to the login page at once
- `POST /api/auth/guest` — "Try it": a guest desktop with sample files for 24 hours (10 per address and day, 200 at a time)
- `POST /api/auth/guest/keep` — Turns the guest desktop into an account; files, windows and settings stay
- Guests have 3 MB for text (no uploads) and cannot use the web proxy, or send or receive friend requests; they are deleted at sign-out or by the clean-up
- `DELETE /api/auth/me` — Deletes the account and everything in it. Needs the password (guests have none); groups go to the member who has been there longest
- `POST /api/auth/change-password` — Needs the current password (attempts limited per user); signs out the other devices and voids open reset links
- HTTP-only secure cookies
- Redis sliding-window rate limiting on auth endpoints, keyed by an IP forged headers cannot change (Cloudflare's `CF-Connecting-IP` from Render's proxy only; IPv6 per /64)
- Audit logging on all auth events
- Sign-in, sign-up and reset pages: the system's sign-in screen, with a wallpaper and the time beside the form; passwords can be shown; errors are next to their field
- After signing in, only pages of this site are followed (`lib/safe-path.ts`): a link with another site in `?from=` leads to the desktop

### Phase 3 — Desktop Shell ✅
- Desktop component with wallpaper classes
- 4 wallpaper themes (Midnight, Aurora, Sunset, Ocean)
- Desktop icons with drag-and-drop positioning
- Right-click context menu (open apps, change wallpaper)
- Own picture as wallpaper (any picture in the user's files)
- Desktop layout persistence (server-synced, debounced), sent only when something changed
- The page contains the user's layout, windows and files (`lib/desktop-boot.ts`), so opening the desktop needs no API call
- Global keyboard shortcuts (Ctrl+E, Ctrl+, and those for windows), listed in Settings → Keyboard
- Launcher with every app and recent files; notification centre
- Installable as an app (manifest and icons)
- Files in `/home/Desktop` shown on the desktop; drag and drop between the desktop and File Explorer (folders, open folder, breadcrumbs) moves files; dropping computer files uploads them; right-click or Delete removes them
- Phones (< 768 px): full-screen apps, home-screen grid, taskbar Home button

### Phase 4 — Window Manager ✅
- `WindowManager` — renders all open windows
- `WindowFrame` — full drag, resize (8 handles), minimize, maximize, restore
- macOS-style traffic light buttons
- Z-index management (focus brings to front)
- Double-click titlebar to maximize/restore
- Window state persistence (server-synced, 2s debounce)
- Multiple instances support
- Snapping to halves and corners by dragging or with the keyboard, a window switcher, "show desktop"
- Opening a file focuses its existing window; the same file in a collab session gets its own window

### Phase 5 — Virtual File System ✅
- `POST /api/fs` — Create file/directory
- `GET /api/fs?parentId=` — List directory
- `GET /api/fs?q=` — Search files
- `GET /api/fs/:nodeId` — Read node
- `PATCH /api/fs/:nodeId` — Update content / rename
- `DELETE /api/fs/:nodeId` — Move to the owner's Trash
- `GET/DELETE /api/fs/trash` — List / empty the Trash
- `POST/DELETE /api/fs/trash/:nodeId` — Restore / delete forever
- `GET /api/fs/shared` — Files friends shared with the user
- `POST /api/fs/:nodeId/move` — Move node
- `POST /api/fs/:nodeId/copy` — Copy a file, or a folder with its contents (up to 200 items)
- `GET/POST/DELETE /api/fs/:nodeId/permissions` — See, give (friends only, view or edit) and take away access
- `POST /api/fs/upload` — Upload (10 MB): text into the database, other files into Supabase Storage (100 MB per user)
- `GET /api/fs/:nodeId/versions`, `GET/POST /api/fs/:nodeId/versions/:versionId` — Earlier contents: list, read, restore (30 per file, 2 MB each, 25 MB per user)
- `GET/POST /api/fs/:nodeId/comments`, `PATCH/DELETE …/comments/:commentId` — Comments on documents
- `GET /api/fs/files?folderId=` — The text files of a folder and its subfolders, for running programs (200 files, 3 MB)
- `GET /api/fs/recent` — The files that changed last
- `GET /api/fs/usage` — Space used and the largest files
- `GET /api/fs/zip?ids=` — Files and folders as one zip file
- `GET /api/fs/:nodeId/download` — File bytes after a permission check; only images, PDF, audio, video and plain text inline, everything else as a download; no scripts (CSP)
- Times in raw SQL go through `sqlTime()` (`lib/db.ts`), so they are right whatever time zone the database is set to
- Self-referential tree in PostgreSQL
- Soft delete with `deletedAt` timestamp: everything deleted together is one Trash item and is restored together; removed for good after 30 days, stored objects included (cleanup every 6 hours, one server at a time)
- Sharing a folder shares everything in it; what others add belongs to the folder's owner and uses their space; paths of other people's folders are never revealed
- Home directory bootstrap on signup
- Audit logging on all FS operations
- Delete, rename and move find a folder's contents through `parentId`, never by path (paths repeat across users); name clashes and moving a folder into itself are refused with clear messages (409/400)
- `npm run repair:vfs` — one-time repair of the damage done by the earlier path-based code (preview by default, `-- --apply` to change)

### Phase 6 — Applications ✅
- **File Explorer** — Grid/list view, breadcrumb navigation, create/rename/delete, context menu, drag and drop, copy and paste, keyboard control, sorting, uploads, zip downloads, live refresh, Share… dialog, "Shared with me"
- **Trash** — Restore, Delete forever, Empty Trash, days left for each item
- **File Viewer** — Uploaded images (previous/next, zoom), PDFs, audio and video (opened from files; hidden from the app list)
- **Sheets** — Spreadsheets in `.csv` files: formulas, fill down, sorting, undo, charts
- **Paint** — Vector drawings (`.bdraw`): pen, shapes, arrows, text, undo, PNG export
- **Calendar** — Month view, repeating events and reminders in an `.ics` file; reminders show while the desktop is open
- **Terminal** — Shell on the VFS with pipes, redirects, `&&`/`||`, wildcards, Tab completion, history and Ctrl+C; runs programs (`python`, `node`)
- **Documents** — Tiptap editor on a Yjs document: formatting, tables, checklists, live cursors, comments, version history, export and print
- **Code** — CodeMirror editor with a file tree; runs Python (Pyodide) and JavaScript/TypeScript in the browser, previews web pages
- **Text Editor** — Line numbers, auto-save (1.5s debounce), Ctrl+S, Save As, dirty indicator, view-only mode for shared files, version history
- **Text Editor previews** — Markdown side by side, line wrap
- **Notes** — Sidebar note list, auto-title from content; every note is a file
- **Calculator** — Whole expressions with brackets, powers and roots, by keyboard or buttons, with history
- **Settings** — Wallpaper picker, taskbar pin/unpin, keyboard shortcuts, storage, display name, security (signed-in devices, change password), about section
- Plugin architecture via `AppRegistry` — apps are dynamically registerable

### Phase 7 — Realtime ✅
- Socket.IO server with Redis adapter for horizontal scaling
- Cookie-based socket authentication
- Personal rooms: `desktop:{userId}`, `fs:{userId}`, `notify:{userId}`
- Desktop events: wallpaper change, layout update → synced across tabs/devices
- FS events: node created/updated/deleted/moved → synced in real-time to everyone with access; sharing changes → `fs:shared`, `fs:shares_changed`
- `useSocket` hook — auto-connects on authentication, handles all events
- Reconnection never gives up: exponential backoff (1s → 30s, randomised), immediate retry on `online` / tab visible, "Reconnecting…" indicator after 2s offline
- `lib/client/desktop-sync.ts` — saves windows and layout after a change, and never what just arrived from another tab
- Group chats: only members receive messages, also after a reconnect; only friends can be added; unsent text is kept; the owner adds and removes people, members can leave
- Deleting a message removes it for everyone, and takes the file sent with it away from the others; ending a friendship keeps the messages, and stops messages and calls at once
- Calls: `call:handled` stops the ringing on a person's other devices; closing the call window hangs up; unanswered calls end after 45 seconds
- AirDrop: a transfer is claimed before the file is copied, so accepting twice makes one copy; files that wait are shown at the next visit
- Collab Editor on a Yjs CRDT: small updates per edit, simultaneous edits merge; per-session update log in Redis (compacted), late joiners get the merged document, offline edits resync on reconnect
- Collab saving: any session member saves via `PUT /api/social/collab`, which writes the server's merged document to the owner's file (owner can be offline; invitees get no direct file access)
- Documents sync over `doc:*` events: edits go to a Redis list first and are merged into the file every few seconds; access changes apply to open documents at once; unsaved edits are written when the server stops
- Collab sessions indexed per user in Redis (`collab:user:{id}:sessions`) instead of scanning all keys with `KEYS`

### Phase 8 — Search ✅
- `GET /api/search` — Unified search endpoint (files)
- `GlobalSearch` overlay — Ctrl/Cmd+Space to open
- Instant app search (local registry)
- Async file search with debounce (150ms), by name and inside files, with the matching line
- Settings pages and sums (`15% of 80`)
- Keyboard navigation (↑↓ to navigate, Enter to open, Esc to close)

### Phase 9 — Security ✅
- Argon2id password hashing (65536 MB, 3 iterations, 4 parallelism)
- HTTP-only, SameSite=lax, Secure cookies
- Redis sliding-window rate limiting on auth endpoints, keyed by an IP forged headers cannot change (Cloudflare's `CF-Connecting-IP` from Render's proxy only; IPv6 per /64)
- Zod validation on all API inputs
- RBAC on all VFS operations (OWNER/EDITOR/VIEWER), inherited from parent folders
- Files sent in chats are stored and shared only after the friendship or group membership is checked
- CSRF protection: middleware rejects cross-origin POST/PUT/PATCH/DELETE on `/api/*` (Origin / Sec-Fetch-Site check)
- Sliding sessions: Redis TTL, DB `expiresAt` and cookie are extended on activity; DB fallback when Redis loses a session (HTTP and Socket.IO)
- Cached sessions re-checked against the database every 5 minutes: deleted sessions and deactivated users are signed out, and their open sockets disconnected
- Expired-session redirect loop fixed (`/login?session_expired=1` clears the stale cookie)
- Browser proxy: login required, internal/private addresses blocked on every redirect hop (SSRF), proxied pages sandboxed (`CSP: sandbox`), upstream headers allowlisted
- Users' programs run in a hidden frame with an opaque origin and a worker inside it: no session, no API and no network except the Python download (CSP). Web previews also get an opaque origin, but may load things from the web, like any page
- Socket.IO authorization: origin check on connect, group/collab room membership checks, call signaling only between friends or group members, sender IDs set by the server
- Socket handlers registered before async setup (no lost events after connect) and crash-safe (errors logged, never unhandled)
- Audit log on all auth, FS, desktop events
- `server-only` markers on all server modules
- CSP + security headers in next.config.mjs (plain JavaScript, so that starting the server needs no TypeScript compiler)
- Timing-safe login (constant-time even for missing users)
- `GET/DELETE /api/admin/audit` — Admin-only audit log access
- Dependencies kept free of known vulnerabilities (`npm audit`: 0); patched transitive versions pinned with `overrides`
- Deploys apply versioned migrations (`prisma migrate deploy`) instead of `db push`; `GET /api/health` reports database and Redis status
- CI on GitHub Actions: typecheck, unit tests, migrations checked against `schema.prisma` on a fresh Postgres, production build, end-to-end and browser UI suites against the built app
- Prisma config moved to `prisma.config.ts` (`package.json#prisma` is deprecated and removed in Prisma 7)

---

## Next Tasks

- [x] Email service integration (password-reset emails through Brevo)
- [x] File upload support (Supabase Storage for binary files)
- [x] Drag-and-drop between File Explorer and desktop
- [x] Phone layout
- [x] End-to-end tests: `npm run test:e2e` (HTTP and Socket.IO, 285 checks, runs in CI with a Supabase Storage stand-in)
- [x] Browser UI tests: `npm run test:ui` (Playwright in Chromium: auth, windows, File Explorer, drag and drop, Trash, sharing, documents, Sheets, Paint, Calendar, Notes, Messenger, calls, AirDrop, Browser, search, Code app and Terminal, guest desktops, Settings, phone layout; runs in CI)
- [x] Load test: `npm run test:load` (one server on a laptop: 1,000 active users work well, the limit is between 1,250 and 1,750 and is the processor; guide and recorded evidence in `tests/load`; not run in CI)
- [x] Documents with comments, version history, the Code app, a real Terminal, guest desktops
- [x] Faster start, desktop and file actions; Sheets, Paint, Calendar, notifications, search inside files, window snapping
- [ ] Unread counts for group messages sent while away (needs a migration)
- [ ] AI assistant (planned)
- [x] Trash with restore, file sharing between friends, Security page in Settings
- [ ] Unit tests for VFS logic and auth (security guards, collab merge logic, window store, VFS repair, access and Trash rules, version rules, documents, Terminal commands, program runner, upload rules and email settings are covered: `npm test`)
- [ ] Docker production image

---

## Known Issues

- Docker Desktop has an I/O error on this machine — restart Docker Desktop to fix
- Python needs a recent browser for `input()` (JavaScript Promise Integration: Chrome and Edge 137 or later). Tested in Chrome and Edge only, not in Firefox or Safari
- argon2 native bindings require `npm install --ignore-scripts=false` in a clean environment
- Free Supabase projects pause after a week without activity and deploys then fail with `P1001`; keep an uptime monitor on `/api/health`
- Render has no IPv6: `DATABASE_URL` must use the Supabase Session pooler, not the direct `db.<ref>.supabase.co` host

---

## Architectural Decisions

### ADR-001: Session-based Auth over JWT
**Decision:** Redis-backed server sessions with HTTP-only cookies.
**Rationale:** SaaS products need reliable session revocation. JWTs can't be invalidated without a blocklist.

### ADR-002: VFS as PostgreSQL rows
**Decision:** Virtual filesystem as `fs_nodes` table with self-referential `parent_id`.
**Rationale:** Complex queries, transactional consistency, row-level RBAC.

### ADR-003: Plugin Architecture for Applications
**Decision:** `AppRegistry` singleton — apps register themselves at startup.
**Rationale:** New apps without modifying core. Each app is self-contained with metadata.

### ADR-004: Zustand with Immer middleware
**Decision:** Zustand slices with Immer for immutable state updates.
**Rationale:** Lower boilerplate than Redux, simple mental model, easy to test.

### ADR-005: Socket.IO + Redis adapter
**Decision:** Socket.IO over raw WebSockets, with Redis Pub/Sub for horizontal scaling.
**Rationale:** Built-in reconnection, room management, scales across multiple server instances.

### ADR-006: server-only module isolation
**Decision:** Mark all server modules with `import 'server-only'` and isolate constants.
**Rationale:** Prevents native Node.js modules (ioredis, argon2) from being bundled client-side.

### ADR-007: Yjs CRDT for collaborative editing
**Decision:** Collab Editor syncs Yjs updates; the server stores them as a list in Redis instead of one in-memory document.
**Rationale:** Sending the whole text on every keystroke lost concurrent edits (last write won). CRDT updates merge in any order, and keeping the log in Redis works across multiple server instances.

### ADR-008: Origin-header CSRF defense
**Decision:** Middleware checks `Origin` / `Sec-Fetch-Site` on state-changing API calls instead of CSRF tokens.
**Rationale:** Same protection with SameSite=Lax cookies, no client changes, and nothing to store per session.

### ADR-009: Versioned migrations on deploy
**Decision:** Render runs `prisma migrate deploy` with the SQL files in `prisma/migrations`, not `prisma db push`.
**Rationale:** `db push` changes the production schema directly from `schema.prisma`, with no reviewed SQL and no history, and can drop data. Migrations are reviewed and committed, and are applied in order exactly once.

### ADR-010: Folder contents by parentId, not path
**Decision:** Delete, rename and move walk the tree through `parentId`; the stored `path` is only a denormalized copy for display and search, rewritten from the tree.
**Rationale:** Every user has the same folder paths (`/home/Documents`, …), so matching contents by path prefix reached other users' files. `parentId` is per node and cannot collide.

### ADR-011: Uploaded files in Supabase Storage, served through the app
**Decision:** Non-text uploads go to a private Supabase Storage bucket (REST API, secret key on the server); browsers download through `/api/fs/:id/download`. Text uploads stay in `fs_nodes.content`.
**Rationale:** Keeps the 500 MB database small and text files editable, while every download is permission-checked and served with safe headers; no storage keys or public URLs reach the browser.

### ADR-012: Access follows the folder tree
**Decision:** A user's level on an item is the highest one found on it or any folder above it; owning a folder means owning what is inside. Moving between two people's files is a copy.
**Rationale:** Sharing a folder is one row however much it holds, and new files in it are shared without extra writes. Copying keeps every file under one owner, whose space it uses.

### ADR-013: Trash as batches of soft-deleted rows
**Decision:** Everything removed by one delete gets the same `deletedAt`; the Trash shows the top item and restores or removes the whole batch. After 30 days stored objects are deleted first, then the rows.
**Rationale:** No extra table, and a file deleted earlier on its own does not come back with its folder. If storage fails, the rows stay and the next cleanup tries again.

### ADR-014: Documents as Yjs state in the file
**Decision:** A document's file holds its whole Yjs state plus the plain text. Edits go to a Redis list and are merged into the file in the background.
**Rationale:** Merging the same edits twice, or in another order, gives the same document, so saving is safe to repeat and needs no single owner. The plain text keeps the Terminal and previews simple.

### ADR-015: Programs run in the browser, not on the server
**Decision:** Python (Pyodide) and JavaScript run in a worker inside an opaque-origin frame. Python is loaded from the jsDelivr CDN.
**Rationale:** Running strangers' code on the server needs strong isolation and processor time the free plan does not have. In the browser each person uses their own computer and can reach only their own files.

### ADR-016: Guests are ordinary users with an end date
**Decision:** "Try it" creates a normal user row with `guestUntil`; keeping the desktop clears it.
**Rationale:** Every app works without special cases, and keeping the desktop moves nothing. The few actions that reach other people or websites are refused for guests on the server.

### ADR-017: The desktop's data comes with the page
**Decision:** `/desktop` reads the layout, windows and desktop files on the server and puts them into the page. The browser saves changes only, never what it just received.
**Rationale:** Eight API calls per opened desktop, each with its own session check, were most of the waiting time. Saving received values again made open tabs write to each other without end, which filled the audit log.

### ADR-018: File actions as single SQL statements
**Decision:** Creating, moving, copying and renaming check access and change the tree in one or two recursive statements (`lib/vfs/tree.ts`), instead of one query per step.
**Rationale:** The database is a network round trip away, so the number of trips decides how long an action takes.

### ADR-019: The server is bundled when building
**Decision:** `npm run build` also bundles `server.ts` into `dist/server.js` with esbuild, and static files are compressed once, at build time.
**Rationale:** Compiling TypeScript at every start took seconds and twice the memory, which matters on a server with a tenth of a core that sleeps when idle.

### ADR-020: Apps save ordinary files
**Decision:** Sheets use `.csv`, the Calendar `.ics`, notes are text files.
**Rationale:** Search, sharing, versions, the Terminal and downloads work for them without special cases, and people can take their data elsewhere.

---

## Commit History

- `chore: initial project setup` — Foundation, Docker, schema, env
- `feat: complete MVP implementation` — All phases 1–9

## Route Map

| Method | Route | Description |
|--------|-------|-------------|
| POST | /api/auth/signup | Register |
| POST | /api/auth/login | Login |
| POST | /api/auth/logout | Logout |
| GET | /api/auth/me | Current user |
| PATCH/DELETE | /api/auth/me | Change the display name / delete the account |
| POST | /api/auth/reset-password | Request/complete reset |
| GET/DELETE | /api/auth/sessions | List devices / sign out the others |
| DELETE | /api/auth/sessions/[sessionId] | Sign out one device |
| POST | /api/auth/change-password | Change password |
| POST | /api/auth/guest | Start a guest desktop |
| POST | /api/auth/guest/keep | Turn it into an account |
| GET/PUT | /api/desktop/layout | Desktop layout |
| GET/PUT/DELETE | /api/desktop/windows | Window states |
| GET/POST | /api/fs | List/create nodes |
| GET/PATCH/DELETE | /api/fs/[nodeId] | Node operations |
| POST | /api/fs/[nodeId]/move | Move node |
| POST | /api/fs/[nodeId]/copy | Copy node |
| GET/DELETE | /api/fs/trash | List / empty the Trash |
| POST/DELETE | /api/fs/trash/[nodeId] | Restore / delete forever |
| GET | /api/fs/shared | Shared with me |
| GET/POST/DELETE | /api/fs/[nodeId]/permissions | RBAC |
| GET | /api/fs/[nodeId]/versions | Earlier versions |
| GET/POST | /api/fs/[nodeId]/versions/[versionId] | Read / restore one |
| GET/POST | /api/fs/[nodeId]/comments | Document comments |
| PATCH/DELETE | /api/fs/[nodeId]/comments/[commentId] | Resolve / delete one |
| GET | /api/fs/files | Text files of a folder, for programs |
| GET | /api/fs/recent | Files that changed last (`?limit=`, up to 200) |
| GET | /api/fs/usage | Space used, largest files |
| GET | /api/fs/zip | Files and folders as a zip |
| GET | /api/social/waiting | Unread messages, friend requests and files to accept |
| DELETE | /api/social/messages?id= | Delete an own message for everyone |
| DELETE | /api/social/friends?id= | End a friendship, or take back a request |
| GET | /api/search | Unified search |
| GET | /api/admin/audit | Audit logs (admin) |
| GET | /api/health | Database + Redis status (public) |
