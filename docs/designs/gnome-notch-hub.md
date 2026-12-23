# GNOME Notchbar — Compact Notch Hub

*   **Author:** Vasjan Çupri
*   **Status:** Draft
*   **Date:** 2026-12-23

--------------------------------------------------------------------------------

## Overview

This design evolves the existing **`notchbar@vasjan.com`** GNOME Shell 51 extension (`/home/v4sj4n/Projects/gnome-now-playing`) from a single-purpose oversized media popup (`472px` wide, `92px` cover art) into a compact **`~340px`**-wide four-tab Notch Hub (**Media**, **Utilities**, **Monitor**, and **AI**).

It preserves the existing Aurora Top Bar notch wrapping (`extension/notch.js`), `MPRIS` tracking (`extension/players.js`), animated artwork (`extension/artwork.js`), and Blur My Shell / liquid-glass styling (`extension/panel.js`), while shrinking the expanded card footprint (`~150–170px` tall on Media/Monitor/AI; `~230–260px` tall on Utilities), adding dual-audio swapping in the Media tab, and surfacing running AI agents (provider logo left, elapsed minutes right) directly in the top-bar notch pill.

## The Problem

In the current `extension/stylesheet.css` and `extension/panel.js`, `.popup-menu-content.np-panel` is `472px` wide with `16px 22px` content padding, `92px` album art, `18px` transport button spacing, and a separate `.np-sources` dropdown—making the expanded card cover a large region of underlying desktop windows. Additionally, `extension/extension.js` hides the top-bar button whenever no `MPRIS` track has a title, `extension/panel.js` handles only a single active track view with no quick dual-audio swapper, and the notch offers no productivity, telemetry, or AI agent visibility.

Adding six ungrouped modules would re-inflate the header bar, while running live camera feeds or continuous `/proc` polling inside GNOME Shell risks compositor stalls or battery drain. We need a single compact container that groups related tools cleanly, keeps background overhead near zero when collapsed, handles simultaneous audio streams without doubling card height, and integrates safely with GNOME desktop primitives and AI coding tools such as T3 Code.

## Goals

*   **Compact Footprint with Per-Tab Height:** Shrink `.np-panel` width from `472px` to **`~340px`** anchored tightly to the top-bar notch button, keeping **Media**, **Monitor**, and **AI** at **`~150–170px`** height (unchanged when a second audio stream plays) while allowing **Utilities** to expand to **`~230–260px`** so Pomodoro, Weather, and the scrollable clipboard list remain legible.
*   **Liquid, Smooth Pill-to-Panel Morph:** Reduce `.np-boxpointer` gap (`margin-top: 4px` -> `0–2px`) and animate open/close and tab-height transitions (`~180–240ms`, `Clutter` easing with `clip_to_allocation`) while preserving existing Blur My Shell (`bms-popup-blur-target` / `bms-popup-liquid-glass`) compatibility without triggering per-frame layout thrash.
*   **Four-Domain Tab Structure:** Organize all features into four icon tabs—**Media**, **Utilities**, **Monitor**, and **AI**—at the top of `Panel` (`extension/panel.js`).
*   **Dual-Audio Swapping:** Display `players.current` in the compact main slot (`56px` cover art, title/artist, `WavySlider`, compact transport controls) and show `players.sources[1]` as a clickable mini-pill in the top-right corner of **Media** that calls `players.select(busName)` on click to swap streams without changing card height.
*   **Collapsed Pill Priority & AI Visibility:** Keep the top-bar notch button visible whenever any priority item is active (`AI waiting` > `AI working` > `Media playing` > `Pomodoro running`). When an AI session leads, render its provider logo on the left wing (`cover` slot) and elapsed running minutes on the right wing (`visualizer` slot), plus `6px` colored dots for secondary active tasks.
*   **Self-Contained Utilities:** Provide extension-owned Pomodoro presets (`25m`, `5m`, `15m`) with a launcher button for `org.gnome.clocks`, GNOME `libgweather` (`GWeather-4.0`) weather status, and a bounded clipboard history storing the **last 20 text entries and last 10 images** in a private (`0700`) cache with pause and clear controls.
*   **Low-Overhead Monitoring:** Read core hardware stats (`CPU`, `RAM`, `Network`, `Temperature`) asynchronously from `/proc` and `/sys/class/hwmon` only while the **Monitor** tab is open, with zero external runtime package dependencies beyond GNOME libraries.
*   **AI Attention Hub:** Track `working`, `waiting`, `done`, and `failed` sessions from T3 Code and other local AI agents via a directory watcher and optional localhost poller, supporting click-to-focus window activation and one-line approval/nudges.

