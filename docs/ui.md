# Notchbar UI guide

| To change | Start here |
| --- | --- |
| Tab order, icon, name or view class | `extension/panel.js` → `TABS` |
| Tab selector and the liquid behind the selected tab | `extension/ui/tabBar.js`, with its springs in `extension/services/liquidTabs.js` |
| Dashboard layout and shortcuts | `extension/tabs/dashboardView.js` |
| Player and seek behavior | `extension/tabs/mediaView.js` and `extension/ui/wavySlider.js` |
| Bars of the fingerprint seek bar | `extension/services/fingerprints.js`, fed by `extension/spectrum.js` |
| Shared timer, weather button and meters | `extension/ui/timerCard.js`, `weather.js` and `systemMeters.js` |
| Collapsed button and hover behavior | `extension/ui/pill.js` and `popupHover.js` |
| Popup placement | `extension/notch.js` for the primary display, `extension/extraNotches.js` for Veme bars |
| Monitor choices | `extension/ui/displayPreferences.js` and `extension/services/displayMode.js` |
| Shell styling | `extension/stylesheet.css` with Veme colours scoped to `.np-veme`, and `.np-veme-light` for its light style |
| Colours of the seek bar and music bars | `extension/ui/playerColors.js` and `tones()` in `extension/services/wave.js` |

## Adding a tab

1. Create a view under `extension/tabs/`. Its constructor accepts the panel context. Destructure the services it uses and expose the root St widget as `actor`.
2. Import the class in `panel.js` and add one entry to `TABS`. Use `panel.setTab(name)` to navigate from another view. Import shared widgets from `ui/` to avoid circular imports.
3. Use `start()` and `stop()` for work needed only while mapped. The panel calls `stop()` on tab changes and close. Use `destroy()` for final cleanup. Bind persistent signals to their actor with `connectObject` or disconnect them explicitly.
4. Use `sync()` to refresh state on open. Player views also receive `syncSources()`, `updateCover(artwork)` and `updateTime()`. Expose `isDragging` when a slider should hold the popup open.
5. Run `make check` and `make zip`. In GNOME 51, check the idle and active states, keyboard focus, long labels, tab switching and closing during playback. Test both monitor choices with Veme’s extra top bars enabled.

## Ownership

The extension creates services once in `extension.js`. All panels receive the same `panelServices` object. Each display owns separate widgets. Home and Monitor share the stats poller through `start(this)` and `stop(this)`. Only Monitor starts fan polling. Home shows counts for the clipboard and shelf, keeping their contents in the detailed views.

GTK preferences run in a separate process. Keep Shell imports out of preference modules and share settings through the schema. Monitor choices are keyed by connector, so switching the primary display keeps each port’s choice.
