import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {Cover, EdgeCover} from '../ui/cover.js';
import {playerAccent} from '../ui/playerColors.js';
import {WavySlider} from '../ui/wavySlider.js';
import {SECONDARY_OPACITY, button, clickable, clock, mode, placeholder, sensitive} from '../ui/controls.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

/**
 * The compact media tab: 72px cover, title/artist/album, transport controls in the
 * header, and the wavy seek bar below, plus a mini-pill in the header that
 * switches to the secondary player. With `edge`, for a card, the cover fills its side
 * instead, and the row of the times takes the buttons there is no room for. Driven from the outside like Panel: the
 * extension calls sync() on 'changed'/'sources', updateTime() on 'position'
 * and updateCover() when the artwork changes.
 */
export class MediaView {
    constructor({players, artwork, panel, settings, fingerprints, edge = false}) {
        this._edge = edge;
        this._fingerprints = fingerprints;
        this._settings = settings;
        this._players = players;
        this._panel = panel;
        this._dragging = false;
        this._syncing = false;
        this._timer = 0;
        this._track = null;
        this._secondary = null;

        this.actor = edge
            ? new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'np-media-view np-media-edge'})
            : new St.BoxLayout({orientation: VERTICAL, y_expand: true, style_class: 'np-media-view'});
        this.actor.connect('destroy', () => this._stopTimer());

        this._empty = placeholder('folder-music-symbolic', 'Nothing Playing');
        this.actor.add_child(this._empty);
        this._player = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-media-player', visible: false});
        if (!edge)
            this.actor.add_child(this._player);

        const header = new St.BoxLayout({style_class: 'np-header'});
        this._player.add_child(header);

        this.cover = edge ? new EdgeCover(artwork) : new Cover(artwork, false, 72);
        this.open = new St.Button({
            can_focus: true,
            track_hover: true,
            style_class: edge ? 'np-open-edge' : 'np-open',
            child: edge ? null : this.cover.actor,
        });
        this.open.connect('clicked', () => {
            this._panel.closeMenu();
            this._players.current?.raise();
        });
        clickable(this.open);
        if (edge) {
            this.open.set({x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.FILL, x_expand: true, y_expand: true});
            this.open.connect('notify::hover', () => (this.cover.actor.opacity = this.open.hover ? 215 : 255));
            this.actor.add_child(this.cover.actor);
            this.actor.add_child(this.open);
            // Beside the cover, on either side of it. Not a padding, which would not follow the text direction.
            const row = new St.BoxLayout({x_expand: true, y_expand: true});
            row.add_child(new St.Widget({style_class: 'np-edge-space'}));
            this._player.set({x_expand: true, y_align: CENTER});
            row.add_child(this._player);
            this.actor.add_child(row);
        } else {
            header.add_child(this.open);
        }

        this._labels = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER, x_expand: true});
        header.add_child(this._labels);
        this.title = new St.Label({style_class: 'np-title'});
        this.title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.artist = new St.Label({style_class: 'np-artist', opacity: SECONDARY_OPACITY});
        this.artist.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._labels.add_child(this.title);
        this._labels.add_child(this.artist);
        this.album = new St.Label({style_class: 'np-album', opacity: SECONDARY_OPACITY, visible: false});
        this.album.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._labels.add_child(this.album);

        // The other playing player, when there is one; clicking selects it.
        this._pillLabel = new St.Label({y_align: CENTER});
        this._pillLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._pill = button('Secondary player', () => {
            if (this._secondary)
                this._players.select(this._secondary.busName);
        }, 'button np-source', this._pillLabel);
        this._pill.visible = false;
        if (!edge)
            header.add_child(this._pill);

        this.controls = new St.BoxLayout({style_class: 'np-controls', y_align: CENTER});
        this.previous = button('Previous track', () => this._players.current?.previous());
        this.previous.child.icon_name = 'media-skip-backward-symbolic';
        this.toggle = button('Play', () => this._players.current?.toggle());
        this.toggle.style_class = 'icon-button default';
        this.next = button('Next track', () => this._players.current?.next());
        this.next.child.icon_name = 'media-skip-forward-symbolic';
        const style = edge ? 'icon-button flat np-small' : 'icon-button flat';
        this.shuffle = button('Shuffle', () => this._players.current?.toggleShuffle(), style);
        this.repeat = button('Repeat', () => this._players.current?.cycleRepeat(), style);
        if (!edge)
            this.controls.add_child(new St.Bin({style_class: 'np-mode', child: this.shuffle}));
        this.controls.add_child(this.previous);
        this.controls.add_child(this.toggle);
        this.controls.add_child(this.next);
        if (!edge)
            this.controls.add_child(new St.Bin({style_class: 'np-mode', child: this.repeat}));
        header.add_child(this.controls);

        this.slider = new WavySlider();
        this.slider.add_style_class_name('np-seek');
        this.slider.setAccent(playerAccent(settings, artwork));
        this.slider.setStyle(settings.get_string('seek-bar-style'));
        settings.connectObject('changed::seek-bar-style', () => {
            this.slider.setStyle(settings.get_string('seek-bar-style'));
            // Only while the song and the view run: a closed panel must not animate.
            if (this._timer)
                this.sync();
        }, this.slider);
        this.slider.accessible_name = 'Playback position';
        this._seekRow = new St.Bin({child: this.slider, style_class: 'np-seek-row'});
        this._player.add_child(this._seekRow);
        this.slider.connect('key-focus-in', () => this._seekRow.add_style_pseudo_class('focus'));
        this.slider.connect('key-focus-out', () => this._seekRow.remove_style_pseudo_class('focus'));
        this.slider.connect('drag-begin', () => {
            this._dragging = true;
            this._dragTrack = this._track;
        });
        this.slider.connect('notify::value', () => {
            if (this._syncing)
                return;
            if (this._dragging)
                this.updateTime();
            else
                this._seek();
        });
        this.slider.connect('drag-end', () => {
            this._dragging = false;
            if (this._dragTrack === this._track)
                this._seek();
            this._dragTrack = null;
            this.updateTime();
        });

        const row = new St.BoxLayout({style_class: 'np-times'});
        // Both times expand alike, to keep what is between them in the middle.
        const time = align => new St.Label({
            x_expand: true, x_align: align, y_align: CENTER, opacity: SECONDARY_OPACITY,
        });
        this._elapsed = time(Clutter.ActorAlign.START);
        this._remaining = time(Clutter.ActorAlign.END);
        row.add_child(this._elapsed);
        if (edge) {
            for (const actor of [this.shuffle, this._pill, this.repeat])
                row.add_child(actor);
        }
        row.add_child(this._remaining);
        this._player.add_child(row);
    }

    landings(tab) {
        if (tab === 'media' && this.hasTrack)
            // Only a square cover can turn into the one of the bar. That one dissolves into the edge cover.
            return [{to: this.cover.actor, same: !this._edge}, {to: this.controls}];
        return null;
    }

    get hasTrack() {
        return this._player.visible;
    }

    get isDragging() {
        return !!this._dragging;
    }

    updateCover(artwork) {
        this.cover.sync(artwork);
        this.slider.setAccent(playerAccent(this._settings, artwork));
    }

    syncSources() {
        const player = this._players.current;
        this._secondary = this._players.sources.find(p => p !== player) ?? null;
        this._pill.visible = !!this._secondary;
        if (this._secondary) {
            this._pillLabel.text = this._secondary.identity || 'Player';
            this._pill.accessible_name = `Switch to ${this._pillLabel.text}`;
        }
    }

    sync() {
        this._stopTimer();
        const player = this._players.current;
        this.syncSources();

        this._player.visible = !!player?.title;
        this._empty.visible = !player?.title;
        if (!player?.title) {
            this._track = null;
            this.slider.setPlaying(false, false);
            this.slider.setFingerprint(null);
            return;
        }
        const {title, artist, album, length, playing, canSeek, identity} = player;
        if (this._track?.player !== player || this.title.text !== title ||
            this.artist.text !== artist || this._track.length !== length) {
            this._track = {player, length};
            player.refreshPosition();
            this.title.text = title;
            this.artist.text = artist;
            this.artist.visible = !!artist;
        }
        // The card on Home has no room for a third line, and a single often has its own name as the album.
        this.album.text = album;
        this.album.visible = !this._edge && !!album && album !== title;
        this.open.accessible_name = identity ? `Open ${identity}` : 'Open player';
        this.toggle.child.icon_name = playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this.toggle.accessible_name = playing ? 'Pause' : 'Play';
        const {shuffle, repeat} = player;
        mode(this.shuffle, shuffle, shuffle ? 'Shuffle on' : 'Shuffle off', 'media-playlist-shuffle-symbolic');
        mode(this.repeat, repeat && repeat !== 'None', `Repeat ${repeat === 'None' ? 'off' : repeat?.toLowerCase()}`,
            repeat === 'Track' ? 'media-playlist-repeat-song-symbolic' : 'media-playlist-repeat-symbolic');
        sensitive(this.previous, player.canPrevious);
        sensitive(this.toggle, player.canToggle);
        sensitive(this.next, player.canNext);
        this._seekRow.visible = this._elapsed.visible = this._remaining.visible = length > 0;
        this.slider.reactive = this.slider.can_focus = canSeek;
        this.slider.set_cursor_type(canSeek ? Clutter.CursorType.POINTER : Clutter.CursorType.DEFAULT);
        this.slider.accessible_role = canSeek ? Atk.Role.SLIDER : Atk.Role.LEVEL_BAR;
        if (canSeek)
            this.slider.remove_style_class_name('np-readonly');
        else
            this.slider.add_style_class_name('np-readonly');
        const settings = St.Settings.get();
        const animate = settings.enable_animations && !settings.reduced_motion;
        this.slider.setFingerprint(length > 0 ? this._fingerprints.of(player) : null);
        this.slider.setPlaying(playing && length > 0, animate);
        this.updateTime();
        if (playing && length > 0) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this.updateTime();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _seek() {
        const player = this._players.current;
        if (player?.canSeek)
            player.seek(this.slider.value * player.length);
    }

    updateTime() {
        const player = this._players.current;
        if (!player?.length)
            return;
        const position = this._dragging ? this.slider.value * player.length : player.position;
        if (!this._dragging) {
            this._syncing = true;
            this.slider.value = position / player.length;
            // The slider adds a scroll step to the value it last had from the user, not to this one.
            this.slider._unsnappedValue = this.slider.value;
            this._syncing = false;
        }
        this._elapsed.text = clock(position);
        this._remaining.text = `−${clock(Math.ceil(player.length - position))}`;
    }

    stop() {
        this._stopTimer();
        this._dragging = false;
        this.slider.setPlaying(false, false);
    }

    _stopTimer() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    destroy() {
        this._stopTimer();
        this._track = null;
        this._secondary = null;
        this.actor.destroy();
    }
}
