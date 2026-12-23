<h1 align="center">Notchbar</h1>

<p align="center">Music, clipboard, system stats and AI agents, one click away in the GNOME top bar.</p>

<p align="center">
  <a href="#install"><img src="https://img.shields.io/badge/GNOME-51-3584e4?style=for-the-badge&labelColor=161616&logo=gnome&logoColor=white" alt="GNOME 51"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--or--later-cccccc?style=for-the-badge&labelColor=161616" alt="GPL-2.0-or-later"></a>
</p>

<p align="center">
  <img src="docs/tour.webp" width="640" alt="The panel open under the top bar, going through the Media, Utilities, Monitor and AI tabs">
</p>

<p align="center">
  <a href="#preview">Preview</a> ·
  <a href="#install">Install</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#around-the-notch">Around the notch</a> ·
  <a href="#privacy">Privacy</a>
</p>

Press play and the song takes its place in the top bar: the cover, the title, and a little spectrum that moves
with the music. Click it, or hover over it, and the whole panel drops down.

## Preview

The button shows whatever matters most right now: an agent that needs you, then the music, then a running timer.

| Playing music | An agent needs you |
| :---: | :---: |
| <img src="docs/preview-bar.png" height="32" alt="The top bar with a cover, the song title and a spectrum"> | <img src="docs/preview-bar-ai.png" height="32" alt="The top bar with an agent icon, the task title and the elapsed minutes"> |

### Media

<img src="docs/preview-media.png" width="430" alt="The Media tab with a cover, a wavy seek bar and playback buttons">

- Seek, skip, shuffle and repeat without leaving what you're doing.
- When a second app is playing, it shows up as a small button in the corner. Click it to switch.
- Click the cover to jump to the app that plays it.
- A title too long for the bar scrolls by, so you can read all of it.

### Utilities

<img src="docs/preview-utilities.png" width="600" alt="The Utilities tab with a timer, the weather and the clipboard history">

- A Pomodoro timer with quick presets, 25, 5 and 15 minutes by default.
- The current weather for your GNOME Weather location, also beside the date in the top bar.
- The last 20 texts and 10 images you copied, filtered by text, links or images. Click one to copy it again.

### Monitor

<img src="docs/preview-monitor.png" width="430" alt="The Monitor tab with processor, memory, temperature, network and local IP">

Processor, memory, temperature, network speed and your local IP address. They are read only while the tab is open.

### AI

<img src="docs/preview-ai.png" width="510" alt="The AI tab with the limits and usage of a provider, above three agent sessions">

- Running [T3 Code](https://t3.codes) threads show up by themselves, read from its local database with the `sqlite3` tool.
- The card has the session and weekly limits of each provider, with its tokens, sessions and estimated cost.
- Click a session to focus its window, or reply to one that is waiting for you if it accepts replies.

<details>
<summary>Add your own agent</summary>
<br>

Write a JSON file to `~/.local/state/notchbar/agents/`, or serve the same thing from a loopback HTTP endpoint and add its
URL in the preferences:

```json
{
  "id": "my-agent-1",
  "provider": "custom",
  "title": "Refactor settings",
  "state": "waiting",
  "startedAtMs": 1798070400000,
  "nudgeEndpoint": {"type": "http", "target": "http://127.0.0.1:8080/reply"}
}
```

`state` is `working`, `waiting`, `done` or `failed`. `nudgeEndpoint` is optional: replies are sent there as
`{"text": "…"}`, and it has to be a loopback URL.
</details>

<sub>The previews use sample data.</sub>

## Covers that come alive

Apple Music has looping video covers for a lot of albums. Turn on **Animated covers** in the preferences and Notchbar
finds the one for your album and plays it, in the panel and in the top bar, whichever app the music comes from. The colour
of the spectrum comes from the cover as well, so every album looks a little different.

## Privacy

- **Clipboard:** copied texts and images are saved on your computer, in `~/.cache/notchbar`, and never sent anywhere.
  Entries that password managers mark as secret are skipped, and you can pause or clear the history.
- **Animated covers:** off by default. When on, the artist and album of the current track are sent to Apple.
- **Weather:** your GNOME Weather location is sent to the weather service that GNOME uses.

## Settings

Most of these are in the extension's preferences. The keys are all under `org.gnome.shell.extensions.notchbar`:

| Key | What it does |
| --- | --- |
| `animated-covers` | Look up moving covers on Apple Music (off by default). |
| `pomodoro-presets` | Timer durations in minutes offered as quick presets (default `[25, 5, 15]`). |
| `pomodoro-sound-enabled` | Play an alert sound when a Pomodoro completes. |
| `weather-fallback-location` | City, latitude and longitude used when GNOME Weather has no location. |
| `weather-in-bar` | Show the weather in the top bar, beside the date (on by default). |
| `weather-refresh-minutes` | Minutes between weather updates (default 30). |
| `clipboard-max-texts` / `clipboard-max-images` | How many text and image entries the clipboard history keeps. |
| `clipboard-paused` | Stop recording new clipboard content. |
| `clipboard-max-image-bytes` | Images larger than this are not stored (default 8 MiB). |
| `ai-t3code` | Show the running threads of T3 Code (on by default). |
| `ai-agent-http-endpoints` | Loopback URLs polled for AI agent session status. |
| `ai-completed-ttl-seconds` | Seconds a done or failed agent session is kept before being pruned. |

## Around the notch

On a MacBook running [Aurora Silicon](https://aurorasilicon.org), the song wraps around the notch: cover on the left,
spectrum on the right. Hover over it to auto-expand the panel, or turn
off **Auto-expand on hover** to show the title under the bar instead. You can also move the system date and clock to the
left side of the top bar (**Move date to the left**) and hide the workspace dots (**Hide Activities button**).

Rather have the song look the same on every screen? Turn off **Wrap around the notch** in the preferences. **Show the song
title** is there too, for a bar with only the cover and the spectrum.

## Works with your player

Spotify, Firefox, Celluloid, and anything else that shows up in GNOME's own media controls works right away over MPRIS.

## Install

Notchbar needs GNOME 51. The moving covers use `ffmpeg`, and the spectrum uses PipeWire's command line tools
(`pipewire-utils` on Fedora). The weather in the Utilities tab uses `libgweather` 4 (`GWeather-4.0` typelib,
`libgweather-4-devel` on Fedora); without it the extension still loads, but the weather stays unavailable.

```sh
git clone https://github.com/v4sj4n/gnome-now-playing.git
cd gnome-now-playing
make install-user
```

Log out and back in, then switch it on:

```sh
gnome-extensions enable notchbar@vasjan.com
```

Put on something good.

<details>
<summary>From source, and for packagers</summary>
<br>

```sh
make install-user                             # into ~/.local
make install DESTDIR="$pkgdir" PREFIX=/usr    # into a package
make check                                    # the tests, with gjs
```

It runs on `libsoup3` and `glycin` (`glycin-libs` on Fedora) with their GObject introspection data, next to the tools
above.
</details>

## Licence

[GPL-2.0-or-later](LICENSE). Notchbar is a fork of [Now Playing](https://github.com/FormalSnake/gnome-now-playing) by
Kyan de Sutter (FormalSnake), who first wrote the moving covers
[for DankMaterialShell](https://github.com/duxlabs-dev/dux-shell/pull/2918) and
[FormalShell](https://github.com/FormalStudio/FormalShell). See [NOTICE](NOTICE).