## Non-Goals

*   **No Camera Mirror:** Live webcam preview inside GNOME Shell (`St` / `Clutter` + PipeWire/GStreamer) is excluded to avoid compositor instability, texture leaks, and Wayland placement conflicts.
*   **No Live `gnome-clocks` Countdown Sync:** GNOME Clocks (`org.gnome.clocks`) stores only presets in GSettings and exposes no D-Bus API for live running timers. The extension will not patch `gnome-clocks` or read its internal state; it runs its own Pomodoro countdowns and provides a launcher shortcut to `gnome-clocks`.
*   **No Full Multi-Turn AI Chat UI:** The **AI** tab will not render full markdown conversations, multi-file diffs, or long multi-line prompt editors inside the `~340 × 150–170px` card.
*   **No GPU/VRAM or Background Stat Polling:** Discrete GPU tools such as `nvidia-smi` and continuous background polling while the panel is closed are out of scope to preserve laptop battery life.
*   **No Browser-Tab-Level Audio Splitting:** When a single browser process exposes only one `MPRIS` player over D-Bus for multiple open tabs, splitting individual browser tabs via raw PipeWire stream inspection is out of scope for v1.
*   **No Unbounded Per-Frame Blur Repaints During Height Easing:** Custom multi-pass blur shaders inside the resizing widget itself are excluded; translucent glass styling continues to rely on the existing gradient fallback and optional external Blur My Shell (`bms-popup-blur-target`) integration.

## Open Questions

None — all design, runtime, and target repository details are resolved.

## Critical User Journeys (CUJs)

### CUJ 1: Dual-Audio Playback and Stream Swapping

*   **Given**: Two `MPRIS`-compatible audio apps (for example Spotify and Firefox) appear in `Players.sources` simultaneously on GNOME Wayland.
*   **When**: The user hovers or clicks the collapsed notch pill to open the drop-down on the **Media** tab.
*   **Then**: The panel opens in a smooth ~`200ms` eased transition directly under the notch at its compact `~340 × 150–170px` footprint, showing `players.current` in the main player slot and the second active stream as a compact mini-pill in the top-right corner; clicking the top-right mini-pill calls `players.select(busName)` and swaps that stream into the main slot without changing card dimensions.

### CUJ 2: AI Agent Activity in the Collapsed Notch Pill

*   **Given**: An AI coding session (such as T3 Code) is running or waiting for user approval while audio or a Pomodoro timer may also be active.
*   **When**: The drop-down panel is closed and the notch is in its collapsed pill state (`extension/notch.js`).
*   **Then**: The AI session wins pill priority (`AI waiting` > `AI working` > `Media` > `Timer`), displaying the AI provider logo on the left wing, elapsed running minutes (for example `4m`) on the right wing, and small colored dot badges beside the wing indicating any active background media or timer.

### CUJ 3: Utilities Tab (Pomodoro, Weather, and Bounded Clipboard)

*   **Given**: The user has copied multiple text snippets and screenshots during their session and opens the **Utilities** tab.
*   **When**: The user starts a `25m` Pomodoro preset, checks current weather, or scrolls and clicks a saved clipboard entry.
*   **Then**: The panel container smoothly eases its height to `~340 × 230–260px` with `clip_to_allocation` enabled so the Pomodoro/Weather header and multiple clipboard rows are visible without crowding; the timer counts down live inside the extension (surfacing in the collapsed pill when closed), weather reflects GNOME `libgweather` location/unit settings, clicking a saved text or image entry (up to the last 20 texts and 10 images) copies it back to the Wayland clipboard, and a single control lets the user pause capture or clear stored entries.

### CUJ 4: On-Demand System Telemetry

