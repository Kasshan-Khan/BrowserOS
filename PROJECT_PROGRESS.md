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
- `GET/DELETE /api/auth/sessions` — Multi-device session management
- HTTP-only secure cookies
- Redis sliding-window rate limiting on auth endpoints, keyed by an IP forged headers cannot change (Cloudflare's `CF-Connecting-IP` from Render's proxy only; IPv6 per /64)
- Audit logging on all auth events
- Login page, Signup page, Reset password page (all with Suspense)

### Phase 3 — Desktop Shell ✅
- Desktop component with wallpaper classes
- 4 wallpaper themes (Midnight, Aurora, Sunset, Ocean)
- Desktop icons with drag-and-drop positioning
- Right-click context menu (open apps, change wallpaper)
- Desktop layout persistence (server-synced, debounced)
- Global keyboard shortcuts (Ctrl+E, Ctrl+T, Ctrl+,)
- Files in `/home/Desktop` shown on the desktop; drag and drop between the desktop and File Explorer (folders, open folder, breadcrumbs) moves files; dropping computer files uploads them
- Phones (< 768 px): full-screen apps, home-screen grid, taskbar Home button

### Phase 4 — Window Manager ✅
- `WindowManager` — renders all open windows
- `WindowFrame` — full drag, resize (8 handles), minimize, maximize, restore
- macOS-style traffic light buttons
- Z-index management (focus brings to front)
- Double-click titlebar to maximize/restore
- Window state persistence (server-synced, 2s debounce)
- Multiple instances support
- Opening a file focuses its existing window; the same file in a collab session gets its own window

### Phase 5 — Virtual File System ✅
- `POST /api/fs` — Create file/directory
- `GET /api/fs?parentId=` — List directory
- `GET /api/fs?q=` — Search files
- `GET /api/fs/:nodeId` — Read node
- `PATCH /api/fs/:nodeId` — Update content / rename
- `DELETE /api/fs/:nodeId` — Soft delete
- `POST /api/fs/:nodeId/move` — Move node
- `POST /api/fs/:nodeId/copy` — Copy node
- `GET/POST/DELETE /api/fs/:nodeId/permissions` — RBAC management
- `POST /api/fs/upload` — Upload (10 MB): text into the database, other files into Supabase Storage (100 MB per user)
- `GET /api/fs/:nodeId/download` — File bytes after a permission check; only images, PDF, audio, video and plain text inline, everything else as a download; no scripts (CSP)
- Self-referential tree in PostgreSQL
- Soft delete with `deletedAt` timestamp
- Home directory bootstrap on signup
- Audit logging on all FS operations
- Delete, rename and move find a folder's contents through `parentId`, never by path (paths repeat across users); name clashes and moving a folder into itself are refused with clear messages (409/400)
- `npm run repair:vfs` — one-time repair of the damage done by the earlier path-based code (preview by default, `-- --apply` to change)

### Phase 6 — Applications ✅
- **File Explorer** — Grid/list view, breadcrumb navigation, create/rename/delete, context menu, drag and drop, uploads, live refresh
- **File Viewer** — Uploaded images, PDFs, audio and video (opened from files; hidden from the app list)
- **Terminal** — Full VFS-backed shell: pwd, ls, cd, mkdir, touch, rm, cat, mv, cp, clear, history
- **Text Editor** — Line numbers, auto-save (1.5s debounce), Ctrl+S, Save As, dirty indicator
- **Notes** — Sidebar note list, rich text editing, auto-title from content
- **Calculator** — Full arithmetic with operator chaining and history
- **Settings** — Wallpaper picker, taskbar pin/unpin, account info, about section
- Plugin architecture via `AppRegistry` — apps are dynamically registerable

