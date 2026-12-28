<h1 align="center">Notchbar</h1>

<p align="center">A GNOME top bar dashboard for music, weather, focus timers, files, clipboard history, system stats and AI agents.</p>

<p align="center">
  <a href="#install"><img src="https://img.shields.io/badge/GNOME-51-3584e4?style=for-the-badge&labelColor=161616&logo=gnome&logoColor=white" alt="GNOME 51"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--or--later-cccccc?style=for-the-badge&labelColor=161616" alt="GPL-2.0-or-later"></a>
</p>

<p align="center">
  <img src="docs/preview-dashboard.png" width="622" alt="Home showing “Good day, Alex”, current weather, playback, a focus timer, agent activity, system meters and shortcuts">
</p>

<p align="center">
  <a href="#preview">Preview</a> ·
  <a href="#install">Install</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#around-the-notch">Around the notch</a> ·
  <a href="#privacy">Privacy</a>
</p>

Click or hover over Notchbar to open **Home**. With Veme active, the dashboard uses its teal accents,
rounded controls and surfaces, and follows its light and dark styles. Other Shell themes keep their own colours.

## Preview

### Home

- **Greeting.** Notchbar greets you by your GNOME display name, falling back to your login name. It says
  “Good morning” before noon, “Good day” from noon to 6 PM and “Good evening” from 6 PM, in your local time.
- **Weather.** See the temperature, city and conditions next to your greeting. Click to open GNOME Weather.
  If you haven't picked a city yet, click **Set up weather**. Turning off **Weather beside the clock**
  leaves the dashboard weather visible. Click the one in the top bar to open GNOME Weather too.
- **Playback and focus.** Control the current track, seek through it, or start and pause a focus timer.
  The player appears when a track is available. The cover fills its side, and a click on it opens the app that plays.
- **Shortcuts.** Click the agent card or system meters to open the detailed view. Clipboard and Shelf show
  item counts so copied text and filenames stay private until you open them.

