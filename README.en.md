# Bubble Todo · Ultra-Light Multi-Column Floating Desktop Sticky Notes

<p align="center">
  <a href="./README.md">简体中文</a> | <strong>English</strong>
</p>

> An **ultra-low-memory, leak-free, minimalist floating desktop sticky-note & todo app** for Windows with horizontal auto-pooled swimlanes, a date-wheel & dot-calendar timeline retaining completed history, dynamic bubble-score elevation, configurable multi-stage countdown light pulses, and a native **pure-Rust MCP Server (`stdio` & `Streamable HTTP`)** for seamless AI assistant integration.

Built with **Tauri 2 + React 18 + TypeScript + Tailwind CSS + Framer Motion + SQLite (WAL)**.

---

## Key Features

- **Frameless Always-on-Top, Minimize-to-Tray with Desktop Todos Visible & Tray Controls**
  - One-click Always-on-Top pin, 8-direction free edge/corner resizing with persisted window bounds, global wake hotkey (`Alt + Space`, customizable), and Windows Named Mutex single-instance protection (re-launching wakes the existing window instead of spawning duplicates).
  - **Minimize to System Tray while Keeping Desktop Todos (`v0.5.0`)**: Clicking the yellow Minimize button, OS minimize (`Win+Down`), or selecting **"Minimize to Tray (Keep Desktop Todos)"** in the tray menu hides the taskbar button (`skip_taskbar`) and collapses the chrome shell while **keeping your floating todo cards visible on the desktop**. Waking via `Alt + Space`, clicking the tray icon, clicking `+ Capture`, or typing immediately restores the shell and taskbar button.
  - **Close vs. Minimize to Tray**: Clicking Close or pressing `Alt + F4` lets you choose between **Minimize to System Tray** or **Quit Completely** (prompts by default with a *"Remember my choice"* checkbox, changeable anytime in Settings or the tray menu).
  - **Right-Click System Tray Menu**: Quickly toggle **Launch on Windows Startup** (native `HKCU\...\Run` registry sync), **Always on Top**, **Countdown Visual Pulses**, **Detached Colleagues Note**, switch **Light / Dark Theme**, configure **Window Close Behavior**, minimize to tray keeping desktop todos, or open Settings right from the tray icon.
  - **3-Tier Visibility (`Active` ↔ `Ambient` ↔ `Deep-Hidden`)**:
    - **Strict Focus-Aware Auto-Hide**: Never auto-hides while the window is focused and the quick-capture input holds an active caret. Switching to any other Windows app (native `WindowEvent::Focused(false)`) or moving the pointer away reliably starts the auto-hide countdown (default `5s`, configurable `3s–60s`).
    - **Distraction-Free Ambient Mode & Resizable Compact Width**: Automatically hides the top bar, input shell, and column chrome while leaving compact floating swimlanes (`230px` default; drag any column's right edge or adjust in Settings from `160px–460px`, persisted) plus an always-present draggable `+ Capture` pill so you never lose your entry point even with 0 tasks. Hovering, dragging, or checking cards stays in Ambient Mode; only pressing the hotkey, typing, or clicking the pill wakes Active Mode.
    - **Deep-Hidden Mode & Hover Spotlight**: After staying untouched in Ambient Mode (default `10s`, configurable `3s–120s`), cards softly fade further (`10%–55%` configurable). Moving the pointer across a card smoothly lifts back to Ambient Mode and highlights the hovered card at full clarity.
- **100% Solid Opacity & Dynamic Bubble Score Elevation**
  - Solid surface tokens prevent washed-out double-alpha transparency, with `30%–100%` control plus a one-click **100% Solid** toggle.
  - Tasks inside each swimlane are continuously ranked by `Score = W_priority + W_urgency + W_deadline` with spring physics (Framer Motion) and tiered opacity:
    - **Due Soon / Overdue / P0 High Urgency**: Floats to the top of its lane, `97%–100%` opacity;
    - **P1 / Medium-High**: Upper middle, `88%–94%` opacity;
    - **P2 / P3 Normal**: Lower middle, `70%–84%` opacity;
    - **Completed (Done)**: Strikethrough and sinks to the bottom at `32%` opacity (`92%` on hover for easy review or undo).
- **Horizontal Auto-Pooled Swimlanes, `#` / `!` / `@` / `&` Autocomplete & Auto-Create Categories / Assignees**
  - Ships with `Work`, `Dev/Troubleshooting`, `Personal`, and `Inbox` pools (fully customizable colors, `match_tags`, and `match_keywords`), drag-and-drop cross-lane transfer (locks `manual_pool = 1`), and inline card expansion for editing Markdown notes and all task properties without blocking adjacent lanes.
  - Typing `#`, `!`, `@`, or `&` in Quick Capture pops up a keyboard-navigable dropdown (`↑`/`↓` + `Enter`/`Tab`). Submitting an unmatched `#NewCategory` creates a new dedicated swimlane automatically; `&Assignee` (or `owner:Name`) assigns a task owner (defaults to `"自己"` / self), auto-creates unknown assignees on submit, and unlocks a compact 1-click **Assignee Filter Strip** whenever 2+ assignees exist on the board.
- **New Date Tab (`按日期`): Timeline Dial Wheel + Dot Calendar & Full Completed History (`v0.5.0`)**
  - **Horizontal Date Wheel Scroller**: Next to **My Todos**, a persistent **By Date (`按日期`)** tab displays a smooth horizontal timeline wheel supporting **left-mouse drag scrolling** AND **`Ctrl + Mouse Wheel`** scrolling (without triggering browser zoom). Click any date to inspect all tasks for that day, **including previously completed (`done`) items**.
  - **Dot Indicators & Adjacent Month Calendar (`日历表`)**: Both the date dial and the popover month calendar mark any date that has active or completed tasks with a crisp dot indicator, making it effortless to browse history or jump directly to any month/day.
  - **Permanent Completed History (Replaces Daily Snapshots)**: Starting in `v0.5.0`, the legacy daily snapshot / auto-purge pipeline has been removed because completed tasks stay permanently organized under the Date Tab (with automatic one-time migration restoring any older snapshot-archived completed tasks back into the live database).
- **Built-in "Colleagues" Sticky-Note Tab, Ambient Switcher & Detached Floating Colleagues Window**
  - **Unified Colleagues Sticky-Note Page**: Right next to **My Todos** (`我的待办`), a permanent **Colleagues** (`同事待办`) page organizes both local tasks delegated via `&Assignee` (1 horizontal column per colleague with drag-to-reassign and `+` quick assign) AND live embedded columns from connected LAN colleagues.
  - **Ambient-Mode Quick Tab Switcher & Persistent Floating Date Bar**: Even in Hidden / Deep-Hidden Mode, a compact floating switcher beside the `+ Capture` pill lets you flip between `My Todos`, `Dates`, `Colleagues`, and connected LAN peer tabs without breaking out of Ambient Mode. When `Dates` is active in Hidden Mode, a compact floating Date Timeline Bar sits cleanly between the tab switcher and todo cards so you can drag, `Ctrl+Wheel` scroll, and open the calendar while staying in Hidden Mode, with presence dots anchored neatly at the top-right corner of each date wheel tile.
  - **Detached Floating Colleagues Sticky-Note Window**: Click **Pop-out Colleagues Note** (`独立同事便签`) or toggle it from the right-click system tray menu to spawn a second independent floating sticky-note window side-by-side on your desktop — sharing the **exact same Always-on-Top, 8-edge persisted resizing, independent `Active ↔ Ambient ↔ Deep-Hidden` visibility, multi-stage countdown visual pulses (`orbit` / `breathe` + live second countdown + deep-hidden lift), and `ICoreWebView2_19` low-memory governance**.
- **LAN Colleague Matching, Renameable Multi-Tab Workspace & Display-Only Assignee Aliases**
  - Built-in isolated LAN peer service (TCP `17892` + UDP broadcast discovery `17893`, separate from loopback MCP port `17890`) secured by a 6-digit pair code and explicit **Read-Only vs. Collaborative Read/Write** permission toggle, with both automatic subnet discovery and manual `IP:Port` pairing.
  - Connected colleagues appear as **selectable, freely renameable tabs** next to **My Todos** (`我的待办`) with live online indicators, refresh, and real-time polling so cross-teammate tasks stay organized side by side.
  - **Perspective-Aware & Display-Only Assignee Aliases (Zero Data Mutation)**: When viewing a colleague's tab, their stored `"自己"` automatically renders under that colleague's display name (instead of confusingly looking like your own self), with customizable per-tab and global alias maps plus 3 display modes (**Alias Only / Alias (Original) / Original Only**). Hover tooltips always expose the untouched underlying stored value.
- **Dual-Mode Deadline Capture (`due:` & `due-`)**
  - Inline shorthand: `due:18:00`, `due 18:30`, `due:1830`, `due:18:30:00` (time-only defaults to today with a one-click "push to tomorrow" chip if already past), plus relative shorthands `due:+30m`, `due:+2h`, `due:+1d`.
  - Typing `due-` opens an interactive calendar grid + exact `HH:MM:SS` precision picker right below the caret.
- **Configurable Multi-Stage Countdown Visual Pulses (All Tasks)**
  - Choose between two gentle, non-intrusive pure-GPU effects — **Orbiting Rim Glow (`orbit`)** or **Soft Breathing Light (`breathe`)** — firing briefly (`~2.8s`) only on schedule ticks (zero frame overhead when idle), with live second-level countdowns in the final 5 minutes and one-click preview in Settings.
- **Dual Themes via CSS Variables (Zero Remount Overhead)**
  - Default **Pastel Bubble** light theme and one-click **Warm Dusk** dark theme.
- **Durable SQLite WAL Storage & Ultra-Low Memory Governance**
  - SQLite WAL + periodic `wal_checkpoint(PASSIVE/TRUNCATE)` + unified Rust scheduler + Windows native `ICoreWebView2_19` Low Memory Target Level & `EmptyWorkingSet`.
- **Native AI / MCP Server (7 Standard Tools · Live Sync + Offline Fallback)**
  - Includes a standalone pure-Rust `bubble-todo-mcp.exe` supporting both **`stdio`** and **`Streamable HTTP`**. Updates appear live on your desktop when the app is running (`http://127.0.0.1:17890`), and transparently fall back to SQLite WAL when the desktop app is closed.

---

## Download & Installation (Windows 10/11 x64)

Download the latest release from [GitHub Releases](https://github.com/cy6909/bubble-todo/releases/latest):

1. **Recommended — Installer (`BubbleTodo-0.5.1-x64-setup.exe`)**
   - Per-user installation (no administrator privileges required), installs to `%LOCALAPPDATA%\BubbleTodo\`.
   - Installs **both** the desktop app (`bubble-todo.exe`) and the MCP server (`bubble-todo-mcp.exe`), plus Start Menu and Desktop shortcuts.
2. **Portable Binaries**: Download `bubble-todo.exe` and `bubble-todo-mcp.exe` directly into any folder and run immediately.

> **Requirements**: Windows 10 / Windows 11 (64-bit) with Microsoft Edge WebView2 Runtime (pre-installed on Windows 11).

---

## User Guide

### 1. Quick-Capture Inline Syntax

Press `Alt + Space` (customizable in Settings) from anywhere to focus Quick Capture:

| Syntax | Meaning | Notes |
| --- | --- | --- |
| `#Work` / `#Learning` | Category / Tag | Typing `#` opens existing pool autocomplete (`↑/↓`, `Enter`); an unmatched `#Category` creates a new swimlane automatically |
| `!P0` – `!P3` | Priority | Typing `!` opens priority autocomplete (`P0` highest, `P3` lowest, default `P2`) |
| `@high` / `@medium` / `@low` | Urgency | Also supports Chinese `@高` / `@中` / `@低`; typing `@` opens autocomplete |
| `&Alice` / `owner:Alice` | Assignee / Owner | Defaults to `"自己"` (self); typing `&` opens autocomplete and unknown names auto-create on submit (spaced `A & B` is left untouched) |
| `due:18:00` / `due 1830` | Today's Deadline | Time-only binds to today; offers a one-click rollover to tomorrow if already passed |
| `due:+30m` / `due:+2h` | Relative Deadline | Supports minutes (`m`), hours (`h`), and days (`d`) |
| `due-` | Interactive Picker | Opens a floating Y/M/D calendar + `HH:MM:SS` precision time picker |

**Examples**:

```text
Review Q2 roadmap proposal #Work !P0 @high &Alice due:18:30
Investigate API gateway timeout #Dev !P0 @high &Bob due:+45m
Organize monthly reading list #Learning !P2 due-
```

### 1.5 LAN Colleague Matching & Display-Only Assignee Aliases

1. **Enable Sharing & Pair Code**: Click **`+ 局域网匹配同事` (LAN Match)** in the tab bar to open the collaboration drawer. Toggle LAN sharing on, set your display name, copy your 6-digit pair code, and choose whether peers are read-only (default) or allowed to collaborate (create/edit/complete tasks).
2. **Auto-Discover or Direct Connect**: Click **Scan LAN** to list peers broadcasting on the same subnet, enter their 6-digit pair code, and connect — or enter `IP:Port` + pair code manually across restricted VLANs.
3. **Multi-Tab Switching & Renaming**: Connected colleagues appear as workspace tabs beside **My Todos**. Click to inspect their live swimlanes, or double-click / click the edit icon to rename any colleague tab freely.
4. **Display-Only Assignee Aliases**: Click the `👤` button on any peer tab (or open the **Peer Tabs & Aliases** tab) to customize how that colleague's `"自己"` (self) or any other assignee name is rendered locally (**Alias Only**, **Alias (Original)**, or **Original Only**). Actual stored values in both local and peer SQLite databases are **never modified**.
5. **Detached Floating Colleagues Sticky Note & Ambient Switching**: Click **`独立同事便签`** in the tab bar (or toggle it from the system tray menu) to open an independent side-by-side floating window dedicated to colleague tasks with full independent auto-hide, deep-hidden hover spotlight, and multi-stage countdown `orbit`/`breathe` pulses. Even inside Hidden Mode, use the compact top switcher pill to jump between `My Todos`, `Colleagues`, and LAN peers without waking Active Mode.

### 2. Three-State Visibility & Controls

- **Auto-Hide to Ambient Mode**: Switching to another app or leaving the pointer idle for `idle_hide_seconds` (default `5s`) hides the top chrome while keeping compact cards and the floating `+ Capture` pill. Having an active cursor inside Quick Capture while the window is focused **never** auto-hides.
- **Interact in Ambient Mode**: Drag cards between swimlanes, check tasks off, or drag the right edge of any swimlane to resize compact width — all without accidentally popping open the full shell.
- **Deep-Hidden Mode**: Staying untouched in Ambient Mode for `deep_hide_seconds` (default `10s`) fades cards further; hovering any card restores Ambient Mode and spotlights that card.
- **Wake to Active Mode**: Press `Alt + Space`, click the floating `+ Capture` pill, or start typing when focused.
- **Inline Editing**: Click any card to expand it in place and edit Markdown notes, priority, urgency, pool assignment, tags, and second-precision deadline.

### 3. Configurable Multi-Stage Countdown Visual Pulses

Every active task with a deadline follows a progressive visual reminder curve (fully customizable in **Settings → Countdown Visual Pulse Reminders**, including style switch between `orbit` and `breathe`, live preview, and one-click reset):

| Stage | Default Lead-In Window | Default Interval | Card Behavior |
| --- | --- | --- | --- |
| **Early Lead-In** | P0 `30m` / P1 `20m` / P2 `15m` / P3 `10m` | Every `5 min` (`300s`) | Soft warm amber pulse |
| **Stage 1** | `≤ 10 min` remaining | Every `1 min` (`60s`) | Soft orange pulse |
| **Stage 2** | `≤ 5 min` remaining | Every `30s` | Coral pulse + **live second-level countdown** (`4m32s`) |
| **Final Sprint** | `≤ 1 min` remaining | Every `10s` | Crimson pulse + live countdown (`45s`) |
| **Overdue** | `≤ 0s` remaining | Every `1 min` (`60s`) | Gentle persistent reminder until rescheduled or completed |

> When triggered in **Deep-Hidden Mode**, only the specific due card briefly lifts in opacity (`~2.8s`) during its pulse so it catches peripheral vision without stealing focus.

---

## MCP Server Setup & AI Usage Guide

Bubble Todo ships with a standalone pure-Rust MCP server (`bubble-todo-mcp.exe`) implementing the Model Context Protocol (JSON-RPC 2.0) over both **`stdio`** and **`Streamable HTTP`**.

### How It Works (Live Sync + Offline Fallback)

```text
AI Client (Claude Desktop / Cursor / Antigravity / Windsurf / Cline / Custom Agent)
        │
        ├── stdio  OR  Streamable HTTP (POST /mcp)
        ▼
  bubble-todo-mcp.exe
        │
        ├── [Live]     Desktop app running ──▶ http://127.0.0.1:17890/api/* ──▶ Instant UI bubble update
        └── [Fallback] Desktop app closed  ──▶ Direct SQLite (WAL) read/write ──▶ Synced on next launch
```

- **Default binary path** (after running the installer):
  ```text
  %LOCALAPPDATA%\BubbleTodo\bubble-todo-mcp.exe
  ```
  Typically expands to `C:\Users\<YourUsername>\AppData\Local\BubbleTodo\bubble-todo-mcp.exe`.
- **Default shared SQLite database**:
  ```text
  %LOCALAPPDATA%\bubble-todo\bubble-todo.db
  ```
  Both the desktop app and `bubble-todo-mcp.exe` automatically resolve the same WAL database path.

> **Tip**: Inside the desktop app, click **AI Summary (✨) → MCP** in the top bar to view the live API URL, resolved database path, and one-click copyable JSON snippets.

---

### Option A: `stdio` Transport (Recommended for Local AI Clients)

Replace `<YourUsername>` with your Windows username (use forward slashes `/` or escaped backslashes `\\` inside JSON).

#### 1. Claude Desktop
Edit `%APPDATA%\Claude\claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

Restart Claude Desktop and verify the 7 `bubble-todo` tools appear in your tools menu.

#### 2. Cursor
Add to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (workspace):

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

#### 3. Antigravity / Windsurf / Cline / Generic MCP Clients
Add to your client's MCP configuration file (`mcp_config.json`, `cline_mcp_settings.json`, etc.):

```json
{
  "mcpServers": {
    "bubble-todo": {
      "command": "C:/Users/<YourUsername>/AppData/Local/BubbleTodo/bubble-todo-mcp.exe",
      "args": []
    }
  }
}
```

#### 4. Claude Code CLI
Register in one command:

```powershell
claude mcp add bubble-todo -- "C:\Users\<YourUsername>\AppData\Local\BubbleTodo\bubble-todo-mcp.exe"
```

---

### Option B: `Streamable HTTP` Transport (HTTP Clients, Multi-Agent, Automation)

1. **Start the MCP HTTP server** (defaults to `127.0.0.1:17891`):

```powershell
& "$env:LOCALAPPDATA\BubbleTodo\bubble-todo-mcp.exe" --http 127.0.0.1:17891
```

Endpoints exposed:
- Health check: `GET http://127.0.0.1:17891/health`
- MCP JSON-RPC endpoint: `POST http://127.0.0.1:17891/mcp`

2. **Point your MCP client to the HTTP endpoint**:

```json
{
  "mcpServers": {
    "bubble-todo-http": {
      "url": "http://127.0.0.1:17891/mcp"
    }
  }
}
```

#### CLI Flags & Environment Variables (Optional)

| Flag / Environment Variable | Default | Description |
| --- | --- | --- |
| `--http [host:port]` | *(stdio if omitted)* | Run over Streamable HTTP (defaults to `127.0.0.1:17891` when value omitted) |
| `--db <path>` / `BUBBLE_TODO_DB_PATH` | `%LOCALAPPDATA%\bubble-todo\bubble-todo.db` | Override SQLite database path |
| `--api-url <url>` / `BUBBLE_TODO_API_URL` | `http://127.0.0.1:17890` | Desktop live-sync HTTP base URL |
| `BUBBLE_TODO_API_PORT` | `17890` | Local loopback HTTP sync port bound by `bubble-todo.exe` (`127.0.0.1`) |
| `BUBBLE_TODO_LAN_PORT` | `17892` | Dedicated LAN collaboration HTTP port (pair-code authenticated when enabled) |
| `BUBBLE_TODO_DISCOVERY_PORT` | `17893` | LAN UDP broadcast discovery port |

---

### Complete Reference of All 7 MCP Tools

| Tool Name | Purpose | Key Arguments |
| --- | --- | --- |
| `list_tasks` | Query active/completed tasks sorted by Bubble Score (supports `date` history filtering) | `status` (`todo`/`done`/`all`), `date` (`YYYY-MM-DD`), `pool_id`, `tag`, `priority`, `urgency`, `assignee`, `overdue_only`, `query` |
| `create_task` | Create a new task with auto-pooling, auto-assignee, and live UI bubble elevation | `title` *(required)*, `description`, `priority`, `urgency`, `assignee` *(default `"自己"`)*, `tags`, `pool_id`, `manual_pool`, `deadline_at` (ISO-8601), `remind_before_minutes` |
| `update_task` | Partially update title, Markdown notes, assignee, priority, deadline, or pool | `id` *(required)*, `title`, `description`, `status`, `priority`, `urgency`, `assignee`, `tags`, `pool_id`, `manual_pool`, `deadline_at` (`null` clears) |
| `complete_task` | Mark a task done (fade & sink) or reopen it | `id` *(required)*, `completed` (`true`/`false`) |
| `get_daily_summary_context` | Fetch today's completed, newly created, due-today, overdue, stalled high-priority tasks & pool stats | *(none)* |
| `get_deadline_alerts` | List overdue and upcoming tasks within the next N hours | `within_hours` *(default `24`)* |
| `manage_pools` | List, create, update, or delete horizontal swimlanes & routing rules | `action` (`list`/`create`/`update`/`delete`), `id`, `name`, `color`, `match_tags`, `match_keywords`, `sort_order` |

---

### Practical AI Prompt Recipes

Once connected, talk to your AI assistant naturally:

1. **Turn meeting notes into live desktop cards**
   > *"Extract all action items from these meeting notes into Bubble Todo. Set anything due before 6 PM today as P0 high urgency with deadlines, and tag them for Work or Dev."*
   > *Calls `create_task` — cards bubble straight onto your desktop in real time.*

2. **Generate an end-of-day review & tomorrow's focus list**
   > *"Check my Bubble Todo progress today, write a concise daily recap plus top 3 priorities for tomorrow."*
   > *Calls `get_daily_summary_context` + `get_deadline_alerts`.*

3. **Deadline risk sweep & smart rescheduling**
   > *"Check all Bubble Todo items overdue or due within the next 4 hours. Reschedule P2/P3 items that can wait to tomorrow at 10:00 AM with a brief note."*
   > *Calls `get_deadline_alerts(within_hours=4)` and `update_task`.*

4. **Weekly review by querying dated task & completion history**
   > *"Inspect my Bubble Todo completed and pending items across each day of this week, summarize what shipped, and flag tasks that slipped."*
   > *Calls `list_tasks(date="YYYY-MM-DD", status="all")` across each day.*

5. **Create & automate swimlanes**
   > *"Create a new `Learning` pool in Bubble Todo with color `#9B8EC7` that auto-matches tags `learning, reading` and keywords `course, book, notes`."*
   > *Calls `manage_pools(action="create", ...)`.*

---

## Project Structure

```text
bubble-todo/
├── README.md                       # Chinese documentation & MCP guide
├── README.en.md                    # English documentation & MCP guide
├── installer/
│   └── bubble-todo.nsi             # Self-contained Windows NSIS installer script (app + MCP)
├── src/                            # React 18 + TS + Tailwind + Framer Motion frontend
│   ├── styles/tokens.css           # Dual-theme CSS Variables (pastel-bubble / warm-dusk)
│   ├── styles/globals.css          # Solid card styles & GPU orbit / breathe countdown pulses
│   ├── lib/dueParser.ts            # Inline syntax (# / ! / @ / & / due: / due-) & autocomplete detector
│   ├── lib/assignee.ts             # Perspective-aware & display-only assignee alias resolver
│   ├── lib/colleagues.ts           # Unified Colleagues board builder (local &assignee columns + LAN peers)
│   ├── lib/dateView.ts             # Date-wheel/calendar aggregation & historical done retention
│   ├── lib/bubble.ts               # Bubble Score ranking & tiered opacity mapping
│   ├── lib/reminderPulse.ts        # Multi-stage countdown pulse schedule evaluator
│   ├── hooks/useIdleAmbient.ts     # Focus-aware 3-tier visibility state machine
│   ├── hooks/useCountdownPulse.ts  # Countdown pulse scheduler & 5-minute live second ticker
│   └── components/                 # TopBar / WorkspaceTabs / QuickCapture / Swimlane / TaskCard / LanPeersDrawer / Drawers
└── src-tauri/                      # Rust Cargo Workspace
    ├── src/                        # Tauri 2 shell, single-instance mutex, system tray, local HTTP API, LAN discovery & peer server (lan.rs)
    └── crates/
        ├── core/                   # bubble-todo-core: SQLite (WAL), auto-pooling, date filtering & scoring
        └── mcp/                    # bubble-todo-mcp: standalone Rust MCP Server (stdio / Streamable HTTP)
```

---

## Building from Source

### Frontend Dev & Tests

```bash
npm install
npm run test
npm run build
```

### Rust Core & MCP Integration Tests

```bash
cd src-tauri
cargo test -p bubble-todo-core
cargo test -p bubble-todo-mcp
```

### Native Windows Build

Requires Node.js 20+, Rust (`x86_64-pc-windows-msvc`), and Visual Studio C++ Build Tools:

```powershell
npm install
npm run build
npx tauri build --no-bundle
cd src-tauri
cargo build --release -p bubble-todo-mcp
```

### Cross-Compile Windows Binaries from Linux x86_64 (`cargo-xwin` + `makensis`)

```bash
npm install
npm run build
# 1. Build Windows desktop executable
npx tauri build --no-bundle --runner cargo-xwin --target x86_64-pc-windows-msvc
# 2. Build standalone Windows MCP Server executable
cd src-tauri && cargo xwin build --release -p bubble-todo-mcp --target x86_64-pc-windows-msvc
# 3. Package self-contained NSIS installer (bundles desktop app + MCP)
mkdir -p ../releases
cp target/x86_64-pc-windows-msvc/release/bubble-todo.exe ../releases/
cp target/x86_64-pc-windows-msvc/release/bubble-todo-mcp.exe ../releases/
cd ../installer && makensis bubble-todo.nsi && mv BubbleTodo-*-x64-setup.exe ../releases/
```

---

## Memory Footprint (Measured on Windows 11 + WebView2)

- **Rust Main Process (`bubble-todo.exe`)**: `~2.1 MB – 2.4 MB` Private Working Set
- **Non-GPU Processes Combined**: `~41 MB – 47 MB` idle baseline; `~52.7 MB` after 200 full create/edit/complete/delete stress cycles (zero monotonic leak)
- **Ambient Low-Memory Mode**: Automatically engages Windows `ICoreWebView2_19::SetMemoryUsageTargetLevel(LOW)` and `EmptyWorkingSet`, reducing GPU process footprint by `~56%`

---

## License

Licensed under the [Apache License 2.0](./LICENSE).
