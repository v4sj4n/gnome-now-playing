import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GObject from 'gi://GObject';
import St from 'gi://St';

const CENTER = Clutter.ActorAlign.CENTER;

export class Cover {
    constructor(artwork, small, size = small ? 20 : 72) {
        const radius = small ? 4 : 10;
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

// Of the notch, in pixels at scale 1: its horizontal padding, its border and its corners within that.
const NOTCH_PADDING = 10;
const NOTCH_BORDER = 1;
const NOTCH_RADIUS = 14;

// Takes the room of the cover that is within the padding of the notch, and gives the cover all of it.
const NotchCoverSlot = GObject.registerClass(
class NotchbarNotchCoverSlot extends St.Widget {
    vfunc_allocate(box) {
        this.set_allocation(box);
        const child = this.get_first_child();
        if (!child)
            return;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const side = Math.max(0, box.get_height() - NOTCH_BORDER * scale);
        const outside = (NOTCH_PADDING - NOTCH_BORDER) * scale;
        const rtl = this.get_text_direction() === Clutter.TextDirection.RTL;
        const x = rtl ? box.get_width() + outside - side : -outside;
        child.allocate(new Clutter.ActorBox({x1: x, y1: 0, x2: x + side, y2: side}));
        this.onPlaced?.(side / scale, rtl);
    }
});

/** The cover as the end of the notch: as high as that is, up to its edge and with its corner. */
export class NotchCover {
    constructor(artwork) {
        this.actor = new NotchCoverSlot({style_class: 'np-notch-cover', y_align: Clutter.ActorAlign.FILL});
        this.picture = new St.Widget({layout_manager: new Clutter.BinLayout(), style_class: 'np-thumb'});
        this._note = new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            x_align: CENTER, y_align: CENTER, x_expand: true, y_expand: true,
        });
        this._image = new St.Widget({content: artwork.content, x_expand: true, y_expand: true});
        this._image.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);
        this.picture.add_child(this._image);
        this.picture.add_child(this._note);
        this.actor.add_child(this.picture);

        // The offscreen texture has the same padding as that of Cover.
        const mask = Clutter.ShaderEffect.new_with_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, `
            uniform float np_side;
            uniform float np_flip;
        `, `
            float r = ${NOTCH_RADIUS}.0;
            vec2 xy = cogl_tex_coord0_in.xy * (np_side + 3.0) - 2.0;
            float x = mix(xy.x, np_side - xy.x, np_flip);
            vec2 p = vec2(r - x, xy.y - np_side + r);
            float d = length(max(p, vec2(0.0))) + min(max(p.x, p.y), 0.0) - r;
            float pixel = fwidth(xy.y);
            cogl_color_out *= 1.0 - smoothstep(-0.5 * pixel, 0.5 * pixel, d);
        `));
        this.picture.add_effect(mask);
        this.actor.onPlaced = (side, rtl) => {
            mask.set_uniform_float('np_side', 1, [side]);
            mask.set_uniform_float('np_flip', 1, [rtl ? 1 : 0]);
        };
        this.sync(artwork);
    }

    sync(artwork) {
        this._note.visible = !artwork.hasCover;
        this._image.visible = artwork.hasCover;
    }
}

// Of the edge cover, in pixels at scale 1. The card's corners have a radius of 16, with a border of 1.
const EDGE_WIDTH = 200;
const EDGE_RADIUS = 15;
const EDGE_NOTE = 44;

/** The cover along the side of a card: as high as that is, with its corners, and fading into it. */
export class EdgeCover {
    constructor(artwork) {
        // Its height comes from the card alone.
        this.actor = new St.Widget({
            style_class: 'np-edge-cover',
            style: `width: ${EDGE_WIDTH}px;`,
            clip_to_allocation: true,
            min_height: 0,
            natural_height: 0,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.FILL,
            x_expand: true,
            y_expand: true,
        });
        this._image = new St.Widget({
            content: artwork.content,
            style: `width: ${EDGE_WIDTH}px; height: ${EDGE_WIDTH}px;`,
        });
        this._image.set_content_scaling_filters(Clutter.ScalingFilter.TRILINEAR, Clutter.ScalingFilter.LINEAR);
        this._note = new St.Icon({icon_name: 'audio-x-generic-symbolic', style: `icon-size: ${EDGE_NOTE}px;`});
        this.actor.add_child(this._image);
        this.actor.add_child(this._note);

        // The offscreen texture has the same padding as that of Cover.
        this._mask = Clutter.ShaderEffect.new_with_snippet(Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, `
            uniform vec2 np_size;
            uniform float np_radius;
            uniform float np_flip;
        `, `
            vec2 xy = cogl_tex_coord0_in.xy * (np_size + 3.0) - 2.0;
            float x = mix(xy.x, np_size.x - xy.x, np_flip);
            vec2 p = vec2(np_radius - x, abs(xy.y - np_size.y * 0.5) - np_size.y * 0.5 + np_radius);
            float d = length(max(p, vec2(0.0))) + min(max(p.x, p.y), 0.0) - np_radius;
            float pixel = fwidth(xy.y);
            cogl_color_out *= (1.0 - smoothstep(-0.5 * pixel, 0.5 * pixel, d)) *
                (1.0 - smoothstep(0.35, 0.98, x / np_size.x));
        `));
        this.actor.add_effect(this._mask);
        this.actor.connect('notify::allocation', () => this._place());
        this.sync(artwork);
    }

    // The middle of the picture shows. A translation, as this must not ask for another layout.
    _place() {
        const {width, height} = this.actor;
        if (!(width > 0 && height > 0))
            return;
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this._image.translation_y = Math.round((height - EDGE_WIDTH * scale) / 2);
        this._note.translation_x = Math.round((width * 0.75 - EDGE_NOTE * scale) / 2);
        this._note.translation_y = Math.round((height - EDGE_NOTE * scale) / 2);
        const set = (name, ...values) => this._mask.set_uniform_float(name, values.length, values);
        set('np_size', width / scale, height / scale);
        set('np_radius', EDGE_RADIUS);
        set('np_flip', this.actor.get_text_direction() === Clutter.TextDirection.RTL ? 1 : 0);
    }

    sync(artwork) {
        this._note.visible = !artwork.hasCover;
        this._image.visible = artwork.hasCover;
    }
}
