import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {
    NOISE_LUT_SIZE,
    ORBIT_GLSL_CODE,
    ORBIT_GLSL_DECLARATIONS,
    ORBIT_LUT_GLSL_CODE,
    ORBIT_LUT_GLSL_DECLARATIONS,
    ORBIT_PLUME_COUNT,
    PALETTE_UNIFORM_NAMES,
    WATERCOLOR_GLSL_CODE,
    WATERCOLOR_GLSL_DECLARATIONS,
    WATERCOLOR_LUT_GLSL_CODE,
    WATERCOLOR_LUT_GLSL_DECLARATIONS,
    buildNoiseLutBytes,
    computeParallaxDrifts,
    createOrbitProjector,
    resolvePaletteFlat46,
    resolvePaletteVec4s,
} from './shader.js';

const IS_FR = GLib.get_language_names().some(l => l.toLowerCase().startsWith('fr'));
const T = (en, fr) => (IS_FR ? fr : en);

// Preserve smooth watercolor phase across Lock Screen disable() -> enable() cycles
let _savedTimeSec = 0.0;

const PALETTES = [
    {slug: 'aquarelle',  name: 'Lavis Aquarelle',  dotDark: '#5da9e9', dotLight: '#d97248', swatches: ['#2f6ee5', '#e89b5a', '#c95c48']},
    {slug: 'sumie',      name: 'Lavis Sumi-e',     dotDark: '#dec074', dotLight: '#855e1a', swatches: ['#525666', '#d9b355', '#8c8984']},
    {slug: 'botanique',  name: 'Lavis Botanique',  dotDark: '#52c4a0', dotLight: '#3f8a67', swatches: ['#2e9678', '#77b887', '#c9a66b']},
    {slug: 'cyanotype',  name: 'Lavis Cyanotype',  dotDark: '#38b6d9', dotLight: '#2c6eb5', swatches: ['#1c6ec4', '#26b0c4', '#d4b578']},
    {slug: 'crepuscule', name: 'Lavis Crépuscule', dotDark: '#9a6be8', dotLight: '#a64d84', swatches: ['#7a48d6', '#d15a8e', '#e5b25c']},
    {slug: 'sakura',     name: 'Lavis Sakura',     dotDark: '#eb7aa4', dotLight: '#cc5278', swatches: ['#e56b96', '#f0a68b', '#6bb078']},
    {slug: 'boreal',     name: 'Lavis Boréal',     dotDark: '#33d1a3', dotLight: '#2e88b5', swatches: ['#23c496', '#2ea2d9', '#5a6ae0']},
    {slug: 'carnet',     name: 'Lavis Carnet',     dotDark: '#d99142', dotLight: '#945b2b', swatches: ['#a86232', '#d99844', '#c9a374']},
    {slug: 'alphabet',   name: 'Lavis Alphabet',   dotDark: '#4285f4', dotLight: '#4285f4', swatches: ['#4285f4', '#ea4335', '#fbbc05', '#34a853']},
];

// 0 = Auto (native display VSync via Clutter.Timeline: 60Hz, 120Hz, 144Hz, 240Hz, VRR...)
const FPS_STOPS = [15, 20, 24, 30, 45, 60, 75, 90, 120, 144, 165, 240, 0];

function fpsToIndex(fps) {
    if (fps <= 0)
        return FPS_STOPS.length - 1;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < FPS_STOPS.length - 1; i++) {
        const d = Math.abs(FPS_STOPS[i] - fps);
        if (d < bestDist) {
            bestDist = d;
            best = i;
        }
    }
    return best;
}

function formatFps(fps) {
    return fps <= 0 ? T('Auto (VSync)', 'Auto (écran)') : `${fps} ${T('fps', 'ips')}`;
}

const MODES = [
    {id: 'auto',  short: T('Auto', 'Auto'),            label: T('Auto (follow GNOME theme)', 'Auto (suit le thème GNOME)')},
    {id: 'solar', short: T('Solar 24h', 'Solaire 24h'), label: T('24h Solar Cycle', 'Cycle Solaire 24h')},
    {id: 'dark',  short: T('Night', 'Nuit'),            label: T('Night', 'Nuit')},
    {id: 'light', short: T('Day', 'Jour'),              label: T('Day', 'Jour')},
];

const MOTIONS = [
    {id: 'parallax', short: T('4D Parallax', 'Parallaxe 4D'), label: T('4D Parallax (drifting washes)', 'Parallaxe 4D (plans dérivants)')},
    {id: 'orbit',    short: T('3D Orbit', 'Orbite 3D'),       label: T('3D Orbit (tilted central axis)', 'Orbite 3D (axe central incliné)')},
];

// Menu items that stay open on click so users can live-compare palettes, modes, and toggles seamlessly
const StayOpenMenuItem = GObject.registerClass(
class StayOpenMenuItem extends PopupMenu.PopupMenuItem {
    _init(text, onPick) {
        super._init(text);
        this._onPick = onPick;
    }

    activate(_event) {
        if (this._onPick)
            this._onPick();
    }
});

const StayOpenSwitchMenuItem = GObject.registerClass(
class StayOpenSwitchMenuItem extends PopupMenu.PopupSwitchMenuItem {
    activate(_event) {
        if (this._switch.mapped)
            this.toggle();
    }
});

const WatercolorShaderEffect = GObject.registerClass(
class WatercolorShaderEffect extends Shell.GLSLEffect {
    _init(params) {
        super._init(params);
        this._driftLoc = this.get_uniform_location('u_drift');
        this._aspectLoc = this.get_uniform_location('u_aspect');
        this._darkLoc = this.get_uniform_location('u_dark');
        this._zoomLoc = this.get_uniform_location('u_zoom');
        this._airinessLoc = this.get_uniform_location('u_airiness');
        this._grainLoc = this.get_uniform_location('u_grain');
        this._palLocs = PALETTE_UNIFORM_NAMES.map(name => this.get_uniform_location(name));

        // Pre-allocated uniform scratch buffers (zero per-frame JS array allocations!)
        this._u1 = [0.0];
        this._palScratch = Array.from({length: 14}, () => [0.0, 0.0, 0.0, 0.0]);
        this._lastAspect = -1;
        this._lastDark = -1;
        this._lastPalette = -1;
        this._lastZoom = -1;
        this._lastAir = -1;
        this._lastGrain = -1;
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(
            Cogl.SnippetHook.FRAGMENT,
            WATERCOLOR_GLSL_DECLARATIONS,
            WATERCOLOR_GLSL_CODE,
            true
        );
    }

    _set1f(loc, v) {
        this._u1[0] = v;
        this.set_uniform_float(loc, 1, this._u1);
    }

    updateUniforms(driftFlat, aspect, darkMix, paletteIndex, zoom, airiness, grain) {
        // 1 single FFI array upload for all 4 layer drifts + sway (0 GPU sin()!)
        this.set_uniform_float(this._driftLoc, 4, driftFlat);

        if (aspect !== this._lastAspect) {
            this._lastAspect = aspect;
            this._set1f(this._aspectLoc, aspect);
        }
        if (zoom !== this._lastZoom) {
            this._lastZoom = zoom;
            this._set1f(this._zoomLoc, zoom);
        }
        if (airiness !== this._lastAir) {
            this._lastAir = airiness;
            this._set1f(this._airinessLoc, airiness);
        }
        if (grain !== this._lastGrain) {
            this._lastGrain = grain;
            this._set1f(this._grainLoc, grain);
        }

        // Only re-upload the 14 palette vec4s when palette or darkMix actually changed
        const darkChanged = Math.abs(darkMix - this._lastDark) > 0.0005;
        const palChanged = paletteIndex !== this._lastPalette;
        if (darkChanged || palChanged) {
            this._lastDark = darkMix;
            this._lastPalette = paletteIndex;
            this._set1f(this._darkLoc, darkMix);
            const vecs = resolvePaletteVec4s(paletteIndex, darkMix, this._palScratch);
            for (let i = 0; i < 14; i++)
                this.set_uniform_float(this._palLocs[i], 4, vecs[i]);
        }

        this.queue_repaint();
    }
});