*   **Given**: The extension is running with the drop-down closed or on another tab (zero `/proc` or `hwmon` polling active).
*   **When**: The user opens the **Monitor** tab.
*   **Then**: Asynchronous reads of `/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, and `/sys/class/hwmon` begin at a ~2-second interval to render `CPU %`, `RAM`, `Net`, and `Temp`, and cancel immediately when the user switches tabs or closes the drop-down.

### CUJ 5: AI Attention Hub Focus and Nudge

*   **Given**: One or more AI agent sessions (T3 Code or CLI agents) are registered with `AgentAggregator` in `working`, `waiting`, `done`, or `failed` states.
*   **When**: The user opens the **AI** tab and selects a session row.
*   **Then**: The user can either bring that agent's application window into focus via `Main.activateWindow` / `Shell.App` or send a short one-line approval/nudge via the configured loopback/command connector without leaving the current workspace.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Extension Architecture and Shell Integration

The existing **`notchbar@vasjan.com`** GNOME Shell 51 ESModule extension (`extension/extension.js`) expands from a media-only `PanelMenu.Button` into a coordinated four-tab hub while preserving `extension/notch.js` (Aurora Top Bar cutout placement, `dateMenu` relocation, `activities` hiding) and `extension/artwork.js` / `extension/spectrum.js`.

```text
+-------------------------------------------------------------------------+
| GNOME Shell 51 Main Loop (extension/extension.js)                       |
|                                                                         |
|  [Notch + PillState] <---> Top Bar Button (Left Wing | Notch | Right)   |
|         |                                                               |
|         v (Eased scale/height morph ~200ms, clip_to_allocation=true)    |
|  [Panel] (extension/panel.js — 340px wide; 150-170px or 230-260px)      |
|    +-- TabBar: [Media] [Utilities] [Monitor] [AI]                       |
|    +-- Active View:                                                     |
|         ├── MediaView     <--- extension/players.js (MPRIS) + Artwork   |
|         ├── UtilitiesView <--- PomodoroTimer + WeatherSvc + ClipStore   |
|         ├── MonitorView   <--- SysStatsService (/proc + hwmon, async)   |
|         └── AiHubView     <--- AgentAggregator (FileMonitor + HTTP)     |
+-------------------------------------------------------------------------+
```

### 2. Visual Layout and Pill-to-Card Morph Mechanics

#### Collapsed Pill (`extension/extension.js` + `extension/notch.js`)

The existing `row` (`cover`, `title`, `gap`, `visualizer`) becomes priority-driven instead of hiding whenever `players.current?.title` is absent:

1.  **Priority Order:** `AI waiting` > `AI working` > `Media playing` > `Pomodoro running` > `Idle` (hidden unless configured otherwise).
2.  **AI Priority View:** Left wing displays the `20px` AI provider icon (`t3code`, `claude`, `codex`, `agent`); right wing displays elapsed running minutes (`4m`, computed from `startedAtMs` or `firstSeenAtMs` fallback) plus up to two `6px` colored dots for background playing audio or running timer.
3.  **Media Priority View:** Preserves existing `Cover` (`20px`) on the left wing and `Visualizer` (`np-wave`) on the right wing, adding a `6px` dot if a Pomodoro timer is ticking in the background.

```text
Collapsed Pill (AI Active + Audio Playing in Background):
  +-------------------------------------+
  | [T3]    (camera notch)    4m  •     |  • = colored dot for background media
  +-------------------------------------+

Expanded Card — Media (~340 x 155px):
  +----------------------------------------------------+
  |  [Media]   [Utilities]   [Monitor]   [AI]          |
  |----------------------------------------------------|
  | +------+  On The Floor             [ (art) Spot..] |  <-- Secondary active stream
  | | 56px |  Jennifer Lopez                           |      swaps on click
  | +------+                                           |
  | 0:03  ~~~~●───────────────────────────────  -4:42  |  <-- Existing WavySlider
  |            🔀    ⏮    [ ▶ / ❚❚ ]    ⏭    🔁         |
  +----------------------------------------------------+

Expanded Card — Utilities (~340 x 245px):
  +----------------------------------------------------+
  |  [Media]   [Utilities]   [Monitor]   [AI]          |
  |----------------------------------------------------|
  |  ⏱ 24:12 [25][5][15] [Clocks]  |  ☁ 14°C Clear     |
  |----------------------------------------------------|
  |  Clipboard (20/20 txt, 4/10 img)   [Pause] [Clear] |
  |  [txt] rg -n "Players" extension/                  |
  |  [img 40x24] Screenshot 1920x1080 (22:14)          |
  |  [txt] https://...                                 |
  +----------------------------------------------------+