### Phase 7 — Realtime ✅
- Socket.IO server with Redis adapter for horizontal scaling
- Cookie-based socket authentication
- Personal rooms: `desktop:{userId}`, `fs:{userId}`, `notify:{userId}`
- Desktop events: wallpaper change, layout update → synced across tabs/devices
- FS events: node created/updated/deleted/moved → synced in real-time
- `useSocket` hook — auto-connects on authentication, handles all events
- Reconnection never gives up: exponential backoff (1s → 30s, randomised), immediate retry on `online` / tab visible, "Reconnecting…" indicator after 2s offline
- `useWindowPersistence` — debounced window state sync
- `useDesktopLayoutPersistence` — debounced layout sync
- Collab Editor on a Yjs CRDT: small updates per edit, simultaneous edits merge; per-session update log in Redis (compacted), late joiners get the merged document, offline edits resync on reconnect
- Collab saving: any session member saves via `PUT /api/social/collab`, which writes the server's merged document to the owner's file (owner can be offline; invitees get no direct file access)
- Collab sessions indexed per user in Redis (`collab:user:{id}:sessions`) instead of scanning all keys with `KEYS`

### Phase 8 — Search ✅
- `GET /api/search` — Unified search endpoint (files)
- `GlobalSearch` overlay — Ctrl/Cmd+Space to open
- Instant app search (local registry)
- Async file search with debounce (150ms)
- Keyboard navigation (↑↓ to navigate, Enter to open, Esc to close)

### Phase 9 — Security ✅
- Argon2id password hashing (65536 MB, 3 iterations, 4 parallelism)
- HTTP-only, SameSite=lax, Secure cookies
- Redis sliding-window rate limiting on auth endpoints, keyed by an IP forged headers cannot change (Cloudflare's `CF-Connecting-IP` from Render's proxy only; IPv6 per /64)
- Zod validation on all API inputs
- RBAC on all VFS operations (OWNER/EDITOR/VIEWER)
- CSRF protection: middleware rejects cross-origin POST/PUT/PATCH/DELETE on `/api/*` (Origin / Sec-Fetch-Site check)
- Sliding sessions: Redis TTL, DB `expiresAt` and cookie are extended on activity; DB fallback when Redis loses a session (HTTP and Socket.IO)
- Cached sessions re-checked against the database every 5 minutes: deleted sessions and deactivated users are signed out, and their open sockets disconnected
- Expired-session redirect loop fixed (`/login?session_expired=1` clears the stale cookie)
- Browser proxy: login required, internal/private addresses blocked on every redirect hop (SSRF), proxied pages sandboxed (`CSP: sandbox`), upstream headers allowlisted
- Socket.IO authorization: origin check on connect, group/collab room membership checks, call signaling only between friends or group members, sender IDs set by the server
- Socket handlers registered before async setup (no lost events after connect) and crash-safe (errors logged, never unhandled)
- Audit log on all auth, FS, desktop events
- `server-only` markers on all server modules
- CSP + security headers in next.config.ts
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
- [x] End-to-end tests: `npm run test:e2e` (HTTP and Socket.IO, 105 checks, runs in CI with a Supabase Storage stand-in)
- [x] Browser UI tests: `npm run test:ui` (Playwright in Chromium: auth, windows, File Explorer, drag and drop, phone layout; runs in CI)
- [ ] Unit tests for VFS logic and auth (security guards, collab merge logic, window store, VFS repair, upload rules and email settings are covered: `npm test`)
- [ ] Docker production image

---

## Known Issues

- Docker Desktop has an I/O error on this machine — restart Docker Desktop to fix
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
| POST | /api/auth/reset-password | Request/complete reset |
| GET/DELETE | /api/auth/sessions | Session management |
| GET/PUT | /api/desktop/layout | Desktop layout |
| GET/PUT/DELETE | /api/desktop/windows | Window states |
| GET/POST | /api/fs | List/create nodes |
| GET/PATCH/DELETE | /api/fs/[nodeId] | Node operations |
| POST | /api/fs/[nodeId]/move | Move node |
| POST | /api/fs/[nodeId]/copy | Copy node |
| GET/POST/DELETE | /api/fs/[nodeId]/permissions | RBAC |
| GET | /api/search | Unified search |
| GET | /api/admin/audit | Audit logs (admin) |
| GET | /api/health | Database + Redis status (public) |
