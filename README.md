<h1 align="center">Notchbar</h1>

<p align="center">Music, clipboard, a file shelf, system stats and AI agents, one click away in the GNOME top bar.</p>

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

<img src="docs/preview-media.png" width="430" alt="The Media tab with a cover, a seek bar and playback buttons">

- Seek, skip, shuffle and repeat without leaving what you're doing. Hills in the colours of the cover roll along the
  seek bar while the music plays.
- When a second app is playing, it shows up as a small button in the corner. Click it to switch.
- Click the cover to jump to the app that plays it.
- A title too long for the bar scrolls by, so you can read all of it.

### Utilities

<img src="docs/preview-utilities.png" width="600" alt="The Utilities tab with a timer, the weather and the clipboard history">

- A Pomodoro timer with quick presets, 25, 5 and 15 minutes by default.
- The current weather for your GNOME Weather location, also beside the date in the top bar.
- The last 20 texts and 10 images you copied, filtered by text, links or images. Click one to copy it again.

### Shelf

Drag files from any app onto the button and drop them in the zone that opens under it. They wait on the shelf while you
switch windows or workspaces, and a green dot shows that something is there. Then take all of them, or the ones you select:

- **Copy** them, to paste in a file manager or an app.
- **Move** them to a folder. A file that is already there is never overwritten.
- **Share** them with a nearby phone, tablet or computer through [PolyDrop](https://github.com/v4sj4n/PolyDrop), when it
  is running or installed.

The shelf only remembers where the files are: they stay in their place until you move them, and clearing the shelf deletes
nothing. The list is gone when you log out. While you drag, the pointer can say that dropping is not possible, because the
app does not know about the shelf; it works anyway.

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

## Joy-Cons

Connect a Switch 2 Joy-Con over Bluetooth with the [joy2con](https://github.com/jacc/joy2con) driver, and a card under the
bar presents it. When both are connected, they dock into one controller. Click the card to dismiss it, or turn off
**Joy-Con animation** in the preferences.

## Bluetooth devices

Headphones, speakers, keyboards and other Bluetooth devices get the same card when they connect, and earbuds come out of
their case. Only devices that you have pictures of are shown. Notchbar comes with none, because they belong to the makers.
Each device has a folder in `~/.local/share/notchbar/devices`, which works as soon as it is there:

```
my-earbuds/device.json
my-earbuds/blue/case.png, left.png, right.png, front.png
my-earbuds/black/...
```

```json
{
  "match": "WF-C710N",
  "case": {"width": 150, "height": 110, "front": true, "shadow": true, "seat": {"y": 2}, "out": {"y": 42, "scale": 0.92}},
  "left": {"width": 65, "height": 57, "seat": {"x": -30, "y": 4, "scale": 0.77}, "out": {"x": -42, "y": -58}},
  "right": {"width": 65, "height": 57, "seat": {"x": 30, "y": 4, "scale": 0.77}, "out": {"x": 42, "y": -58}},
  "colors": {"blue": {}, "black": {}}
}
```

- `match` is a part of the Bluetooth name of the device.
- `width` and `height` are the size on the card, which is 260 by 212. Pictures are square and transparent, with the thing
  in the middle and as large as fits.
- `seat` and `out` say where something is before and after the buds come out: `x` and `y` from the middle of the card, or
  of the case for buds that are in it, `angle` in degrees, and `scale`.
- `front` is the part of the case that is in front of the buds, in a picture as large as that of the case.
- Anything without a case has only `"device": {"width": 142, "height": 154}`, and one picture, `device.png`. `"shadow": false`
  is for pictures that have one, and `"shine": false` for white things.
- `colors` has a folder of pictures for each, and can change anything above for that color. The first is the default.

**The color is chosen automatically** for Sony headphones, which are asked for it over Bluetooth the first time they
connect. For others, set it by address:
`gsettings --schemadir ~/.local/share/gnome-shell/extensions/notchbar@vasjan.com/schemas set org.gnome.shell.extensions.notchbar device-colors "{'AA:BB:CC:DD:EE:FF': 'red'}"`.

## Privacy

- **Clipboard:** copied texts and images are saved on your computer, in `~/.cache/notchbar`, and never sent anywhere.
  Entries that password managers mark as secret are skipped, and you can pause or clear the history.
- **Shelf:** only the locations of the files are kept, in your session's runtime directory. Files leave your computer only
  when you share them with a device.
- **Animated covers:** off by default. When on, the artist and album of the current track are sent to Apple.
- **Weather:** your GNOME Weather location is sent to the weather service that GNOME uses.

## Settings

Most of these are in the extension's preferences. The keys are all under `org.gnome.shell.extensions.notchbar`:

| Key | What it does |
| --- | --- |
| `animated-covers` | Look up moving covers on Apple Music (off by default). |
| `pill-priority` | Whether the top bar prioritizes AI agents (`ai`), waiting AI agents (`waiting`), or music (`music`). |
| `joycon-greeting` | Show an animation when a Switch 2 Joy-Con connects through joy2con (on by default). |
| `device-greeting` | Show an animation when a Bluetooth device connects that you have pictures of (on by default). |
| `device-colors` | The colors of Bluetooth devices, by address. Filled in by devices that tell. |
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
spectrum on the right. Hover over it and both move down into the panel as that opens, or turn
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