```

#### Liquid / Smooth Morph Animation

*   **Close-gap Anchoring:** Reduce `.popup-menu-boxpointer.np-boxpointer` `margin-top` from `4px` to `1px` and align `menu.actor.set_pivot_point(0.5, 0)` directly beneath the notch center.
*   **Open / Close Morph:** Refine `_animateMenu(open)` in `extension/extension.js` using eased `scale_x`/`scale_y` + `opacity` (`0.78, 0.42` -> `1, 1`, `~200ms`, `Clutter.AnimationMode.EASE_OUT_EXPO`) when animations are enabled and `reduced_motion` is off.
*   **Tab Height Transition:** Set `clip_to_allocation = true` on `menu.box` / `.np-content` and ease container `height` over `~160ms` (`Clutter.AnimationMode.EASE_OUT_CUBIC`) when toggling between `~160px` (`Media`, `Monitor`, `AI`) and `~245px` (`Utilities`) while cross-fading active tab opacity (`100ms`).
*   **Blur Compatibility:** Retain `bms-popup-blur-target`, `bms-redraw-blur-instant`, and `bms-popup-liquid-glass` handling in `extension/panel.js` without adding custom per-frame shaders on resizing child nodes.

### 3. Module-by-Module Data Flow

#### A. Media (`extension/players.js` + `extension/tabs/mediaView.js`)

*   Reuses existing `Players` (`org.mpris.MediaPlayer2.*` tracking, `sources`, `select(busName)`, `startedAt`) and `Artwork` (`extension/artwork.js`) + `WavySlider` (`extension/panel.js`).
*   **Compact Size Refactor:** Reduce expanded `Cover` from `92px` to `56px` (`radius: 10px`), combine or tighten artist/album line spacing (`album` shown inline with artist or omitted on narrow rows), shrink `.np-panel` width from `472px` to `340px`, and tighten `.np-controls` spacing (`10px`) and button sizes (`30–34px`, toggle `38px`).
*   **Dual-Audio Top-Right Mini-Pill:** Replaces the tall expandable `.np-sources` list with a single compact top-right badge bound to the highest-ranked non-selected active source (`sources.filter(p => p !== current)[0]`). Clicking the mini-pill calls `players.select(other.busName)` to swap streams in place with zero height change.

#### B. Utilities (`extension/services/pomodoroTimer.js`, `weatherService.js`, `clipboardStore.js`, `extension/tabs/utilitiesView.js`)

*   **Pomodoro (`PomodoroTimer`):** Extension-owned state machine (`idle`, `running`, `paused`, `completed`) with `25m`, `5m`, and `15m` quick presets driven by `GLib.timeout_add_seconds(1, ...)` using monotonic `GLib.get_monotonic_time()` deltas. Fires `Main.notify()` + optional alert sound on completion, and includes a launcher button activating `org.gnome.clocks.desktop` via `Shell.AppSystem` / `Gio.AppInfo`.
*   **Weather (`WeatherService`):** Dynamically imports `GWeather-4.0` (`GWeather.Info`) asynchronously every 30 minutes, reading configured locations from `org.gnome.Weather` GSettings with a manual coordinate/city fallback in `extension/prefs.js` if `org.gnome.Weather` is unconfigured. Displays `"Weather unavailable"` cleanly if the `GWeather-4.0` typelib is missing.
*   **Clipboard (`ClipboardStore`):**
    *   Subscribes to `global.display.get_selection()` (`Meta.Selection`) `owner-changed` for `Meta.SelectionType.SELECTION_CLIPBOARD` (no polling).
    *   Enforces two strict FIFO bounded lists: **`maxTexts = 20`** and **`maxImages = 10`**.
    *   Filters sensitive hints (`x-kde-passwordManagerHint`, `application/x-gnome-password`, empty/whitespace text, payloads > `64 KB` text or `8 MB` raw image).
    *   Writes JSON index + downscaled PNG thumbnails (`~120px` max edge) + capped image blobs asynchronously under `$XDG_CACHE_HOME/notchbar/clipboard/` (`0700` dir, `0600` files).
    *   Provides **Pause** and **Clear** controls; clicking a saved row restores text or PNG bytes via `St.Clipboard.get_default().set_content(...)` / `set_text(...)`.

#### C. Monitor (`extension/services/sysStatsService.js`, `extension/tabs/monitorView.js`)

*   Inactive (`0` timers, `0` file reads) whenever **Monitor** is hidden or the panel is closed.
*   When **Monitor** becomes visible, schedules a `2000ms` loop calling `Gio.File.load_contents_async` on `/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, and `/sys/class/hwmon/hwmon*/temp*_input`.
*   Cancels its `Gio.Cancellable` and removes the timer immediately on tab change or panel close.