// Direct Cogl Hardware LUT helpers (zero 4K intermediate FBO + TMU 256x256 RGBA8 noise LUT!)
function getCoglContext() {
    try {
        if (global.stage && typeof global.stage.get_context === 'function') {
            const backend = global.stage.get_context()?.get_backend?.();
            if (backend && typeof backend.get_cogl_context === 'function')
                return backend.get_cogl_context();
        }
    } catch (_e) {}
    try {
        return Clutter.get_default_backend().get_cogl_context();
    } catch (_e) {}
    return null;
}

function createNoiseLutTexture(coglContext) {
    const bytes = buildNoiseLutBytes();
    const stride = NOISE_LUT_SIZE * 4;
    try {
        const img = St.ImageContent.new_with_preferred_size(NOISE_LUT_SIZE, NOISE_LUT_SIZE);
        img.set_bytes(
            coglContext,
            GLib.Bytes.new(bytes),
            Cogl.PixelFormat.RGBA_8888,
            NOISE_LUT_SIZE,
            NOISE_LUT_SIZE,
            stride
        );
        const tex = img.get_texture();
        if (tex)
            return {tex, owner: img};
    } catch (_e) {}

    const pbo = Cogl.PixelBuffer.new(coglContext, bytes.length, bytes);
    const bmp = Cogl.Bitmap.new_from_buffer(
        pbo, Cogl.PixelFormat.RGBA_8888, NOISE_LUT_SIZE, NOISE_LUT_SIZE, stride, 0
    );
    const tex = Cogl.Texture2D.new_from_bitmap(bmp);
    return {tex, owner: null};
}

