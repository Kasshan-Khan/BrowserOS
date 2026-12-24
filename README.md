# BrowserOS

A production-grade, web-based operating system built with Next.js 15, TypeScript, PostgreSQL, Redis, and Socket.IO. Designed to resemble ChromeOS/macOS and built for many users at once, with real-time syncing, peer-to-peer WebRTC communications, and real-time collaboration. In [load tests](#load-test), one server handled 1,000 active users.

## 🚀 Features

- **Authentication & Security** — Secure session-based auth with Argon2id hashing, password-reset emails (Brevo; single-use, hashed, 1-hour links), HTTP-only cookies, Origin-checked CSRF protection, sliding sessions (re-checked against the database every 5 minutes, so deactivated users are signed out), and sliding-window rate limiting. The built-in web browser's proxy requires login, blocks internal network addresses (SSRF protection) and sandboxes every proxied page.
- **Try it without an account** — One click opens a guest desktop with sample files. It is deleted after 24 hours or at sign-out, unless the guest chooses "Keep my desktop" and turns it into an account with everything on it. Guests cannot upload, browse the web or contact other people.
- **Documents** — Formatted documents with headings, lists, checklists, tables, links and comments. Several people can write in one document at the same time and see each other's cursors. Export as a web page or print to PDF.
- **Version history** — Earlier contents of text files and documents are kept automatically (up to 30 per file). Look at any of them and restore it.
- **Code & running programs** — A code editor with a file tree that runs Python and JavaScript/TypeScript in your browser and previews web pages. Programs can use the other files in their folder, ask for input and save new files.
- **Sheets** — Spreadsheets saved as `.csv` files, with formulas, sorting, undo and charts (columns, bars, lines).
- **Paint** — Draw with a pen, shapes, arrows and text. Drawings stay editable, and can be exported as a PNG picture.
- **Calendar** — Events with repeats and reminders, saved as a normal `.ics` file.
- **Desktop Environment** — Wallpaper themes or your own picture, desktop icons, right-click context menus, drag-and-drop positioning, and persistent layout synced across devices. Files in `/home/Desktop` appear on the desktop; drag files between the desktop and File Explorer (onto folders, the open folder or its breadcrumbs) to move them.
- **Phones** — On small screens apps open full screen, the desktop becomes a home screen of apps and Desktop files, and the taskbar switches apps (🏠 returns home).
- **Window Manager** — Resizable, draggable, multi-instance windows with z-index stacking and macOS-style traffic light controls. Drag a window to an edge, or press `Ctrl+Alt+Arrow`, to snap it; `` Alt+` `` switches between windows. Settings → Keyboard lists every shortcut.
- **Virtual File System** — Nested directories, search, move/copy/delete/rename, copy and paste, full keyboard control, downloads of files and folders as a zip, and RBAC permissions (Owner/Editor/Viewer) that apply to everything inside a folder.
- **Trash** — Delete files from the desktop, File Explorer or an app's own list. They go to the Trash with an Undo button. Restore them with their contents, delete them forever, or let them be removed after 30 days.
- **Sharing** — Right-click a file or folder and choose Share… to let friends view or edit it. They find it in "Shared with me", and changes and access updates appear live on both sides.
- **Security settings** — See the devices signed in to your account, sign out one or all others at once, and change your password. Settings → Account deletes the account with everything in it.
- **Uploads** — Upload from File Explorer or drop files from your computer onto the desktop or a folder (up to 10 MB each). Text files stay editable; images, PDFs, audio and video are stored in a private Supabase Storage bucket and open in the File Viewer.
- **Terminal** — Works on your files with pipes, redirects, wildcards, Tab completion and history, and runs programs (`python main.py`, `node app.js`).
- **Built-in Applications** — File Explorer, Documents, Sheets, Paint, Code, Terminal, Text Editor (with a Markdown preview), Notes, Calendar, Calculator, picture viewer, Settings, Trash.
- **Notifications** — Messages, shared files, friend requests and event reminders in one place on the taskbar.
- **Messaging & Socials** — Real-time messaging, group chats, friends lists, and online/offline presence status. Messages can be deleted for everyone, friends removed, and groups left or deleted. AirDrop sends a copy of any file to a friend, who accepts or declines it, also later if they are offline.
- **Video & Voice Calls (WebRTC)** — Peer-to-peer encrypted video and voice calls using custom WebRTC signaling. Every device of the person rings until one answers.
- **Browser** — Opens websites through a sandboxed proxy, with a search from the address bar. Sites that refuse visits from servers do not open.
- **Collab Editor** — Real-time collaborative text editing backed by a Yjs CRDT, so simultaneous edits from several users merge instead of overwriting each other. Any participant's edits are saved to the file, even when its owner is offline.
- **Plugin Architecture** — Applications are dynamically registerable via a self-contained app registry.
- **Global Search** — `Ctrl+Space` (or `Cmd+Space`) overlay that finds apps, settings, files and the text inside files, and works out sums (`15% of 80`).
- **Fast on small servers** — The desktop arrives with its data in the page, so it opens without a single extra API call, and an idle desktop sends nothing. The server starts in about a second and uses about 110 MB of memory (measured on a laptop).
- **Installable** — Can be installed as an app from the browser's menu, with its own window and icon.
- **Realtime Sync** — Multi-device desktop, file, and message syncing via Socket.IO + Redis Pub/Sub. Lost connections retry indefinitely with backoff, reconnect at once when the network returns, and show a "Reconnecting…" indicator.

## 🛠 Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 15 (App Router) |
| Language | TypeScript |
| Styling | TailwindCSS v4 |
| Database | PostgreSQL (via Prisma) |
| Cache / Sessions / PubSub | Redis (ioredis) |
| State Management | Zustand + Immer |
| Realtime / WebRTC Signaling | Socket.IO |
| Infrastructure | Docker Compose (Local) / Render (Cloud) |
| Auth | Custom Argon2id + HTTP-only cookies |

---

## 💻 Developer Self-Install (Local Development)

To run the full BrowserOS environment on your local machine using Docker for the database and cache.

### Prerequisites
- Node.js 20+
- Docker & Docker Compose
- npm (comes with Node.js)

### Setup

```bash
# 1. Clone the repository
git clone <repo-url>
cd browseros

# 2. Install dependencies
npm install

# 3. Copy environment variables
cp .env.example .env
# Open .env and customize any secrets if desired

# 4. Start infrastructure (Postgres + Redis)
docker compose up -d

# 5. Run database migrations (sets up schema)
npx prisma migrate dev

# 6. Seed initial data (creates a demo user and initial filesystem)
npm run prisma:seed

# 7. Start the development server
npm run dev
```

Run the unit tests (security guards, collaborative-editing merge logic, documents, version rules, Terminal commands, program runner, window manager, spreadsheet formulas, calendar files, search, drawings, file-system repair, sharing and Trash rules):

```bash
npm test
```

Run the end-to-end suite against a running local server (`npm run build && npm start` first). It signs up throwaway users and deletes them afterwards, and refuses to run unless the app, database and Redis are on localhost:

```bash
npm run test:e2e
```

Run the browser UI tests (Playwright, Chromium) against the same running server: sign-up and login, opening apps and windows, File Explorer, drag and drop between the desktop and File Explorer, the Trash, sharing between two users, documents, Sheets, Paint, Calendar, Notes, Messenger, search, the Code app and Terminal, guest desktops, Settings, and the phone layout. Install the browser once with `npx playwright install chromium`; the same localhost-only rule applies:

```bash
npm run test:ui
```

### Load test

One server process on a laptop served 1,000 active users: 95 of 100 actions took 0.11 s or less, and none failed. It broke between 1,250 and 1,750 users, when its processor core was full. People who arrive at such a busy moment wait a few seconds for the desktop. The live site runs on a free plan with a tenth of a core, so expect far fewer there.

Test it on your own computer (Postgres and Redis must be running):

```bash
npm run build
npm run test:load quick
```

[tests/load](tests/load/README.md) has the guide, all results, the recorded evidence, and what the test does not cover.

Every push to `main` and every pull request is checked by GitHub Actions (`.github/workflows/ci.yml`): typecheck, unit tests, migrations applied to a fresh database and compared with `schema.prisma`, a production build, and the end-to-end and browser UI suites against the built app with its own Postgres and Redis.

Prisma settings (schema path, migrations, seed command) live in `prisma.config.ts`, which also loads `.env` for the Prisma CLI.

Open [http://localhost:3000](http://localhost:3000). The default seeded user is `demo@browseros.local` with password `password123` (if seeded).

---

## ☁️ Production Deployment Guide (Render.com)

BrowserOS is designed to be easily deployed to serverful hosting platforms like Render or Railway. *(Note: Serverless platforms like Vercel or Netlify are **not** recommended because they kill WebSockets and WebRTC signaling).*

### Step 1: Provision Cloud Databases (Free Tier)
1. **PostgreSQL**: Go to [Supabase](https://supabase.com) and create a free project. 
   - *Crucial for Render:* Render does not support IPv6. Go to Supabase Database Settings -> Connection Pooling, select **Session mode** (port 5432), and use that `pooler.supabase.com` URL. The direct connection host (`db.<project-ref>.supabase.co`) is IPv6-only and fails on Render with `P1001`.
2. **Redis**: Go to [Upstash](https://upstash.com) and create a free Redis database. Ensure you use the `rediss://` protocol for TLS encryption.

### Step 2: Deploy on Render
1. Create a new **Web Service** on Render and connect your GitHub repository.
2. Set the **Build Command** to:
   ```bash
   npm install --include=dev && npx prisma generate && npx prisma migrate deploy && npm run build
   ```
   *(`migrate deploy` only applies the reviewed SQL files in `prisma/migrations`; it never drops or rewrites anything on its own, unlike `db push`.)*
3. Set the **Start Command** to:
   ```bash
   npm run start
   ```

### Step 3: Environment Variables
Add the following Environment Variables in your Render dashboard:

| Key | Value | Example |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | `production` |
| `DATABASE_URL` | Your Supabase Session Pooler URL | `postgresql://...pooler.supabase.com:5432/postgres` |
| `REDIS_URL` | Your Upstash TLS URL | `rediss://default:xxxx@xxxx.upstash.io:6379` |
| `SESSION_SECRET` | A long random string | `e.g., 7297ede68653...` |
| `NEXT_PUBLIC_SOCKET_URL` | Your actual Render App URL | `https://browseros-ax13.onrender.com` |
| `NEXT_PUBLIC_APP_URL` | Your Render App URL (used in reset-email links) | `https://browseros-ax13.onrender.com` |
| `BREVO_API_KEY` | Brevo API key, for password-reset emails (free, no domain needed) | `xkeysib-...` |
| `EMAIL_FROM` | Sender address verified in Brevo (a Gmail address works) | `BrowserOS <you@gmail.com>` |
| `SUPABASE_URL` | Supabase project URL, for uploads | `https://<ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key (server only) | `sb_secret_...` |

The last five are optional. Without Brevo, reset emails are not sent; without Supabase Storage, only text files can be uploaded.

Python is downloaded by each visitor's browser from the jsDelivr CDN (about 6 MB, then cached), so running programs costs the server nothing.

Save and deploy! BrowserOS will boot up, connect to your cloud databases, and accept real-time WebSocket connections. See [Load test](#load-test) for how many users to expect.

### Changing the database schema
1. Edit `prisma/schema.prisma`, then run `npx prisma migrate dev --name <change>` locally. It writes a new SQL file under `prisma/migrations`.
2. Read the generated SQL, then commit it with the schema change. The next deploy applies it with `migrate deploy`.

### Health check & keeping Supabase awake
`GET /api/health` checks the database and Redis and returns `200` (or `503` if either is down). A free Supabase project pauses after a week without activity, and deploys then fail with `P1001`. Point an uptime monitor at `/api/health` (daily is enough) so the database stays active.

### Repairing file-system damage (one time)
Before commit `48295db`, deleting, renaming or moving a folder also changed other users' files at the same path (every user has `/home/Documents`, …). Files are only soft-deleted, so they can be restored. `npm run repair:vfs` restores files that someone else's delete removed (a restored file whose name was reused becomes `name (restored).ext`), keeps files their owner deleted, and recomputes every stored path from the folder tree.

It only previews. To make the changes, in one transaction, add `-- --apply`. Run it from your machine with `DATABASE_URL` set to the Session pooler URL, as for `prisma migrate deploy`. A second run reports nothing to repair. (Run on production on 2026-12-16: nothing to repair.)

### Troubleshooting deploys
| Error | Cause | Fix |
| :--- | :--- | :--- |
| `P1001: Can't reach database server` | Supabase project paused, or `DATABASE_URL` uses the IPv6-only direct host `db.<ref>.supabase.co` | Restore the project in Supabase; use the Session pooler URL |
| `P1013: The provided database string is invalid` | `DATABASE_URL` is not a `postgresql://` connection string (e.g. the `https://<ref>.supabase.co` API URL), or the password has unencoded characters | Copy the Session pooler URI; encode `@` as `%40`, `#` as `%23` |
| `P3005: The database schema is not empty` | The database was created with `db push` and has no migration history | Baseline it once: `npx prisma migrate resolve --applied <migration>` for each folder in `prisma/migrations` whose tables already exist |

If a build fails, Render keeps serving the previous version.

---

## 🏗 Architecture & Project Structure

The project follows a layered architecture with strict server/client separation (`server-only`). For a deep dive into the architecture, design choices, and alternatives, please see the internal documentation.

```text
browseros/
├── app/               # Next.js App Router (pages + REST API routes)
├── components/        # React components (Apps, Desktop, Taskbar, Window, Search)
├── hooks/             # Custom React hooks (useSocket, useWebRTC)
├── lib/               # Server-side logic (auth, db, redis, vfs, rbac, socket.io)
├── store/             # Zustand global state slices
├── scripts/           # Server build (one bundled file) and one-time repairs
├── types/             # Shared TypeScript types
├── registry/          # Application plugin registry
├── public/sandbox/    # Isolated pages that run users' programs and web previews
└── prisma/            # Prisma schema, migrations, and seed
```