#### D. AI Attention Hub (`extension/services/agentAggregator.js`, `extension/tabs/aiHubView.js`)

*   Normalizes external agent status into one `AgentSession` contract:
    ```text
    AgentSession {
      id: string,
      provider: "t3code" | "claude" | "codex" | "custom",
      title: string,
      state: "working" | "waiting" | "done" | "failed",
      startedAtMs: number,     // fallback: firstSeenAtMs
      wmClassHint: string?,    // used with global.display.list_all_windows()
      nudgeEndpoint: { type: "http" | "command", target: string }?
    }
    ```
*   **Adapter 1 — Status Directory Watcher (`Gio.FileMonitor`):** Watches `~/.local/state/notchbar/agents/*.json` for CLI hooks (Claude Code, Codex, or a T3 Code hook script), pruning expired `done`/`failed` files by TTL.
*   **Adapter 2 — Local HTTP Status Poller (`Soup.Session`):** Polls configurable loopback URLs (`127.0.0.1` / `localhost` only) every ~3s when T3 Code or a local agent server exposes JSON status.
*   **Actions:** Clicking a session row focuses the host window via `Main.activateWindow` / `Shell.AppSystem`; when `state === "waiting"` and `nudgeEndpoint` is configured, a single-line inline input dispatches an async approval/nudge.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Standalone Desktop App or Hybrid Companion Daemon (Runtime)

*   **Pros:** Full access to GTK4/WebRTC/PipeWire video widgets, isolated crash domain outside GNOME Shell, and simpler rich-text rendering for AI responses.
*   **Cons:** Mutter does not implement `wlr-layer-shell`, so a standalone app cannot anchor reliably over the GNOME Wayland top bar/notch; a hybrid model requires maintaining an extra IPC bridge (`D-Bus`/Unix socket) and background daemon lifecycle.
*   **Reason for Rejection:** Rejected by author: selected extending the existing GNOME Shell Extension (`GJS` + `Clutter/St`) to integrate directly with Aurora Top Bar, `MPRIS`, `Meta.Selection`, and window management without a separate companion process.

### Alternative B: Stacked Dual-Audio Rows, Switcher Strip, or Split Columns (Media)

*   **Pros:** Stacked rows or side-by-side columns display full metadata for two streams at once; a top switcher strip keeps a constant single-card footprint.
*   **Cons:** Stacked rows risk re-inflating card height when two streams play; split columns at `~340px` width heavily truncate track titles and leave too little width for `WavySlider`; a switcher strip hides secondary artwork.
*   **Reason for Rejection:** Rejected by author: selected a primary active player paired with a clickable top-right mini-pill for the second stream to preserve compact fixed height while keeping one-click swapping.

### Alternative C: Inline Camera Mirror (`GStreamer`/`Clutter` or Borderless GTK4 Subprocess)

*   **Pros:** Provides a quick webcam check directly from the notch before video calls.
*   **Cons:** `St`/`Clutter` lacks a native video widget; running GStreamer `appsink` frame copies in GJS risks compositor stutters or desktop crashes, while a Wayland subprocess window cannot dock cleanly inside the rounded extension frame.
*   **Reason for Rejection:** Rejected by author: dropped Camera Mirror from scope to avoid compositor risk and keep the extension focused.

### Alternative D: Two-Way Live `gnome-clocks` Sync or `GSettings` Preset Coupling (Pomodoro/Clock)

*   **Pros:** Sharing `org.gnome.clocks` GSettings presets or patching `gnome-clocks` with a custom D-Bus service would unify presets or live countdowns with the standalone app.
*   **Cons:** Stock `gnome-clocks` stores only presets in GSettings and keeps running countdowns strictly in memory with no D-Bus API; reading/writing `org.gnome.clocks` keys couples the extension to internal schema changes, and patching `gnome-clocks` requires maintaining a custom package fork.
*   **Reason for Rejection:** Rejected by author: selected extension-owned Pomodoro timers (`25m / 5m / 15m`) paired with an `org.gnome.clocks` launcher button to avoid fragile schema coupling.

### Alternative E: Horizontally Expanding Multi-Pill or Fixed Wing Split (Collapsed Pill)