const DirectWatercolorContent = GObject.registerClass({
    Implements: [Clutter.Content],
}, class DirectWatercolorContent extends GObject.Object {
    _init(coglContext, lutTex, isOrbit) {
        super._init();
        this._isOrbit = isOrbit;
        const pipeline = Cogl.Pipeline.new(coglContext);
        pipeline.set_layer_texture(0, lutTex);
        pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
        pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.REPEAT);
        try {
            // Fully opaque wallpaper: skip framebuffer read-modify-write blending (~4.8 GB/s saved @ 4K 144Hz!)
            pipeline.set_blend('RGBA = ADD(SRC_COLOR, 0)');
        } catch (_e) {}

        const decls = isOrbit ? ORBIT_LUT_GLSL_DECLARATIONS : WATERCOLOR_LUT_GLSL_DECLARATIONS;
        const code = isOrbit ? ORBIT_LUT_GLSL_CODE : WATERCOLOR_LUT_GLSL_CODE;
        const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, decls, null);
        snippet.set_replace(code);
        pipeline.add_snippet(snippet);
        this._pipeline = pipeline;

        this._aspectLoc = pipeline.get_uniform_location('u_aspect');
        this._darkLoc = pipeline.get_uniform_location('u_dark');
        this._zoomLoc = pipeline.get_uniform_location('u_zoom');
        this._grainLoc = pipeline.get_uniform_location('u_grain');
        this._palLocs = Array.from({length: 46}, (_, i) => pipeline.get_uniform_location(`u_pal[${i}]`));

        if (isOrbit) {
            this._omLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_om[${i}]`));
            this._bbLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_bb[${i}]`));
            this._bfLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_bf[${i}]`));
            this._pxLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_px[${i}]`));
            this._pyLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_py[${i}]`));
            this._pdLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_pd[${i}]`));
            this._psLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ps[${i}]`));
            this._txLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_tx[${i}]`));
            this._tyLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ty[${i}]`));
            this._szLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_sz[${i}]`));
            this._llLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ll[${i}]`));
        } else {
            this._airLoc = pipeline.get_uniform_location('u_airiness');
            this._drLocs = Array.from({length: 16}, (_, i) => pipeline.get_uniform_location(`u_dr[${i}]`));
        }

        this._palScratch = new Array(46).fill(0.0);
        this._lastAspect = -1;
        this._lastDark = -1;
        this._lastPalette = -1;
        this._lastZoom = -1;
        this._lastAir = -1;
        this._lastGrain = -1;
    }

    vfunc_get_preferred_size() {
        return [false, 0, 0];
    }

    vfunc_paint_content(actor, rootNode, _paintContext) {
        if (!this._pipeline)
            return;
        const box = actor.get_content_box();
        if (box.x2 <= box.x1 || box.y2 <= box.y1)
            return;
        const node = Clutter.PipelineNode.new(this._pipeline);
        node.add_texture_rectangle(box, 0.0, 0.0, 1.0, 1.0);
        rootNode.add_child(node);
    }

    _syncCommon(aspect, darkMix, paletteIndex, zoom, grain) {
        const p = this._pipeline;
        if (aspect !== this._lastAspect) {
            this._lastAspect = aspect;
            p.set_uniform_1f(this._aspectLoc, aspect);
        }
        if (zoom !== this._lastZoom) {
            this._lastZoom = zoom;
            p.set_uniform_1f(this._zoomLoc, zoom);
        }
        if (grain !== this._lastGrain) {
            this._lastGrain = grain;
            p.set_uniform_1f(this._grainLoc, grain);
        }

        const darkChanged = Math.abs(darkMix - this._lastDark) > 0.0005;
        const palChanged = paletteIndex !== this._lastPalette;
        if (darkChanged || palChanged) {
            this._lastDark = darkMix;
            this._lastPalette = paletteIndex;
            p.set_uniform_1f(this._darkLoc, darkMix);
            const vals = resolvePaletteFlat46(paletteIndex, darkMix, this._palScratch);
            for (let i = 0; i < 46; i++)
                p.set_uniform_1f(this._palLocs[i], vals[i]);
        }
    }

    updateParallax(driftFlat, aspect, darkMix, paletteIndex, zoom, airiness, grain) {
        if (!this._pipeline)
            return;
        const p = this._pipeline;
        this._syncCommon(aspect, darkMix, paletteIndex, zoom, grain);
        if (airiness !== this._lastAir) {
            this._lastAir = airiness;
            p.set_uniform_1f(this._airLoc, airiness);
        }
        for (let i = 0; i < 16; i++)
            p.set_uniform_1f(this._drLocs[i], driftFlat[i]);
        this.invalidate();
    }

    updateOrbit(aspect, darkMix, paletteIndex, zoom, grain, orbitState) {
        if (!this._pipeline)
            return;
        const p = this._pipeline;
        this._syncCommon(aspect, darkMix, paletteIndex, zoom, grain);

        const om = orbitState.meta;
        const bb = orbitState.boundsBack;
        const bf = orbitState.boundsFront;
        for (let i = 0; i < 4; i++) {
            p.set_uniform_1f(this._omLocs[i], om[i]);
            p.set_uniform_1f(this._bbLocs[i], bb[i]);
            p.set_uniform_1f(this._bfLocs[i], bf[i]);
        }
        const pos = orbitState.posFlat;
        const dir = orbitState.dirFlat;
        for (let i = 0; i < ORBIT_PLUME_COUNT; i++) {
            const o = i * 4;
            p.set_uniform_1f(this._pxLocs[i], pos[o]);
            p.set_uniform_1f(this._pyLocs[i], pos[o + 1]);
            p.set_uniform_1f(this._pdLocs[i], pos[o + 2]);
            p.set_uniform_1f(this._psLocs[i], pos[o + 3]);
            p.set_uniform_1f(this._txLocs[i], dir[o]);
            p.set_uniform_1f(this._tyLocs[i], dir[o + 1]);
            p.set_uniform_1f(this._szLocs[i], dir[o + 2]);
            p.set_uniform_1f(this._llLocs[i], dir[o + 3]);
        }
        this.invalidate();
    }

    dispose() {
        this._pipeline = null;
    }
});

const WatercolorOrbitEffect = GObject.registerClass(
class WatercolorOrbitEffect extends Shell.GLSLEffect {
    _init(params) {
        super._init(params);
        this._aspectLoc = this.get_uniform_location('u_aspect');
        this._darkLoc = this.get_uniform_location('u_dark');
        this._zoomLoc = this.get_uniform_location('u_zoom');
        this._grainLoc = this.get_uniform_location('u_grain');
        this._metaLoc = this.get_uniform_location('u_orbitMeta');
        this._bBackLoc = this.get_uniform_location('u_boundsBack');
        this._bFrontLoc = this.get_uniform_location('u_boundsFront');
        this._posLoc = this.get_uniform_location('u_pPos');
        this._dirLoc = this.get_uniform_location('u_dDir');
        this._palLocs = PALETTE_UNIFORM_NAMES.map(name => this.get_uniform_location(name));

        this._u1 = [0.0];
        this._palScratch = Array.from({length: 14}, () => [0.0, 0.0, 0.0, 0.0]);
        this._lastAspect = -1;
        this._lastDark = -1;
        this._lastPalette = -1;
        this._lastZoom = -1;
        this._lastGrain = -1;
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(
            Cogl.SnippetHook.FRAGMENT,
            ORBIT_GLSL_DECLARATIONS,
            ORBIT_GLSL_CODE,
            true
        );
    }

    _set1f(loc, v) {
        this._u1[0] = v;
        this.set_uniform_float(loc, 1, this._u1);
    }

    updateUniforms(aspect, darkMix, paletteIndex, zoom, grain, orbitState) {
        if (aspect !== this._lastAspect) {
            this._lastAspect = aspect;
            this._set1f(this._aspectLoc, aspect);
        }
        if (zoom !== this._lastZoom) {
            this._lastZoom = zoom;
            this._set1f(this._zoomLoc, zoom);
        }
        if (grain !== this._lastGrain) {
            this._lastGrain = grain;
            this._set1f(this._grainLoc, grain);
        }

        const darkChanged = Math.abs(darkMix - this._lastDark) > 0.0005;
        const palChanged = paletteIndex !== this._lastPalette;
        if (darkChanged || palChanged) {
            this._lastDark = darkMix;
            this._lastPalette = paletteIndex;
            this._set1f(this._darkLoc, darkMix);
            const vecs = resolvePaletteVec4s(paletteIndex, darkMix, this._palScratch);
            for (let i = 0; i < 14; i++)
                this.set_uniform_float(this._palLocs[i], 4, vecs[i]);
        }

        // Only 5 compact FFI uniform calls/frame (down from 33!)
        this.set_uniform_float(this._metaLoc, 4, orbitState.meta);
        this.set_uniform_float(this._bBackLoc, 4, orbitState.boundsBack);
        this.set_uniform_float(this._bFrontLoc, 4, orbitState.boundsFront);
        this.set_uniform_float(this._posLoc, 4, orbitState.posFlat);
        this.set_uniform_float(this._dirLoc, 4, orbitState.dirFlat);

        this.queue_repaint();
    }
});

// Direct Cogl Hardware LUT helpers (zero 4K intermediate FBO + TMU 256x256 RGBA8 noise LUT!)
function getCoglContext() {
    try {
        if (global.stage && typeof global.stage.get_context === 'function') {
            const backend = global.stage.get_context()?.get_backend?.();
            if (backend && typeof backend.get_cogl_context === 'function')
                return backend.get_cogl_context();
        }
    } catch (_e) {}
    try {
        return Clutter.get_default_backend().get_cogl_context();
    } catch (_e) {}
    return null;
}

function createNoiseLutTexture(coglContext) {
    const bytes = buildNoiseLutBytes();
    const stride = NOISE_LUT_SIZE * 4;
    try {
        const img = St.ImageContent.new_with_preferred_size(NOISE_LUT_SIZE, NOISE_LUT_SIZE);
        img.set_bytes(
            coglContext,
            GLib.Bytes.new(bytes),
            Cogl.PixelFormat.RGBA_8888,
            NOISE_LUT_SIZE,
            NOISE_LUT_SIZE,
            stride
        );
        const tex = img.get_texture();
        if (tex)
            return {tex, owner: img};
    } catch (_e) {}

    const pbo = Cogl.PixelBuffer.new(coglContext, bytes.length, bytes);
    const bmp = Cogl.Bitmap.new_from_buffer(
        pbo, Cogl.PixelFormat.RGBA_8888, NOISE_LUT_SIZE, NOISE_LUT_SIZE, stride, 0
    );
    const tex = Cogl.Texture2D.new_from_bitmap(bmp);
    return {tex, owner: null};
}

const DirectWatercolorContent = GObject.registerClass({
    Implements: [Clutter.Content],
}, class DirectWatercolorContent extends GObject.Object {
    _init(coglContext, lutTex, isOrbit) {
        super._init();
        this._isOrbit = isOrbit;
        const pipeline = Cogl.Pipeline.new(coglContext);
        pipeline.set_layer_texture(0, lutTex);
        pipeline.set_layer_filters(0, Cogl.PipelineFilter.LINEAR, Cogl.PipelineFilter.LINEAR);
        pipeline.set_layer_wrap_mode(0, Cogl.PipelineWrapMode.REPEAT);
        try {
            // Fully opaque wallpaper: skip framebuffer read-modify-write blending (~4.8 GB/s saved @ 4K 144Hz!)
            pipeline.set_blend('RGBA = ADD(SRC_COLOR, 0)');
        } catch (_e) {}

        const decls = isOrbit ? ORBIT_LUT_GLSL_DECLARATIONS : WATERCOLOR_LUT_GLSL_DECLARATIONS;
        const code = isOrbit ? ORBIT_LUT_GLSL_CODE : WATERCOLOR_LUT_GLSL_CODE;
        const snippet = Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, decls, null);
        snippet.set_replace(code);
        pipeline.add_snippet(snippet);
        this._pipeline = pipeline;

        this._aspectLoc = pipeline.get_uniform_location('u_aspect');
        this._darkLoc = pipeline.get_uniform_location('u_dark');
        this._zoomLoc = pipeline.get_uniform_location('u_zoom');
        this._grainLoc = pipeline.get_uniform_location('u_grain');
        this._palLocs = Array.from({length: 46}, (_, i) => pipeline.get_uniform_location(`u_pal[${i}]`));

        if (isOrbit) {
            this._omLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_om[${i}]`));
            this._bbLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_bb[${i}]`));
            this._bfLocs = Array.from({length: 4}, (_, i) => pipeline.get_uniform_location(`u_bf[${i}]`));
            this._pxLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_px[${i}]`));
            this._pyLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_py[${i}]`));
            this._pdLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_pd[${i}]`));
            this._psLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ps[${i}]`));
            this._txLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_tx[${i}]`));
            this._tyLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ty[${i}]`));
            this._szLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_sz[${i}]`));
            this._llLocs = Array.from({length: ORBIT_PLUME_COUNT}, (_, i) => pipeline.get_uniform_location(`u_ll[${i}]`));
        } else {
            this._airLoc = pipeline.get_uniform_location('u_airiness');
            this._drLocs = Array.from({length: 16}, (_, i) => pipeline.get_uniform_location(`u_dr[${i}]`));
        }

        this._palScratch = new Array(46).fill(0.0);
        this._lastAspect = -1;
        this._lastDark = -1;
        this._lastPalette = -1;
        this._lastZoom = -1;
        this._lastAir = -1;
        this._lastGrain = -1;
    }

    vfunc_get_preferred_size() {
        return [false, 0, 0];
    }

    vfunc_paint_content(actor, rootNode, _paintContext) {
        if (!this._pipeline)
            return;
        const box = actor.get_content_box();
        if (box.x2 <= box.x1 || box.y2 <= box.y1)
            return;
        const node = Clutter.PipelineNode.new(this._pipeline);
        node.add_texture_rectangle(box, 0.0, 0.0, 1.0, 1.0);
        rootNode.add_child(node);
    }

    _syncCommon(aspect, darkMix, paletteIndex, zoom, grain) {
        const p = this._pipeline;
        if (aspect !== this._lastAspect) {
            this._lastAspect = aspect;
            p.set_uniform_1f(this._aspectLoc, aspect);
        }
        if (zoom !== this._lastZoom) {
            this._lastZoom = zoom;
            p.set_uniform_1f(this._zoomLoc, zoom);
        }
        if (grain !== this._lastGrain) {
            this._lastGrain = grain;
            p.set_uniform_1f(this._grainLoc, grain);
        }

        const darkChanged = Math.abs(darkMix - this._lastDark) > 0.0005;
        const palChanged = paletteIndex !== this._lastPalette;
        if (darkChanged || palChanged) {
            this._lastDark = darkMix;
            this._lastPalette = paletteIndex;
            p.set_uniform_1f(this._darkLoc, darkMix);
            const vals = resolvePaletteFlat46(paletteIndex, darkMix, this._palScratch);
            for (let i = 0; i < 46; i++)
                p.set_uniform_1f(this._palLocs[i], vals[i]);
        }
    }

    updateParallax(driftFlat, aspect, darkMix, paletteIndex, zoom, airiness, grain) {
        if (!this._pipeline)
            return;
        const p = this._pipeline;
        this._syncCommon(aspect, darkMix, paletteIndex, zoom, grain);
        if (airiness !== this._lastAir) {
            this._lastAir = airiness;
            p.set_uniform_1f(this._airLoc, airiness);
        }
        for (let i = 0; i < 16; i++)
            p.set_uniform_1f(this._drLocs[i], driftFlat[i]);
        this.invalidate();
    }

    updateOrbit(aspect, darkMix, paletteIndex, zoom, grain, orbitState) {
        if (!this._pipeline)
            return;
        const p = this._pipeline;
        this._syncCommon(aspect, darkMix, paletteIndex, zoom, grain);

        const om = orbitState.meta;
        const bb = orbitState.boundsBack;
        const bf = orbitState.boundsFront;
        for (let i = 0; i < 4; i++) {
            p.set_uniform_1f(this._omLocs[i], om[i]);
            p.set_uniform_1f(this._bbLocs[i], bb[i]);
            p.set_uniform_1f(this._bfLocs[i], bf[i]);
        }
        const pos = orbitState.posFlat;
        const dir = orbitState.dirFlat;
        for (let i = 0; i < ORBIT_PLUME_COUNT; i++) {
            const o = i * 4;
            p.set_uniform_1f(this._pxLocs[i], pos[o]);
            p.set_uniform_1f(this._pyLocs[i], pos[o + 1]);
            p.set_uniform_1f(this._pdLocs[i], pos[o + 2]);
            p.set_uniform_1f(this._psLocs[i], pos[o + 3]);
            p.set_uniform_1f(this._txLocs[i], dir[o]);
            p.set_uniform_1f(this._tyLocs[i], dir[o + 1]);
            p.set_uniform_1f(this._szLocs[i], dir[o + 2]);
            p.set_uniform_1f(this._llLocs[i], dir[o + 3]);
        }
        this.invalidate();
    }

    dispose() {
        this._pipeline = null;
    }
});