Home opens by default. Turn off **Open on the dashboard** in [Settings](#settings) to follow the top bar
activity instead. Dropping files always opens Shelf.

### Media

<img src="docs/preview-media.png" width="622" alt="The Media tab with a cover, a seek bar and playback buttons">

- Seek, skip, shuffle and repeat without leaving what you're doing. Hills roll along the seek bar while the music plays,
  in the accent colour of the theme or in shades of the cover. Pick one under **Player colors** in [Settings](#settings).
  Under **Seek bar** you can switch the hills for a wavy line, a plain one or a fingerprint: bars that record how
  loud the song is as you hear it. Songs keep their fingerprint until you log out.
- When a second app is playing, it shows up as a small button in the corner. Click it to switch.
- Click the cover to jump to the app that plays it.
- A title too long for the bar scrolls by, so you can read all of it.

### Utilities

<img src="docs/preview-utilities.png" width="622" alt="The Utilities tab with a timer and the clipboard history">

- A Pomodoro timer with quick presets, 25, 5 and 15 minutes by default.
- **Keep awake** stops the screen from blanking and the computer from suspending by itself, for 30 minutes, an hour or
  until you turn it off. A yellow dot in the top bar shows that it is on.
- **Notes** is one note that saves itself.
- **Calculator** does sums, brackets, powers and percentages. Press Enter to copy the result.
- **Units** converts length, weight, temperature, volume, area, speed, data and time. Pick the units, or type them, as in
  `10 km to mi`. Gallons, pints and cups are the US ones.
- **QR code** shows the last link you copied, or anything you type, to scan with your phone.

### Clipboard

The last 20 texts and 10 images you copied, filtered by text, links or images, with a search. Click one to copy it again.
Pin what you use often: pinned entries stay on top, and clearing the clipboard leaves them. A link can be shown as a QR code.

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

<img src="docs/preview-monitor.png" width="622" alt="The Monitor tab with processor, memory, temperature, network and local IP">

Home and Monitor share live processor, memory, storage and temperature readings. Monitor also shows the load of
every core, with efficiency and performance cores apart, the load of Apple and AMD GPUs, the temperature of each
component, network speed, local IP and fan controls where available. Stats polling stops when both views are closed.

### AI

<img src="docs/preview-ai.png" width="622" alt="The AI tab with the limits and usage of a provider, above an agent session">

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
- **Notes:** saved as plain text on your computer, in `~/.local/share/notchbar/note.txt`. QR codes are made on your computer too.
- **Shelf:** only the locations of the files are kept, in your session's runtime directory. Files leave your computer only
  when you share them with a device.
- **Animated covers:** off by default. When on, the artist and album of the current track are sent to Apple.
- **Weather:** your GNOME Weather location is sent to the weather service that GNOME uses.

## Settings

Click the gear beside the weather on Home or open **Extensions → Notchbar → Preferences**.

### Choose a view for each monitor

**Panel → Displays** lists every connected monitor. Expand one and choose its **Dropdown position**.
Notchbar remembers the choice by connector, so changing which monitor is primary keeps your choices in place.

| Position | What appears in the top bar |
| --- | --- |
| **Automatic** | **Center** on a display with a camera notch, **Right** on any other. |
| **Center** | Centers the button around the camera cutout or creates a simulated notch on a flat display. |
| **Right** | Shows a compact native Shell button at the far left of the app indicators. It opens the same dashboard without a separate tray service. |

For extra monitors, enable **Show on all displays** in Veme. For example, you can use **Center** on a laptop
and **Right** on an external monitor. Extra top bars keep the clock and weather on the left.

<img src="docs/preview-preferences.png" width="520" alt="Notchbar preferences with one expandable row per monitor in the Displays group">

### Settings reference

Preferences are stored under `org.gnome.shell.extensions.notchbar`.

| Key | What it does |
| --- | --- |
| `monitor-views` | Per-connector choices of `notch` or `indicator`. Unlisted connectors use Automatic. |
| `open-dashboard` | Open Home by default. Turn off to follow the top bar activity. Either way, the panel reopens on the last tab for a minute after it closes. |
| `animated-covers` | Look up moving covers on Apple Music (off by default). |
| `pill-priority` | Whether the top bar prioritizes AI agents (`ai`), waiting AI agents (`waiting`), or music (`music`). |
| `player-colors` | Whether the seek bar and music bars use the accent color of the theme (`theme`) or shades of the cover (`cover`). |
| `seek-bar-style` | What the seek bar looks like while music plays: rolling hills (`hills`), a wavy line (`wave`), a plain line (`line`) or bars that record the loudness of the song (`fingerprint`). |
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
spectrum on the right. The cover fills the whole left end of the notch and follows its rounded corner. Hover over it and
both move down into the panel as that opens, or turn off **Auto-expand on hover** to show the title under the bar instead. You can also move the system date and clock to the
left side of the top bar (**Move the clock to the left**) and hide the workspace dots (**Hide Activities**).

A simulated notch moves the clock to the left to keep the center clear.

## Works with your player

Spotify, Firefox, Celluloid, and anything else that shows up in GNOME's own media controls works right away over MPRIS.

## Install

Notchbar needs GNOME 51. The moving covers use `ffmpeg`, and the spectrum uses PipeWire's command line tools
(`pipewire-utils` on Fedora). Weather in Home and the top bar uses `libgweather` 4 (`GWeather-4.0` typelib,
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
make install-user                             # into ~/.local, with the device pictures in devices/ if you have any
make install DESTDIR="$pkgdir" PREFIX=/usr    # into a package
make check                                    # the tests, with gjs
make zip                                      # package with zip or bsdtar
```

It runs on `libsoup3` and `glycin` (`glycin-libs` on Fedora) with their GObject introspection data, next to the tools
above.
</details>

See the [UI guide](docs/ui.md) for the tab registry, shared widgets and multi-display lifecycle.

## Licence

[GPL-2.0-or-later](LICENSE). Notchbar is a fork of [Now Playing](https://github.com/FormalSnake/gnome-now-playing) by
Kyan de Sutter (FormalSnake), who first wrote the moving covers
[for DankMaterialShell](https://github.com/duxlabs-dev/dux-shell/pull/2918) and
[FormalShell](https://github.com/FormalStudio/FormalShell). See [NOTICE](NOTICE).