*   **Pros:** Shows AI, Media, and Pomodoro text simultaneously in the top bar without hiding or prioritizing.
*   **Cons:** Expanding horizontally for every active task collides with `dateMenu` on the left and the system tray on the right on narrower or scaled laptop panels.
*   **Reason for Rejection:** Rejected by author: selected Priority Winner + Mini Dots (`AI waiting` > `AI working` > `Media` > `Timer`, with AI logo left and elapsed minutes right) to keep pill width bounded.

### Alternative F: Text-Only RAM Clipboard, Open-Meteo/OpenWeatherMap, GPU Polling, and Standalone AI Chat

*   **Pros:** A text-only RAM clipboard avoids disk writes; Open-Meteo avoids `GWeather` typelib dependencies; `nvidia-smi` adds GPU/VRAM stats; a prompt box allows ad-hoc LLM queries.
*   **Cons:** Text-only clipboard loses screenshots; third-party weather APIs ignore GNOME Weather preferences or need API keys; `nvidia-smi` polling wakes discrete laptop GPUs; multi-turn AI chat overflows a `~340 × 160px` card.
*   **Reason for Rejection:** Rejected by author: selected a `20`-text / `10`-image bounded clipboard cache, GNOME `libgweather`, zero-dependency async `/proc` + `hwmon` stats (`CPU`, `RAM`, `Net`, `Temp`), and a status-focused AI Attention Hub.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   Clipboard cache directory created with `0700` permissions and files with `0600`; skips entries flagged by password-manager MIME hints (`x-kde-passwordManagerHint` / `application/x-gnome-password`), rejects entries exceeding size caps (`64 KB` text, `8 MB` image), and supports one-click Pause and full disk Wipe.
    *   AI `AgentAggregator` rejects non-loopback HTTP endpoints (`127.0.0.1` / `localhost` only) and validates/escapes any configured `nudgeEndpoint` without passing unsanitized strings through `/bin/sh -c`.
*   **Performance & Stability:**
    *   Zero main-thread synchronous file reads (`get_contents`) or blocking subprocess calls (`spawn_sync`) inside GNOME Shell; every `/proc`, `hwmon`, clipboard disk write, and HTTP call uses `async` GIO/Soup APIs with cancellation on panel close.
    *   Extension cleans up every `MPRIS` signal, `Meta.Selection` listener, `Gio.FileMonitor`, and `GLib` timeout cleanly in `_dispose()` / `disable()` so screen lock (`unlock-dialog` -> `user` transitions) never leaks objects.
*   **Compatibility:**
    *   Targets GNOME Shell 51 (`shell-version: ["51"]` in `extension/metadata.json`) on Wayland; gracefully degrades if `GWeather-4.0` typelib or `~/.local/state/notchbar/agents/` is absent.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

All changes apply to the existing repository at `/home/v4sj4n/Projects/gnome-now-playing` (`notchbar@vasjan.com`).

#### 1. `extension/schemas/org.gnome.shell.extensions.notchbar.gschema.xml` (Modify)

*   **Type / Scope**: GSettings XML Schema (compiled via `glib-compile-schemas --strict extension/schemas`)
*   **Proposed Changes**: Retain existing keys (`wrap-notch`, `show-title`, `hover-expand`, `date-on-left`, `hide-activities`) and add keys for the new modules:
    *   `pomodoro-presets` (`ai`, default `[25, 5, 15]`) and `pomodoro-sound-enabled` (`b`, default `true`)
    *   `weather-fallback-location` (`(sdd)`, default `('', 0.0, 0.0)`) and `weather-refresh-minutes` (`uint`, default `30`)
    *   `clipboard-max-texts` (`uint`, `20`), `clipboard-max-images` (`uint`, `10`), `clipboard-paused` (`b`, `false`), `clipboard-max-image-bytes` (`uint`, `8388608`)
    *   `ai-agent-http-endpoints` (`as`, default `[]` — loopback URLs only) and `ai-completed-ttl-seconds` (`uint`, default `600`)

#### 2. `extension/extension.js` (Modify)

*   **Type / Scope**: GNOME Shell ESModule Entrypoint (`GJS`)
*   **Proposed Changes**: Instantiate `PomodoroTimer`, `WeatherService`, `ClipboardStore`, `SysStatsService`, and `AgentAggregator` alongside `Players`, `Artwork`, and `Spectrum` in `enable()`; replace the `player?.title`-only visibility gate with priority evaluation (`AI waiting` > `AI working` > `Media playing` > `Pomodoro running`), rendering AI provider icon + elapsed minutes + secondary colored dot badges in the top-bar `row`; pass active tab change hooks to `SysStatsService`; refine `_animateMenu(open)` easing (`~200ms`, `EASE_OUT_EXPO`); tear down all new services and cancellables in `_dispose()`.