const LavisIndicator = GObject.registerClass(
class LavisIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'Lavis Aquarelle', false);
        this._ext = extension;
        this._settings = extension._settings;
        this._syncing = false;
        this._lastDotKey = '';
        this._sliderTimers = new Set();

        const panelBox = new St.BoxLayout({
            style_class: 'lavis-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        const iconPath = GLib.build_filenamev([extension.path, 'icons', 'lavis-symbolic.svg']);
        let icon;
        if (GLib.file_test(iconPath, GLib.FileTest.EXISTS)) {
            icon = new St.Icon({
                gicon: Gio.icon_new_for_string(iconPath),
                style_class: 'system-status-icon',
                icon_size: 16,
            });
        } else {
            icon = new St.Icon({
                icon_name: 'preferences-desktop-wallpaper-symbolic',
                style_class: 'system-status-icon',
            });
        }
        panelBox.add_child(icon);

        this._panelDot = new St.Widget({
            style_class: 'lavis-panel-dot',
            y_align: Clutter.ActorAlign.CENTER,
        });
        panelBox.add_child(this._panelDot);
        this.add_child(panelBox);

        this._buildMenu();
        // Lazy menu sync: refresh sliders & checkmarks immediately when menu opens (zero idle churn!)
        this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._syncMenuItems();
        });
        this.syncPanelDot();
        this._syncMenuItems();
    }

    _buildMenu() {
        const cfg = this._ext._cfg;

        this._activeSwitch = new StayOpenSwitchMenuItem(
            T('Live wallpaper (GLSL)', 'Fond animé (GLSL)'),
            cfg.active
        );
        this._activeSwitch.connect('toggled', (_item, state) => {
            if (!this._syncing)
                this._settings.set_boolean('active', state);
        });
        this.menu.addMenuItem(this._activeSwitch);

        this._playSwitch = new StayOpenSwitchMenuItem(
            T('Motion active', 'Animation en mouvement'),
            !cfg.paused
        );
        this._playSwitch.connect('toggled', (_item, state) => {
            if (!this._syncing)
                this._settings.set_boolean('paused', !state);
        });
        this.menu.addMenuItem(this._playSwitch);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._paletteSub = new PopupMenu.PopupSubMenuMenuItem(T('Palette', 'Palette'));
        this._paletteHint = new St.Label({
            style_class: 'lavis-sub-hint',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._paletteSub.insert_child_at_index(
            this._paletteHint,
            this._paletteSub.get_n_children() - 1
        );

        this._paletteItems = [];
        PALETTES.forEach((pal, idx) => {
            const item = new StayOpenMenuItem(pal.name, () => {
                this._settings.set_int('palette', idx);
            });
            const swatchBox = new St.BoxLayout({
                style_class: 'lavis-swatch-box',
                y_align: Clutter.ActorAlign.CENTER,
            });
            for (const hex of pal.swatches) {
                swatchBox.add_child(new St.Widget({
                    style_class: 'lavis-swatch-dot',
                    style: `background-color: ${hex};`,
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            item.insert_child_at_index(swatchBox, 1);
            this._paletteSub.menu.addMenuItem(item);
            this._paletteItems.push(item);
        });
        this.menu.addMenuItem(this._paletteSub);

        this._modeSub = new PopupMenu.PopupSubMenuMenuItem(T('Mode', 'Mode'));
        this._modeHint = new St.Label({
            style_class: 'lavis-sub-hint',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._modeSub.insert_child_at_index(
            this._modeHint,
            this._modeSub.get_n_children() - 1
        );

        this._modeItems = [];
        for (const m of MODES) {
            const item = new StayOpenMenuItem(m.label, () => {
                this._settings.set_string('mode', m.id);
            });
            this._modeSub.menu.addMenuItem(item);
            this._modeItems.push({id: m.id, item});
        }
        this.menu.addMenuItem(this._modeSub);

        this._motionSub = new PopupMenu.PopupSubMenuMenuItem(T('Motion', 'Mouvement'));
        this._motionHint = new St.Label({
            style_class: 'lavis-sub-hint',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._motionSub.insert_child_at_index(
            this._motionHint,
            this._motionSub.get_n_children() - 1
        );

        this._motionItems = [];
        for (const m of MOTIONS) {
            const item = new StayOpenMenuItem(m.label, () => {
                this._settings.set_string('motion', m.id);
            });
            this._motionSub.menu.addMenuItem(item);
            this._motionItems.push({id: m.id, item});
        }
        this.menu.addMenuItem(this._motionSub);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._speedCtrl = this._addSlider(
            T('Speed', 'Vitesse'), 0.2, 3.5, 1.2,
            v => `${(Math.round(v * 10) / 10).toFixed(1)}×`,
            v => {
                const q = Math.round(v * 10) / 10;
                if (Math.abs(q - this._ext._cfg.speed) >= 0.01)
                    this._settings.set_double('speed', q);
            }
        );
        this._zoomCtrl = this._addSlider(
            T('Zoom', 'Zoom'), 0.6, 1.8, 1.0,
            v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
            v => {
                const q = Math.round(v * 20) / 20;
                if (Math.abs(q - this._ext._cfg.zoom) >= 0.005)
                    this._settings.set_double('zoom', q);
            }
        );
        this._airCtrl = this._addSlider(
            T('Paper airiness', 'Aération du papier'), 0.0, 1.0, 0.5,
            v => `${Math.round(v * 100)} %`,
            v => {
                const q = Math.round(v * 100) / 100;
                if (Math.abs(q - this._ext._cfg.airiness) >= 0.005)
                    this._settings.set_double('airiness', q);
            }
        );
        this._orbitTiltCtrl = this._addSlider(
            T('3D orbit tilt', 'Inclinaison 3D'), 0.0, 62.0, 26.0,
            v => `${Math.round(v)}°`,
            v => {
                const q = Math.round(v);
                if (Math.abs(q - this._ext._cfg.orbitTilt) >= 0.5)
                    this._settings.set_double('orbit-tilt', q);
            }
        );
        this._orbitRollCtrl = this._addSlider(
            T('Axis roll', 'Biais de l’axe'), -30.0, 30.0, -10.0,
            v => `${Math.round(v)}°`,
            v => {
                const q = Math.round(v);
                if (Math.abs(q - this._ext._cfg.orbitRoll) >= 0.5)
                    this._settings.set_double('orbit-roll', q);
            }
        );
        this._orbitDepthCtrl = this._addSlider(
            T('3D depth', 'Relief 3D'), 0.2, 1.6, 1.15,
            v => (Math.round(v * 20) / 20).toFixed(2),
            v => {
                const q = Math.round(v * 20) / 20;
                if (Math.abs(q - this._ext._cfg.orbitDepth) >= 0.01)
                    this._settings.set_double('orbit-depth', q);
            }
        );
        this._orbitSpreadCtrl = this._addSlider(
            T('Orbit spread', 'Ouverture orbitale'), 0.6, 1.6, 1.05,
            v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
            v => {
                const q = Math.round(v * 20) / 20;
                if (Math.abs(q - this._ext._cfg.orbitSpread) >= 0.01)
                    this._settings.set_double('orbit-spread', q);
            }
        );
        this._grainCtrl = this._addSlider(
            T('Paper grain', 'Grain du papier'), 0.0, 1.0, 0.15,
            v => `${Math.round(v * 100)} %`,
            v => {
                const q = Math.round(v * 100) / 100;
                if (Math.abs(q - this._ext._cfg.grain) >= 0.005)
                    this._settings.set_double('grain', q);
            }
        );
        this._scaleCtrl = this._addSlider(
            T('GPU quality', 'Qualité GPU'), 0.5, 1.0, 0.75,
            v => `${Math.round(v * 20) * 5} %`,
            v => {
                const q = Math.round(v * 20) / 20;
                if (Math.abs(q - this._ext._cfg.renderScale) >= 0.01)
                    this._settings.set_double('render-scale', q);
            },
            120
        );
        this._fpsCtrl = this._addSlider(
            T('Frame rate', 'Fluidité'), 0, FPS_STOPS.length - 1, fpsToIndex(30),
            v => formatFps(FPS_STOPS[Math.max(0, Math.min(FPS_STOPS.length - 1, Math.round(v)))]),
            v => {
                const q = FPS_STOPS[Math.max(0, Math.min(FPS_STOPS.length - 1, Math.round(v)))];
                if (q !== this._ext._cfg.fps)
                    this._settings.set_int('fps', q);
            }
        );

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const resetItem = new StayOpenMenuItem(T('Reset settings', 'Réinitialiser les réglages'), () => {
            this._settings.set_boolean('active', true);
            this._settings.set_boolean('paused', false);
            this._settings.set_double('speed', 1.2);
            this._settings.set_double('zoom', 1.0);
            this._settings.set_double('airiness', 0.5);
            this._settings.set_double('grain', 0.15);
            this._settings.set_double('render-scale', 0.75);
            this._settings.set_int('fps', 30);
            this._settings.set_double('orbit-tilt', 26.0);
            this._settings.set_double('orbit-roll', -10.0);
            this._settings.set_double('orbit-depth', 1.15);
            this._settings.set_double('orbit-spread', 1.05);
        });
        this.menu.addMenuItem(resetItem);

        const prefsItem = new PopupMenu.PopupMenuItem(T('Preferences…', 'Préférences avancées…'));
        prefsItem.connect('activate', () => {
            this._ext.openPreferences();
        });
        this.menu.addMenuItem(prefsItem);
    }

    _addSlider(title, min, max, defaultVal, formatFn, onCommit, throttleMs = 33) {
        const item = new PopupMenu.PopupBaseMenuItem({
            activate: false,
            can_focus: false,
            style_class: 'lavis-slider-item',
        });

        const container = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            style_class: 'lavis-slider-container',
        });

        const header = new St.BoxLayout({
            x_expand: true,
            style_class: 'lavis-slider-header',
        });
        const titleLabel = new St.Label({
            text: title,
            x_expand: true,
            style_class: 'lavis-slider-title',
        });
        const valueLabel = new St.Label({
            text: formatFn(defaultVal),
            x_align: Clutter.ActorAlign.END,
            style_class: 'lavis-slider-value',
        });
        header.add_child(titleLabel);
        header.add_child(valueLabel);

        const normDefault = (defaultVal - min) / (max - min);
        const slider = new Slider(normDefault);
        if (typeof slider.addMark === 'function')
            slider.addMark(normDefault);

        let dragging = false;
        let pendingTimerId = 0;
        let pendingVal = defaultVal;

        const clearPending = () => {
            if (pendingTimerId) {
                this._sliderTimers.delete(pendingTimerId);
                GLib.source_remove(pendingTimerId);
                pendingTimerId = 0;
            }
        };

        const scheduleCommit = val => {
            pendingVal = val;
            if (pendingTimerId)
                return;
            pendingTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, throttleMs, () => {
                this._sliderTimers.delete(pendingTimerId);
                pendingTimerId = 0;
                onCommit(pendingVal);
                return GLib.SOURCE_REMOVE;
            });
            this._sliderTimers.add(pendingTimerId);
        };

        slider.connect('drag-begin', () => {
            dragging = true;
        });
        slider.connect('drag-end', () => {
            dragging = false;
            clearPending();
            const val = min + slider.value * (max - min);
            onCommit(val);
        });
        slider.connect('notify::value', () => {
            const val = min + slider.value * (max - min);
            valueLabel.text = formatFn(val);
            if (!this._syncing)
                scheduleCommit(val);
        });

        container.add_child(header);
        container.add_child(slider);
        item.add_child(container);
        this.menu.addMenuItem(item);

        return {
            item,
            setValue: val => {
                if (dragging)
                    return;
                const clamped = Math.max(min, Math.min(max, val));
                slider.value = (clamped - min) / (max - min);
                valueLabel.text = formatFn(clamped);
            },
        };
    }

    destroy() {
        for (const id of this._sliderTimers)
            GLib.source_remove(id);
        this._sliderTimers.clear();
        super.destroy();
    }

    syncPanelDot() {
        const cfg = this._ext._cfg;
        const pal = PALETTES[Math.max(0, Math.min(PALETTES.length - 1, cfg.palette))];
        const isDark = this._ext._currentDark >= 0.5;
        const dotColor = cfg.active
            ? (isDark ? pal.dotDark : pal.dotLight)
            : 'rgba(160, 165, 175, 0.45)';
        const dotOpacity = cfg.active && this._ext._isAllEffectivelyPaused() ? 130 : 255;
        const key = `${dotColor}:${dotOpacity}`;
        if (key === this._lastDotKey)
            return;
        this._lastDotKey = key;
        this._panelDot.set_style(`background-color: ${dotColor};`);
        this._panelDot.opacity = dotOpacity;
    }

    _syncMenuItems() {
        this._syncing = true;
        try {
            const cfg = this._ext._cfg;
            const palIdx = Math.max(0, Math.min(PALETTES.length - 1, cfg.palette));
            const allOccluded = this._ext._allOccluded && cfg.pauseOnMaximized;

            this._activeSwitch.setToggleState(cfg.active);
            this._playSwitch.setToggleState(!cfg.paused);
            this._playSwitch.setSensitive(cfg.active);
            this._playSwitch.label.text = (cfg.active && !cfg.paused && allOccluded)
                ? T('Motion active (auto-paused)', 'Animation (en veille GPU)')
                : T('Motion active', 'Animation en mouvement');

            const pal = PALETTES[palIdx];
            this._paletteHint.text = pal.name.replace(/^Lavis\s+/, '');
            this._paletteItems.forEach((item, idx) => {
                item.setOrnament(idx === palIdx ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
            });

            const modeObj = MODES.find(m => m.id === cfg.mode) || MODES[0];
            this._modeHint.text = modeObj.short;
            for (const entry of this._modeItems) {
                entry.item.setOrnament(
                    entry.id === modeObj.id ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE
                );
            }

            const motionObj = MOTIONS.find(m => m.id === cfg.motion) || MOTIONS[0];
            const isOrbit = motionObj.id === 'orbit';
            this._motionHint.text = motionObj.short;
            for (const entry of this._motionItems) {
                entry.item.setOrnament(
                    entry.id === motionObj.id ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE
                );
            }

            this._speedCtrl.setValue(cfg.speed);
            this._zoomCtrl.setValue(cfg.zoom);
            this._airCtrl.setValue(cfg.airiness);
            this._orbitTiltCtrl.setValue(cfg.orbitTilt);
            this._orbitRollCtrl.setValue(cfg.orbitRoll);
            this._orbitDepthCtrl.setValue(cfg.orbitDepth);
            this._orbitSpreadCtrl.setValue(cfg.orbitSpread);
            this._orbitTiltCtrl.item.visible = isOrbit;
            this._orbitRollCtrl.item.visible = isOrbit;
            this._orbitDepthCtrl.item.visible = isOrbit;
            this._orbitSpreadCtrl.item.visible = isOrbit;
            this._grainCtrl.setValue(cfg.grain);
            this._scaleCtrl.setValue(cfg.renderScale);
            this._fpsCtrl.setValue(fpsToIndex(cfg.fps));
        } finally {
            this._syncing = false;
        }
    }

    syncFromSettings() {
        this.syncPanelDot();
        if (this.menu.isOpen)
            this._syncMenuItems();
    }
});

export default class LavisAquarelleLiveExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._bgSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._actors = [];
        this._effects = [];
        this._lutHandle = null;
        this._directFailed = false;
        this._driftScratch = new Array(16).fill(0.0);
        this._orbitProjector = createOrbitProjector();
        this._indicator = null;
        this._timeSec = _savedTimeSec;
        this._lastTickUs = GLib.get_monotonic_time();
        this._occludedMonitors = new Set();
        this._allOccluded = false;
        this._occlusionTimerId = 0;
        this._rebuildTimerId = 0;
        this._timeoutId = 0;
        this._timeline = null;
        this._timelineFrameId = 0;
        this._solarCachedDark = 1.0;
        this._solarCacheUs = 0;

        // Cached in-memory settings (0 GSettings reads per frame instead of ~300/sec!)
        this._cfg = this._readAllSettings();
        this._animEnabled = this._ifaceSettings.get_boolean('enable-animations');
        this._schemeDark = this._ifaceSettings.get_string('color-scheme') === 'prefer-dark';
        this._currentDark = this._targetDarkMix();
        this._lastDotDark = this._currentDark >= 0.5;

        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._rebuildActors();
            this._scheduleOcclusionCheck();
        });
        this._ifaceSchemeId = this._ifaceSettings.connect('changed::color-scheme', () => {
            this._schemeDark = this._ifaceSettings.get_string('color-scheme') === 'prefer-dark';
            this._ensureRunningOrRepaint();
            if (this._indicator)
                this._indicator.syncPanelDot();
        });
        this._ifaceAnimId = this._ifaceSettings.connect('changed::enable-animations', () => {
            this._animEnabled = this._ifaceSettings.get_boolean('enable-animations');
            this._restartTimer();
            if (this._indicator)
                this._indicator.syncFromSettings();
        });

        // Coalesced smart GPU occlusion listeners (max 1 check per 80ms during drags/resizes!)
        this._wsChangedId = global.workspace_manager.connect('active-workspace-changed', () => {
            this._scheduleOcclusionCheck();
        });
        this._restackedId = global.display.connect('restacked', () => {
            this._scheduleOcclusionCheck();
        });
        this._wmSizeChangedId = global.window_manager.connect('size-changed', () => {
            this._scheduleOcclusionCheck();
        });
        this._wmMinimizeId = global.window_manager.connect('minimize', () => {
            this._scheduleOcclusionCheck();
        });
        this._wmUnminimizeId = global.window_manager.connect('unminimize', () => {
            this._scheduleOcclusionCheck();
        });
        this._wmDestroyId = global.window_manager.connect('destroy', () => {
            this._scheduleOcclusionCheck();
        });

        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            this._refreshConfigKey(key);

            if (key === 'show-indicator') {
                this._syncIndicatorVisibility();
                return;
            }
            if (key === 'palette' && this._cfg.syncStatic)
                this._syncStaticWallpaper(this._cfg.palette);

            if (key === 'active')
                this._syncActorVisibility();

            if (key === 'render-scale') {
                this._scheduleRebuildActors();
                if (this._indicator)
                    this._indicator.syncFromSettings();
                return;
            }
            if (key === 'motion') {
                this._rebuildActors();
                if (this._indicator)
                    this._indicator.syncFromSettings();
                return;
            }

            if (key === 'pause-on-maximized') {
                this._updateOcclusionNow();
                if (this._indicator)
                    this._indicator.syncFromSettings();
                return;
            }

            if (key === 'mode')
                this._solarCacheUs = 0;

            if (key === 'fps' || key === 'active' || key === 'paused' || key === 'mode' || key === 'speed')
                this._restartTimer();
            else
                this._pushUniformsNow(true);

            if (this._indicator)
                this._indicator.syncFromSettings();
        });

        this._rebuildActors();
        this._syncIndicatorVisibility();
        this._updateOcclusionNow();
        this._restartTimer();
    }

    disable() {
        _savedTimeSec = this._timeSec;
        this._stopTimer();
        if (this._occlusionTimerId) {
            GLib.source_remove(this._occlusionTimerId);
            this._occlusionTimerId = 0;
        }
        if (this._rebuildTimerId) {
            GLib.source_remove(this._rebuildTimerId);
            this._rebuildTimerId = 0;
        }
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._ifaceSchemeId) {
            this._ifaceSettings.disconnect(this._ifaceSchemeId);
            this._ifaceSchemeId = 0;
        }
        if (this._ifaceAnimId) {
            this._ifaceSettings.disconnect(this._ifaceAnimId);
            this._ifaceAnimId = 0;
        }
        if (this._wsChangedId) {
            global.workspace_manager.disconnect(this._wsChangedId);
            this._wsChangedId = 0;
        }
        if (this._restackedId) {
            global.display.disconnect(this._restackedId);
            this._restackedId = 0;
        }
        if (this._wmSizeChangedId) {
            global.window_manager.disconnect(this._wmSizeChangedId);
            this._wmSizeChangedId = 0;
        }
        if (this._wmMinimizeId) {
            global.window_manager.disconnect(this._wmMinimizeId);
            this._wmMinimizeId = 0;
        }
        if (this._wmUnminimizeId) {
            global.window_manager.disconnect(this._wmUnminimizeId);
            this._wmUnminimizeId = 0;
        }
        if (this._wmDestroyId) {
            global.window_manager.disconnect(this._wmDestroyId);
            this._wmDestroyId = 0;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._destroyActors();
        this._lutHandle = null;
        this._driftScratch = null;
        this._orbitProjector = null;
        this._bgSettings = null;
        this._ifaceSettings = null;
        this._settings = null;
    }

    _readAllSettings() {
        const s = this._settings;
        return {
            active: s.get_boolean('active'),
            paused: s.get_boolean('paused'),
            pauseOnMaximized: s.get_boolean('pause-on-maximized'),
            palette: s.get_int('palette'),
            mode: s.get_string('mode'),
            motion: s.get_string('motion'),
            orbitTilt: s.get_double('orbit-tilt'),
            orbitRoll: s.get_double('orbit-roll'),
            orbitDepth: s.get_double('orbit-depth'),
            orbitSpread: s.get_double('orbit-spread'),
            speed: s.get_double('speed'),
            zoom: s.get_double('zoom'),
            airiness: s.get_double('airiness'),
            grain: s.get_double('grain'),
            fps: s.get_int('fps'),
            renderScale: s.get_double('render-scale'),
            syncStatic: s.get_boolean('sync-static'),
            showIndicator: s.get_boolean('show-indicator'),
        };
    }

    _refreshConfigKey(key) {
        const s = this._settings;
        switch (key) {
        case 'active': this._cfg.active = s.get_boolean('active'); break;
        case 'paused': this._cfg.paused = s.get_boolean('paused'); break;
        case 'pause-on-maximized': this._cfg.pauseOnMaximized = s.get_boolean('pause-on-maximized'); break;
        case 'palette': this._cfg.palette = s.get_int('palette'); break;
        case 'mode': this._cfg.mode = s.get_string('mode'); break;
        case 'motion': this._cfg.motion = s.get_string('motion'); break;
        case 'orbit-tilt': this._cfg.orbitTilt = s.get_double('orbit-tilt'); break;
        case 'orbit-roll': this._cfg.orbitRoll = s.get_double('orbit-roll'); break;
        case 'orbit-depth': this._cfg.orbitDepth = s.get_double('orbit-depth'); break;
        case 'orbit-spread': this._cfg.orbitSpread = s.get_double('orbit-spread'); break;
        case 'speed': this._cfg.speed = s.get_double('speed'); break;
        case 'zoom': this._cfg.zoom = s.get_double('zoom'); break;
        case 'airiness': this._cfg.airiness = s.get_double('airiness'); break;
        case 'grain': this._cfg.grain = s.get_double('grain'); break;
        case 'fps': this._cfg.fps = s.get_int('fps'); break;
        case 'render-scale': this._cfg.renderScale = s.get_double('render-scale'); break;
        case 'sync-static': this._cfg.syncStatic = s.get_boolean('sync-static'); break;
        case 'show-indicator': this._cfg.showIndicator = s.get_boolean('show-indicator'); break;
        }
    }

    _scheduleOcclusionCheck() {
        if (this._occlusionTimerId || !this._settings)
            return;
        this._occlusionTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 80, () => {
            this._occlusionTimerId = 0;
            this._updateOcclusionNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Detects maximized, fullscreen, AND side-by-side tiled / full-area window coverage per monitor
    _computeOccludedMonitors() {
        const covered = new Set();
        const monitors = Main.layoutManager.monitors;
        if (!monitors || monitors.length === 0 || !this._cfg.pauseOnMaximized)
            return covered;

        const ws = global.workspace_manager.get_active_workspace();
        if (!ws)
            return covered;

        const perMonRects = monitors.map(() => []);
        for (const win of ws.list_windows()) {
            if (!win || win.minimized || !win.showing_on_its_workspace())
                continue;
            const wtype = win.get_window_type();
            if (wtype === Meta.WindowType.DESKTOP || wtype === Meta.WindowType.DOCK)
                continue;
            const mIdx = win.get_monitor();
            if (mIdx < 0 || mIdx >= monitors.length || covered.has(mIdx))
                continue;
            const isMax = Boolean(win.maximized_horizontally && win.maximized_vertically);
            if (win.is_fullscreen() || isMax) {
                covered.add(mIdx);
                continue;
            }
            const rect = win.get_frame_rect();
            if (rect && rect.width > 120 && rect.height > 120)
                perMonRects[mIdx].push(rect);
        }

        // Fast 6x6 sample-grid union check for side-by-side tiled / manually full-sized windows
        for (let mIdx = 0; mIdx < monitors.length; mIdx++) {
            if (covered.has(mIdx))
                continue;
            const rects = perMonRects[mIdx];
            if (rects.length === 0)
                continue;
            const mon = monitors[mIdx];
            // Account for top panel (~36px) so tiled windows filling the work area count as occluded
            const topInset = mIdx === Main.layoutManager.primaryIndex ? 40 : 8;
            const workH = Math.max(1, mon.height - topInset);
            let hits = 0;
            const total = 36;
            for (let gy = 0; gy < 6; gy++) {
                const py = mon.y + topInset + ((gy + 0.5) / 6.0) * workH;
                for (let gx = 0; gx < 6; gx++) {
                    const px = mon.x + ((gx + 0.5) / 6.0) * mon.width;
                    for (let r = 0; r < rects.length; r++) {
                        const rc = rects[r];
                        if (px >= rc.x && px <= rc.x + rc.width && py >= rc.y && py <= rc.y + rc.height) {
                            hits++;
                            break;
                        }
                    }
                }
            }
            if (hits >= total - 1)
                covered.add(mIdx);
        }
        return covered;
    }

    _updateOcclusionNow() {
        if (!this._settings)
            return;
        const nextSet = this._computeOccludedMonitors();
        const monitors = Main.layoutManager.monitors || [];
        const nextAll = monitors.length > 0 && nextSet.size >= monitors.length;

        let changed = nextAll !== this._allOccluded || nextSet.size !== this._occludedMonitors.size;
        if (!changed) {
            for (const idx of nextSet) {
                if (!this._occludedMonitors.has(idx)) {
                    changed = true;
                    break;
                }
            }
        }
        if (!changed)
            return;

        this._occludedMonitors = nextSet;
        this._allOccluded = nextAll;
        this._restartTimer();
        if (this._indicator)
            this._indicator.syncFromSettings();
    }

    _isAllEffectivelyPaused() {
        return this._cfg.paused ||
            !this._animEnabled ||
            this._cfg.speed <= 0.001 ||
            (this._cfg.pauseOnMaximized && this._allOccluded);
    }

    _syncIndicatorVisibility() {
        const show = this._cfg.showIndicator;
        if (show && !this._indicator) {
            this._indicator = new LavisIndicator(this);
            Main.panel.addToStatusArea(this.uuid, this._indicator);
        } else if (!show && this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    _syncStaticWallpaper(palIdx) {
        const pal = PALETTES[palIdx];
        if (!pal || !this._bgSettings)
            return;
        const bgDir = GLib.build_filenamev([GLib.get_user_data_dir(), 'backgrounds', 'lavis-aquarelle']);
        const lightPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-jour.png`]);
        const darkPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-nuit.png`]);
        if (GLib.file_test(lightPath, GLib.FileTest.EXISTS))
            this._bgSettings.set_string('picture-uri', `file://${lightPath}`);
        if (GLib.file_test(darkPath, GLib.FileTest.EXISTS))
            this._bgSettings.set_string('picture-uri-dark', `file://${darkPath}`);
    }

    _targetDarkMix() {
        const mode = this._cfg.mode;
        if (mode === 'dark')
            return 1.0;
        if (mode === 'light')
            return 0.0;
        if (mode === 'solar') {
            // Re-read wall clock only every 15 seconds (zero GLib.DateTime allocation at 30fps!)
            const nowUs = GLib.get_monotonic_time();
            if (nowUs - this._solarCacheUs > 15000000 || this._solarCacheUs === 0) {
                this._solarCacheUs = nowUs;
                const now = GLib.DateTime.new_now_local();
                const h = now.get_hour() + now.get_minute() / 60.0;
                const s = 0.5 + 0.5 * Math.cos(((h - 1.0) / 24.0) * 2.0 * Math.PI);
                const t = Math.max(0.0, Math.min(1.0, (s - 0.25) / 0.5));
                this._solarCachedDark = t * t * (3.0 - 2.0 * t);
            }
            return this._solarCachedDark;
        }
        return this._schemeDark ? 1.0 : 0.0;
    }

    _destroyActors() {
        for (const item of this._effects)
            item.dispose?.();
        for (const actor of this._actors) {
            if (actor.get_parent())
                actor.get_parent().remove_child(actor);
            actor.destroy();
        }
        this._actors = [];
        this._effects = [];
    }

    _syncActorVisibility() {
        const active = this._cfg.active;
        for (const actor of this._actors)
            actor.visible = active;
    }

    _scheduleRebuildActors() {
        if (this._rebuildTimerId) {
            GLib.source_remove(this._rebuildTimerId);
            this._rebuildTimerId = 0;
        }
        this._rebuildTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            this._rebuildTimerId = 0;
            if (this._settings)
                this._rebuildActors();
            return GLib.SOURCE_REMOVE;
        });
    }

    _pushUniformsNow(forceAllMonitors = false) {
        const cfg = this._cfg;
        if (this._effects.length === 0)
            return;

        const isOrbit = cfg.motion === 'orbit';
        let orbitState = null;
        let driftFlat = null;
        if (isOrbit && this._orbitProjector) {
            const orbitTime = this._timeSec * 0.50;
            orbitState = this._orbitProjector.update(
                orbitTime, cfg.orbitTilt, cfg.orbitRoll, cfg.orbitDepth, cfg.orbitSpread, cfg.airiness
            );
        } else if (this._driftScratch) {
            driftFlat = computeParallaxDrifts(this._timeSec, this._driftScratch);
        }

        for (let i = 0; i < this._effects.length; i++) {
            const item = this._effects[i];
            if (!forceAllMonitors && cfg.pauseOnMaximized && this._occludedMonitors.has(item.monitorIndex))
                continue;
            if (item.isDirect) {
                if (item.isOrbit && orbitState) {
                    item.content.updateOrbit(
                        item.aspect, this._currentDark,
                        cfg.palette, cfg.zoom, cfg.grain, orbitState
                    );
                } else if (!item.isOrbit && driftFlat) {
                    item.content.updateParallax(
                        driftFlat, item.aspect, this._currentDark,
                        cfg.palette, cfg.zoom, cfg.airiness, cfg.grain
                    );
                }
            } else if (item.isOrbit && orbitState) {
                item.effect.updateUniforms(
                    item.aspect, this._currentDark,
                    cfg.palette, cfg.zoom, cfg.grain, orbitState
                );
            } else if (!item.isOrbit && driftFlat) {
                item.effect.updateUniforms(
                    driftFlat, item.aspect, this._currentDark,
                    cfg.palette, cfg.zoom, cfg.airiness, cfg.grain
                );
            }
        }
    }

    _ensureLutHandle() {
        if (this._lutHandle)
            return this._lutHandle;
        if (this._directFailed)
            return null;
        try {
            const ctx = getCoglContext();
            if (!ctx)
                throw new Error('Cogl.Context unavailable');
            const handle = createNoiseLutTexture(ctx);
            if (!handle?.tex)
                throw new Error('Failed to create 256x256 noise LUT texture');
            this._lutHandle = {ctx, tex: handle.tex, owner: handle.owner};
            return this._lutHandle;
        } catch (e) {
            this._directFailed = true;
            console.warn(`[lavis-aquarelle-live] Direct Cogl LUT pipeline unavailable, using Shell.GLSLEffect fallback: ${e}`);
            return null;
        }
    }

    _rebuildActors() {
        const hadTimeline = Boolean(this._timeline);
        if (hadTimeline)
            this._stopTimer();
        this._destroyActors();
        const bgGroup = Main.layoutManager._backgroundGroup;
        if (!bgGroup)
            return;

        const active = this._cfg.active;
        const effScale = Math.max(0.5, Math.min(1.0, this._cfg.renderScale));
        const isOrbit = this._cfg.motion === 'orbit';
        const lut = this._ensureLutHandle();
        const monitors = Main.layoutManager.monitors;

        for (let mIdx = 0; mIdx < monitors.length; mIdx++) {
            const monitor = monitors[mIdx];
            const isNative = effScale >= 0.98;
            const w = isNative ? monitor.width : Math.max(1, Math.round(monitor.width * effScale));
            const h = isNative ? monitor.height : Math.max(1, Math.round(monitor.height * effScale));
            const aspect = monitor.width / Math.max(monitor.height, 1);

            let builtDirect = false;
            if (lut && !this._directFailed) {
                try {
                    const content = new DirectWatercolorContent(lut.ctx, lut.tex, isOrbit);
                    const actor = new Clutter.Actor({
                        x: monitor.x,
                        y: monitor.y,
                        width: w,
                        height: h,
                        scale_x: isNative ? 1.0 : (monitor.width / w),
                        scale_y: isNative ? 1.0 : (monitor.height / h),
                        reactive: false,
                        visible: active,
                        content,
                    });
                    // At 100% GPU quality: ZERO intermediate 4K FBO (draws directly to desktop framebuffer!).
                    // Below 100%: compact w x h offscreen FBO with the same 2.6x faster hardware LUT shader!
                    if (!isNative && typeof actor.set_offscreen_redirect === 'function')
                        actor.set_offscreen_redirect(Clutter.OffscreenRedirect.ALWAYS);

                    bgGroup.add_child(actor);
                    bgGroup.set_child_above_sibling(actor, null);
                    this._actors.push(actor);
                    this._effects.push({
                        content,
                        aspect,
                        monitorIndex: mIdx,
                        isOrbit,
                        isDirect: true,
                        dispose: () => content.dispose(),
                    });
                    builtDirect = true;
                } catch (e) {
                    this._directFailed = true;
                    console.warn(`[lavis-aquarelle-live] DirectWatercolorContent failed, falling back to Shell.GLSLEffect: ${e}`);
                }
            }

            if (!builtDirect) {
                const actor = new St.Widget({
                    x: monitor.x,
                    y: monitor.y,
                    width: w,
                    height: h,
                    scale_x: monitor.width / w,
                    scale_y: monitor.height / h,
                    reactive: false,
                    visible: active,
                    style: 'background-color: #0b111e;',
                });
                const effect = isOrbit ? new WatercolorOrbitEffect() : new WatercolorShaderEffect();
                actor.add_effect(effect);
                bgGroup.add_child(actor);
                bgGroup.set_child_above_sibling(actor, null);
                this._actors.push(actor);
                this._effects.push({effect, aspect, monitorIndex: mIdx, isOrbit, isDirect: false});
            }
        }
        this._pushUniformsNow(true);
        if (hadTimeline)
            this._restartTimer();
    }

    _stopTimer() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._timeline) {
            if (this._timelineFrameId) {
                this._timeline.disconnect(this._timelineFrameId);
                this._timelineFrameId = 0;
            }
            this._timeline.stop();
            this._timeline = null;
        }
    }

    _ensureRunningOrRepaint() {
        if (!this._cfg.active)
            return;
        if (!this._timeoutId && !this._timeline)
            this._restartTimer();
        else
            this._pushUniformsNow(true);
    }

    _tickFrame() {
        if (!this._settings || !this._cfg.active) {
            this._stopTimer();
            return false;
        }

        const nowUs = GLib.get_monotonic_time();
        const dt = Math.min(0.25, Math.max(0.0, (nowUs - this._lastTickUs) / 1000000.0));
        this._lastTickUs = nowUs;

        const effPaused = this._isAllEffectivelyPaused();
        if (!effPaused)
            this._timeSec += dt * this._cfg.speed;

        const tDark = this._targetDarkMix();
        const darkFading = Math.abs(tDark - this._currentDark) >= 0.002;
        if (darkFading)
            this._currentDark += (tDark - this._currentDark) * Math.min(1.0, dt * 2.8);
        else
            this._currentDark = tDark;

        this._pushUniformsNow(darkFading);

        const isDarkNow = this._currentDark >= 0.5;
        if (isDarkNow !== this._lastDotDark) {
            this._lastDotDark = isDarkNow;
            if (this._indicator)
                this._indicator.syncPanelDot();
        }

        // Sleep completely at 0% GPU / 0% CPU when paused, occluded, or Reduce-Motion is active!
        if (effPaused && !darkFading) {
            this._stopTimer();
            return false;
        }
        return true;
    }

    _restartTimer() {
        this._stopTimer();
        if (!this._cfg.active)
            return;

        const paused = this._isAllEffectivelyPaused();
        const targetDark = this._targetDarkMix();
        if (paused && Math.abs(targetDark - this._currentDark) < 0.002) {
            this._currentDark = targetDark;
            this._pushUniformsNow(true);
            return;
        }

        this._lastTickUs = GLib.get_monotonic_time();

        // Auto VSync mode (fps == 0): bind directly to Clutter's hardware VSync frame clock (60–240+ Hz / VRR!)
        if (this._cfg.fps <= 0 && this._actors.length > 0) {
            const tl = new Clutter.Timeline({
                actor: this._actors[0],
                duration: 1000,
                repeat_count: -1,
            });
            this._timeline = tl;
            this._timelineFrameId = tl.connect('new-frame', () => {
                this._tickFrame();
            });
            tl.start();
            return;
        }

        const fps = Math.max(15, Math.min(240, this._cfg.fps));
        const intervalMs = Math.max(4, Math.round(1000 / fps));

        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, intervalMs, () => {
            if (!this._tickFrame())
                return GLib.SOURCE_REMOVE;
            return GLib.SOURCE_CONTINUE;
        });
    }
}
