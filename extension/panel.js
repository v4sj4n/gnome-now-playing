import Atk from 'gi://Atk';
import Cairo from 'cairo';
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const CENTER = Clutter.ActorAlign.CENTER;
const VERTICAL = Clutter.Orientation.VERTICAL;

function clock(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const pad = n => String(n).padStart(2, '0');
    return `${hours ? hours + ':' + pad(minutes) : minutes}:${pad(Math.floor(seconds) % 60)}`;
}

const WavySlider = GObject.registerClass(
class NowPlayingWavySlider extends Slider {
    _init() {
        super._init(0);
        this._phase = 0;
        this._amp = 0;
        this._playing = false;
        this._tickId = 0;
        this.connect('destroy', () => this._stopWave());
    }

    setPlaying(playing, animate) {
        const active = !!(playing && animate);
        if (this._playing === active && (active || !animate))
            return;
        this._playing = active;
        if (!animate) {
            this._stopWave();
            this._amp = 0;
            this.queue_repaint();
            return;
        }
        if (!this._tickId) {
            let last = GLib.get_monotonic_time();
            this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                const now = GLib.get_monotonic_time();
                const dt = Math.min(0.1, (now - last) / 1e6);
                last = now;
                const target = this._playing ? 1 : 0;
                const step = dt / 0.22;
                if (this._amp < target)
                    this._amp = Math.min(target, this._amp + step);
                else if (this._amp > target)
                    this._amp = Math.max(target, this._amp - step);
                if (this._amp > 0.001)
                    this._phase = (this._phase + dt * 5.2) % (2 * Math.PI);
                this.queue_repaint();
                if (!this._playing && this._amp <= 0.001) {
                    this._tickId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _stopWave() {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const themeNode = this.get_theme_node();
        const [width, height] = this.get_surface_size();
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
        const cy = height / 2;
        const pad = Math.max(this._handleRadius, 4 * scale);
        const trackW = Math.max(0, width - 2 * pad);
        const progress = Math.clamp(this._value / (this._maxValue || 1), 0, 1);
        const startX = rtl ? width - pad : pad;
        const endX = rtl ? pad : width - pad;
        const handleX = rtl ? startX - trackW * progress : startX + trackW * progress;
        const stroke = 3 * scale;

        cr.setLineCap(Cairo.LineCap.ROUND);
        cr.setLineJoin(Cairo.LineJoin.ROUND);
        cr.setLineWidth(stroke);

        const bgColor = this._barLevelColor ?? themeNode.get_color('-barlevel-background-color');
        const activeColor = this._barLevelActiveColor ?? themeNode.get_color('-barlevel-active-background-color');

        // Remaining straight track
        if (Math.abs(endX - handleX) > 0.5) {
            cr.setSourceColor(bgColor);
            cr.moveTo(handleX, cy);
            cr.lineTo(endX, cy);
            cr.stroke();
        }

        // Played wavy track
        const span = Math.abs(handleX - startX);
        if (span > 0.5) {
            const amp = 3.2 * scale * this._amp;
            const lambda = 20 * scale;
            const step = 1.5 * scale;
            const dir = rtl ? -1 : 1;
            const k = 2 * Math.PI / lambda;
            const taperWidth = 5 * scale;

            cr.setSourceColor(activeColor);
            cr.moveTo(startX, cy);
            if (amp <= 0.1) {
                cr.lineTo(handleX, cy);
            } else {
                for (let d = step; d < span; d += step) {
                    const taper = Math.min(1, d / taperWidth, (span - d) / taperWidth);
                    cr.lineTo(startX + dir * d, cy + amp * taper * Math.sin(d * k - this._phase));
                }
                cr.lineTo(handleX, cy);
            }
            cr.stroke();
        }

        // Vertical pill thumb (Samsung / Android media player style)
        if (this._handleRadius > 0) {
            const pillW = 4 * scale;
            const pillH = Math.min(height - 2 * scale, Math.max(12 * scale, 2 * this._handleRadius));
            const r = pillW / 2;
            const x = handleX - pillW / 2;
            const y = cy - pillH / 2;
            cr.setSourceColor(themeNode.get_foreground_color());
            cr.newSubPath();
            cr.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
            cr.arc(x + pillW - r, y + r, r, 1.5 * Math.PI, 2 * Math.PI);
            cr.arc(x + pillW - r, y + pillH - r, r, 0, 0.5 * Math.PI);
            cr.arc(x + r, y + pillH - r, r, 0.5 * Math.PI, Math.PI);
            cr.closePath();
            cr.fill();
        }

        cr.$dispose();
    }
});

export class Cover {
    constructor(artwork, small) {
        const size = small ? 20 : 92;
        const radius = small ? 4 : 14;
        this.actor = new St.Widget({
            layout_manager: new Clutter.BinLayout(),
            style: `width: ${size}px; height: ${size}px; border-radius: ${radius}px;`,
            style_class: small ? 'np-thumb' : 'np-cover',
            x_expand: false, y_expand: false,
            y_align: CENTER,
        });
        this._note = new St.Icon({icon_name: 'audio-x-generic-symbolic', x_align: CENTER, y_align: CENTER});
        this._image = new St.Widget({content: artwork.content, x_expand: true, y_expand: true});
        this._image.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);

        // Clutter 51 pads its offscreen texture by two logical pixels before the actor and one after it.
        const mask = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, null, `
            float side = ${size}.0;
            float r = ${radius}.0;
            vec2 xy = cogl_tex_coord0_in.xy * (side + 3.0) - 2.0;
            vec2 p = abs(xy - side * 0.5) - (side * 0.5 - r);
            float d = length(max(p, vec2(0.0))) + min(max(p.x, p.y), 0.0) - r;
            float pixel = fwidth(xy.x);
            cogl_color_out.rgb = mix(cogl_color_out.rgb, vec3(cogl_color_out.a),
                0.09 * smoothstep(-1.5 * pixel, -0.5 * pixel, d));
            cogl_color_out *= 1.0 - smoothstep(-0.5 * pixel, 0.5 * pixel, d);
        `);
        this._image.add_effect(Clutter.ShaderEffect.new_with_snippet(mask));
        this.actor.add_child(this._image);
        this.actor.add_child(this._note);
        this.sync(artwork);
    }

    sync(artwork) {
        this._note.visible = !artwork.hasCover;
        this._image.visible = artwork.hasCover;
    }
}

function button(name, action, style = 'icon-button np-control', child = new St.Icon()) {
    const actor = new St.Button({
        can_focus: true,
        track_hover: true,
        style_class: `np-button ${style}`,
        accessible_name: name,
        y_align: CENTER,
        child,
    });
    actor.set_pivot_point(0.5, 0.5);
    actor.connect('notify::pressed', () => {
        const scale = actor.pressed && !St.Settings.get().reduced_motion ? 0.96 : 1;
        actor.ease({scale_x: scale, scale_y: scale, duration: 100, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    });
    actor.connect('clicked', () => {
        if (actor.reactive)
            action();
    });
    return actor;
}

function sensitive(actor, enabled) {
    actor.reactive = actor.can_focus = enabled;
    actor.opacity = enabled ? 255 : 160;
}

function mode(actor, state, name, icon) {
    actor.visible = state !== null;
    actor.checked = !!state;
    actor.accessible_name = name;
    actor.child.icon_name = icon;
}

function appIcon(player, size) {
    return player?.app?.create_icon_texture(size) ??
        new St.Icon({icon_name: 'audio-x-generic-symbolic', icon_size: size});
}

class Sources {
    constructor(players) {
        this._players = players;
        const label = new St.BoxLayout({style_class: 'np-source-label'});
        this._icon = new St.Bin({y_align: CENTER});
        this._name = new St.Label({y_align: CENTER});
        this._name.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this._arrow = new St.Icon({icon_size: 12});
        label.add_child(this._icon);
        label.add_child(this._name);
        label.add_child(this._arrow);
        this.button = button('Source', () => this.expand(!this.list.visible), 'np-source', label);
        this.button.x_align = CENTER;
        this.list = new St.ScrollView({
            style_class: 'np-sources vfade',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            visible: false,
        });
        this._rows = new St.BoxLayout({orientation: VERTICAL});
        this.list.set_child(this._rows);
        this.expand(false);
    }

    expand(open) {
        if (!open && global.stage.key_focus && this.list.contains(global.stage.key_focus))
            this.button.grab_key_focus();
        this.list.visible = open;
        this._label();
        if (open) {
            this.list.vadjustment.value = 0;
            if (this.button.has_key_focus())
                this._rows.get_first_child().grab_key_focus();
        }
    }

    _label() {
        const open = this.list.visible;
        this._arrow.icon_name = open ? 'pan-up-symbolic' : 'pan-down-symbolic';
        this.button.accessible_name = `Source, ${this._name.text}, ${open ? 'expanded' : 'collapsed'}`;
    }

    sync() {
        const {sources, current} = this._players;
        const selected = sources.find(({busName}) => busName === this._players.selected)?.busName ?? '';
        if (sources.length < 2) {
            this.expand(false);
            this.button.hide();
            this._current = null;
            this._rows.destroy_all_children();
            return;
        }
        this.button.show();
        this._name.text = current.identity || 'Source';
        this._label();
        if (this._current !== current) {
            this._current = current;
            this._icon.child = appIcon(current, 16);
        }

        const rows = new Map(this._rows.get_children().map(row => [row.busName, row]));
        for (const player of [null, ...sources]) {
            const busName = player?.busName ?? '';
            const row = rows.get(busName) ?? this._add(player);
            rows.delete(busName);
            row.nameLabel.text = player ? player.identity || 'Player' : 'Automatic';
            row.track.text = player?.title ?? '';
            row.playing.visible = !!player?.playing;
            row.mark.opacity = selected === busName ? 255 : 0;
            row.accessible_name = [row.nameLabel.text, row.track.text,
                row.playing.visible && 'playing', row.mark.opacity && 'selected'].filter(Boolean).join(', ');
        }
        for (const row of rows.values()) {
            if (row.has_key_focus())
                this.button.grab_key_focus();
            row.destroy();
        }
    }

    _add(player) {
        const busName = player?.busName ?? '';
        const line = new St.BoxLayout({style_class: 'np-source-name', x_expand: true});
        const row = button('', () => {
            this.expand(false);
            this._players.select(busName);
        }, 'np-choice', line);
        row.busName = busName;
        row.mark = new St.Icon({icon_name: 'object-select-symbolic', icon_size: 16});
        line.add_child(row.mark);
        if (player)
            line.add_child(new St.Bin({child: appIcon(player, 24), y_align: CENTER}));
        const labels = new St.BoxLayout({orientation: VERTICAL, x_expand: true, y_align: CENTER});
        row.nameLabel = new St.Label();
        row.track = new St.Label({style_class: 'np-source-track', visible: !!player, opacity: 225});
        labels.add_child(row.nameLabel);
        labels.add_child(row.track);
        line.add_child(labels);
        row.playing = new St.Icon({icon_name: 'media-playback-start-symbolic', icon_size: 16});
        line.add_child(row.playing);
        row.connect('key-focus-in', () => ensureActorVisibleInScrollView(this.list, row));
        this._rows.add_child(row);
        return row;
    }
}

export class Panel {
    constructor(menu, players, artwork) {
        this._menu = menu;
        this._players = players;
        menu.actor.add_style_class_name('np-boxpointer');
        menu.actor.reactive = true;
        menu.actor.track_hover = true;
        menu.box.track_hover = true;
        menu.box.add_style_class_name('np-panel');
        menu.box.add_style_class_name('bms-popup-blur-target');
        menu.box.add_style_class_name('bms-redraw-blur-instant');
        const box = new St.BoxLayout({orientation: VERTICAL, style_class: 'np-content'});
        this._box = box;
        menu.box.add_child(box);
        box.connect('destroy', () => {
            this._stopTimer();
        });
        const header = new St.BoxLayout({style_class: 'np-header'});
        box.add_child(header);
        this.cover = new Cover(artwork, false);
        this.open = new St.Button({can_focus: true, track_hover: true, style_class: 'np-open', child: this.cover.actor});
        this.open.connect('clicked', () => {
            menu.close();
            players.current?.raise();
        });
        header.add_child(this.open);

        this._labels = new St.BoxLayout({orientation: VERTICAL, y_align: CENTER, x_expand: true});
        header.add_child(this._labels);
        this.title = new St.Label({style_class: 'np-title'});
        this.title.clutter_text.line_wrap = true;
        this.title.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
        this.title.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        this.artist = new St.Label({style_class: 'np-artist'});
        this.album = new St.Label({style_class: 'np-album', opacity: 225});
        this._labels.add_child(this.title);
        this._labels.add_child(this.artist);
        this._labels.add_child(this.album);

        this.slider = new WavySlider();
        this.slider.add_style_class_name('np-seek');
        this.slider.accessible_name = 'Playback position';
        this._seekRow = new St.Bin({child: this.slider, style_class: 'np-seek-row'});
        box.add_child(this._seekRow);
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
                const settings = St.Settings.get();
        const animate = settings.enable_animations && !settings.reduced_motion;
        this.slider.setPlaying(playing && length > 0, animate);
        this.updateTime();
            else
                this._seek();
        });
        this.slider.connect('drag-end', () => {
            this._dragging = false;
            if (this._dragTrack === this._track)
                this._seek();
            this._dragTrack = null;
            const settings = St.Settings.get();
        const animate = settings.enable_animations && !settings.reduced_motion;
        this.slider.setPlaying(playing && length > 0, animate);
        this.updateTime();
        });

        this.sources = new Sources(players);
        // The clocks change width independently. Centre the source on the whole row.
        const row = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'np-times', opacity: 225});
        this._times = new St.BoxLayout({x_expand: true, y_align: CENTER});
        this._elapsed = new St.Label({x_expand: true});
        this._remaining = new St.Label();
        this._times.add_child(this._elapsed);
        this._times.add_child(this._remaining);
        row.add_child(this._times);
        row.add_child(this.sources.button);
        box.add_child(row);

        const controls = new St.BoxLayout({style_class: 'np-controls', x_align: CENTER});
        this.previous = button('Previous track', () => players.current?.previous());
        this.previous.child.icon_name = 'media-skip-backward-symbolic';
        this.toggle = button('Play', () => players.current?.toggle());
        this.toggle.add_style_class_name('np-toggle');
        this.next = button('Next track', () => players.current?.next());
        this.next.child.icon_name = 'media-skip-forward-symbolic';
        this.shuffle = button('Shuffle', () => players.current?.toggleShuffle());
        this.repeat = button('Repeat', () => players.current?.cycleRepeat());
        controls.add_child(new St.Bin({style_class: 'np-mode', child: this.shuffle}));
        controls.add_child(this.previous);
        controls.add_child(this.toggle);
        controls.add_child(this.next);
        controls.add_child(new St.Bin({style_class: 'np-mode', child: this.repeat}));
        box.add_child(controls);
        box.add_child(this.sources.list);
        menu.box.connect('style-changed', () => this._colors(artwork));
        menu.box.connect('notify::mapped', () => {
            if (menu.box.mapped)
                this._colors(artwork);
            else
                this.sources.expand(false);
        });
    }

    get isDragging() {
        return !!this._dragging;
    }

    updateCover(artwork) {
        this.cover.sync(artwork);
        this._colors(artwork);
    }

    _colors(artwork) {
        if (!this._menu.box.mapped)
            return;
        const node = this._menu.box.get_theme_node();
        const {red, green, blue} = node.get_foreground_color();
        const fg = [red, green, blue];
        const light = 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
        const paper = light ? 255 : 0;
        const glass = this._menu.box.has_style_class_name('bms-popup-liquid-glass');
        if (node.get_background_color().alpha === 0) {
            if (light) {
                this._box.style = `color: rgb(${fg}); ` +
                    `background-gradient-direction: vertical; ` +
                    `background-gradient-start: rgba(255,255,255,${glass ? 0.58 : 0.48}); ` +
                    `background-gradient-end: rgba(255,255,255,${glass ? 0.42 : 0.30}); ` +
                    `border: 1px solid rgba(255,255,255,0.55); ` +
                    `box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.7);`;
            } else {
                this._box.style = `color: rgb(${fg}); ` +
                    `background-gradient-direction: vertical; ` +
                    `background-gradient-start: rgba(255,255,255,${glass ? 0.13 : 0.10}); ` +
                    `background-gradient-end: rgba(20,22,28,${glass ? 0.28 : 0.20}); ` +
                    `border: 1px solid rgba(255,255,255,0.18); ` +
                    `box-shadow: inset 0 1px 0 0 rgba(255,255,255,0.22);`;
            }
        } else {
            this._box.style = null;
        }
        this._box.style_class = `np-content ${light ? 'np-light' : 'np-dark'}`;
        const accent = artwork.accent === '#ffffff' ? fg
            : artwork.accent.slice(1).match(/../g).map(hex => parseInt(hex, 16));
        const mix = light ? 0.27 : 0.48;
        const fill = accent.map((value, i) => Math.round(value * mix + fg[i] * (1 - mix)));
        this.slider.style = `color: rgb(${fg}); -barlevel-background-color: rgba(${fg},0.24);
            -barlevel-active-background-color: rgb(${fill});`;
        this.toggle.style = `background-color: rgb(${fg}); color: rgb(${paper},${paper},${paper});`;
    }

    syncSources() {
        if (this._menu.isOpen)
            this._keepFocus(() => this.sources.sync());
    }

    /** A control that hides takes the focus with it, and Tab then does nothing. */
    _keepFocus(update) {
        const focus = global.stage.key_focus;
        update();
        if (focus && !global.stage.key_focus)
            this.open.grab_key_focus();
    }

    _stopTimer() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    sync() {
        this._keepFocus(() => this._sync());
    }

    _sync() {
        this._stopTimer();
        const player = this._players.current;
        if (!this._menu.isOpen || !player?.title) {
            this._track = null;
            this.slider.setPlaying(false, false);
            return;
        }
        const {title, artist, album, length, playing, canSeek, identity} = player;
        if (this._track?.player !== player || this.title.text !== title || this.album.text !== album ||
            this.artist.text !== artist || this._track.length !== length) {
            if (this._track && !St.Settings.get().reduced_motion) {
                this._labels.opacity = 130;
                this._labels.ease({opacity: 255, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            }
            this._track = {player, length};
            player.refreshPosition();
            this.title.text = title;
            this.artist.text = artist;
            this.artist.visible = !!artist;
            this.album.text = album;
            this.album.visible = !!album && album !== title && album !== artist;
        }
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
        this._seekRow.visible = this._times.visible = length > 0;
        this.slider.reactive = this.slider.can_focus = canSeek;
        this.slider.accessible_role = canSeek ? Atk.Role.SLIDER : Atk.Role.LEVEL_BAR;
        if (canSeek)
            this.slider.remove_style_class_name('np-readonly');
        else
            this.slider.add_style_class_name('np-readonly');
        const settings = St.Settings.get();
        const animate = settings.enable_animations && !settings.reduced_motion;
        this.slider.setPlaying(playing && length > 0, animate);
        this.updateTime();
        if (playing && length > 0) {
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                const settings = St.Settings.get();
        const animate = settings.enable_animations && !settings.reduced_motion;
        this.slider.setPlaying(playing && length > 0, animate);
        this.updateTime();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _seek() {
        const player = this._players.current;
        if (this._menu.isOpen && player?.canSeek)
            player.seek(this.slider.value * player.length);
    }

    updateTime() {
        const player = this._players.current;
        if (!this._menu.isOpen || !player?.length)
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
}