#### 3. `extension/notch.js` (Modify)

*   **Type / Scope**: Top-Bar Notch Cutout Positioning (`GJS`)
*   **Proposed Changes**: Preserve Aurora Top Bar (`aurora-topbar@aurorasilicon.org`) cutout placement, `dateMenu` relocation, and `activities` hiding while keeping `sync()` responsive when the left/right wings switch between Media (`Cover` + `Visualizer`) and AI/Timer states (provider icon / elapsed minutes + dot badges).

#### 4. `extension/panel.js` (Modify)

*   **Type / Scope**: Compact Tabbed Drop-Down Host (`GJS` / `Clutter` / `St`)
*   **Proposed Changes**: Refactor `Panel` into a `~340px` tabbed shell (`Media`, `Utilities`, `Monitor`, `AI`) with `clip_to_allocation = true` and eased height transitions (`~160px` <-> `~245px` for Utilities). Shrink `Cover` large size from `92px` to `56px` (`radius: 10px`), replace the expandable `Sources` dropdown in the Media tab with a top-right mini-pill bound to the secondary active player (`players.select(busName)` on click), keep `WavySlider` and Blur My Shell class hooks (`bms-popup-blur-target`, `bms-redraw-blur-instant`), and host the four tab views (`MediaView`, `UtilitiesView`, `MonitorView`, `AiHubView`).

#### 5. `extension/stylesheet.css` (Modify)

*   **Type / Scope**: GNOME Shell `St` Stylesheet
*   **Proposed Changes**: Shrink `.popup-menu-content.np-panel` width from `472px` to `340px` (`border-radius: 22px`), tighten `.np-content` padding (`10px 14px`), reduce `.np-boxpointer` `margin-top` to `1px`, resize `.np-controls` (`spacing: 10px`) and transport icons (`30–34px`, toggle `38px`), and add styles for the 4-tab bar, top-right secondary audio mini-pill, `6px` pill dot badges, `~245px` Utilities clipboard scroll list, Monitor stat bars, and AI session rows.

#### 6. `extension/prefs.js` (Modify)

*   **Type / Scope**: Extension Preferences UI (`Adw.PreferencesWindow` / `GTK4`)
*   **Proposed Changes**: Retain the existing `Top Bar` `Adw.PreferencesGroup` and add groups for **Utilities** (Pomodoro preset durations, manual `libgweather` location fallback, clipboard pause/clear toggle) and **AI Connectors** (add/remove loopback HTTP endpoints with URL validation rejecting non-loopback hosts, plus status directory path info).

#### 7. `extension/tabs/mediaView.js`, `extension/tabs/utilitiesView.js`, `extension/tabs/monitorView.js`, `extension/tabs/aiHubView.js` (Create)

*   **Type / Scope**: Modular Tab Views (`GJS` / `St`)
*   **Proposed Changes**:
    *   `mediaView.js`: Encapsulates the compact `56px` cover player, `WavySlider`, compact transport controls, and top-right secondary stream swapper mini-pill.
    *   `utilitiesView.js`: Renders the slim Pomodoro + `org.gnome.clocks` launcher + `WeatherService` header strip above the scrollable `20`-text / `10`-image `ClipboardStore` list with `[Pause]` and `[Clear]` actions.
    *   `monitorView.js`: Renders 4 compact metric rows (`CPU %`, `RAM`, `Net Up/Down`, `Temp °C`) driven by `SysStatsService` only while visible.
    *   `aiHubView.js`: Renders `AgentSession` rows (provider icon, title, state badge, elapsed time, click-to-focus via `Main.activateWindow`, and one-line inline approve/nudge input for `waiting` sessions).

#### 8. `extension/services/pillPriority.js`, `extension/services/pomodoroTimer.js`, `extension/services/weatherService.js`, `extension/services/clipboardStore.js`, `extension/services/sysStatsService.js`, `extension/services/agentAggregator.js` (Create)

*   **Type / Scope**: Extension Service Layer (`GJS` / `GLib` / `Gio` / `Soup` / `GWeather-4.0`)
*   **Proposed Changes**:
    *   `pillPriority.js`: Pure ranking helper (`AI waiting` > `AI working` > `Media playing` > `Pomodoro running`), elapsed-minute formatting, and dot-badge list calculation.
    *   `pomodoroTimer.js`: Monotonic (`GLib.get_monotonic_time()`) countdown state machine (`25m / 5m / 15m`), completion notification + sound, and `org.gnome.clocks` app launcher.
    *   `weatherService.js`: Async `GWeather-4.0` reader using `org.gnome.Weather` locations or manual fallback with missing-typelib guard.
    *   `clipboardStore.js`: `Meta.Selection` listener enforcing `20`-text / `10`-image FIFO caps, password MIME & byte-limit filtering, and async `0700`/`0600` cache persistence under `$XDG_CACHE_HOME/notchbar/clipboard/`.
    *   `sysStatsService.js`: Visibility-gated `2000ms` async `/proc/stat`, `/proc/meminfo`, `/proc/net/dev`, and `/sys/class/hwmon` readers with `Gio.Cancellable` cleanup.
    *   `agentAggregator.js`: `Gio.FileMonitor` watcher on `~/.local/state/notchbar/agents/*.json` + optional loopback `Soup.Session` poller, normalizing into `AgentSession`, pruning stale entries by TTL, and running validated window-focus/nudge actions without shell interpolation.

#### 9. `extension/icons/*.svg` (Create)

*   **Type / Scope**: Symbolic SVG Assets
*   **Proposed Changes**: Add compact monochrome/symbolic icons for the 4 domain tabs (`media`, `utilities`, `monitor`, `ai`) and AI provider badges (`t3code`, `claude`, `codex`, `agent`).

#### 10. `Makefile`, `.github/workflows/check.yml`, and `README.md` (Modify)

*   **Type / Scope**: Packaging, CI, and Documentation
*   **Proposed Changes**:
    *   `Makefile`: Include `extension/tabs/*.js`, `extension/services/*.js`, and `extension/icons/*.svg` in `FILES` and `install`/`zip` targets (preserving subdirectory layout in the zip instead of flattening with `-j`!), and run all unit tests in `check`.
    *   `.github/workflows/check.yml`: Ensure CI runs the expanded `make check zip` suite cleanly.
    *   `README.md`: Document the compact 4-tab layout, optional `GWeather-4.0` dependency, clipboard privacy controls, and the `AgentSession` JSON hook schema for T3 Code and CLI agents.

#### 11. `tests/pillPriority.js`, `tests/mprisOrdering.js`, `tests/clipboardStore.js`, `tests/sysStatsParser.js`, `tests/agentAggregator.js` (Create alongside `tests/applemusic.js`)

*   **Type / Scope**: `GJS` Unit Tests (`gjs -m`)
*   **Proposed Changes**: Extend the existing `tests/` directory (`tests/applemusic.js` pattern) with headless `GJS` unit tests covering pill priority + elapsed minutes, dual-audio swap order, `20`-text / `10`-image FIFO eviction + MIME filtering, `/proc` + `hwmon` parsers, and `AgentSession` normalization + loopback URL validation.

### Verification Plan

*   **Build & Schema Validation:** `glib-compile-schemas --strict extension/schemas` and `make zip` exit `0` with nested `tabs/`, `services/`, and `icons/` paths intact inside `notchbar@vasjan.com.shell-extension.zip`.
*   **Unit Tests:** `make check` executes `tests/applemusic.js` plus the 5 new `tests/*.js` modules via `gjs -m` with `0` failures.
*   **Integration & Wayland Manual Verification:** Run `make install-user` and test in nested GNOME Shell (`dbus-run-session -- gnome-shell --nested --wayland`) to verify:
    1.  Panel shrinks cleanly from `472px` to `~340px`, morphs smoothly (`~200ms`), and eases height between `Media` (`~160px`) and `Utilities` (`~245px`) with `clip_to_allocation`.
    2.  Playing Spotify + Firefox simultaneously populates main + top-right mini-pill and swaps via `players.select(busName)` without changing card height.
    3.  Writing a sample `~/.local/state/notchbar/agents/t3code.json` updates the collapsed pill left-wing logo + right-wing running minutes and `AiHubView`.
    4.  `enable()` -> screen lock -> unlock -> `disable()` produces zero errors in `journalctl -f /usr/bin/gnome-shell`.

--------------------------------------------------------------------------------

*Drafted with EGM*
