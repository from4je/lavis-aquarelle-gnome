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

import {WATERCOLOR_GLSL_DECLARATIONS, WATERCOLOR_GLSL_CODE} from './shader.js';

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

const MODES = [
    {id: 'auto',  short: T('Auto', 'Auto'),            label: T('Auto (follow GNOME theme)', 'Auto (suit le thème GNOME)')},
    {id: 'solar', short: T('Solar 24h', 'Solaire 24h'), label: T('24h Solar Cycle', 'Cycle Solaire 24h')},
    {id: 'dark',  short: T('Night', 'Nuit'),            label: T('Night', 'Nuit')},
    {id: 'light', short: T('Day', 'Jour'),              label: T('Day', 'Jour')},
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
        this._timeLoc = this.get_uniform_location('u_time');
        this._aspectLoc = this.get_uniform_location('u_aspect');
        this._darkLoc = this.get_uniform_location('u_dark');
        this._paletteLoc = this.get_uniform_location('u_palette');
        this._zoomLoc = this.get_uniform_location('u_zoom');
        this._airinessLoc = this.get_uniform_location('u_airiness');
        this._grainLoc = this.get_uniform_location('u_grain');
    }

    vfunc_build_pipeline() {
        this.add_glsl_snippet(
            Cogl.SnippetHook.FRAGMENT,
            WATERCOLOR_GLSL_DECLARATIONS,
            WATERCOLOR_GLSL_CODE,
            true
        );
    }

    updateUniforms(timeSec, aspect, darkMix, paletteIndex, zoom, airiness, grain) {
        this.set_uniform_float(this._timeLoc, 1, [timeSec]);
        this.set_uniform_float(this._aspectLoc, 1, [aspect]);
        this.set_uniform_float(this._darkLoc, 1, [darkMix]);
        this.set_uniform_float(this._paletteLoc, 1, [paletteIndex]);
        this.set_uniform_float(this._zoomLoc, 1, [zoom]);
        this.set_uniform_float(this._airinessLoc, 1, [airiness]);
        this.set_uniform_float(this._grainLoc, 1, [grain]);
        this.queue_repaint();
    }
});

const LavisIndicator = GObject.registerClass(
class LavisIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'Lavis Aquarelle', false);
        this._ext = extension;
        this._settings = extension._settings;
        this._syncing = false;

        // Top-bar monochrome symbolic icon + subtle live palette indicator dot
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
        this.syncFromSettings();
    }

    _buildMenu() {
        // 1. Live wallpaper ON/OFF + Animation Play/Pause switches (stay open on toggle)
        this._activeSwitch = new StayOpenSwitchMenuItem(
            T('Live wallpaper (GLSL)', 'Fond animé (GLSL)'),
            this._settings.get_boolean('active')
        );
        this._activeSwitch.connect('toggled', (_item, state) => {
            if (!this._syncing)
                this._settings.set_boolean('active', state);
        });
        this.menu.addMenuItem(this._activeSwitch);

        this._playSwitch = new StayOpenSwitchMenuItem(
            T('Motion active', 'Animation en mouvement'),
            !this._settings.get_boolean('paused')
        );
        this._playSwitch.connect('toggled', (_item, state) => {
            if (!this._syncing)
                this._settings.set_boolean('paused', !state);
        });
        this.menu.addMenuItem(this._playSwitch);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // 2. Palette submenu (stays open on selection for effortless live comparison!)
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

        // 3. Mode submenu (Auto / Solar 24h / Night / Day — stays open on selection)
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

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // 4. Interactive real-time sliders (quantized cleanly — zero bounce!)
        this._speedCtrl = this._addSlider(
            T('Speed', 'Vitesse'), 0.2, 3.5, 1.2,
            v => `${(Math.round(v * 10) / 10).toFixed(1)}×`,
            v => {
                const q = Math.round(v * 10) / 10;
                if (Math.abs(q - this._settings.get_double('speed')) >= 0.01)
                    this._settings.set_double('speed', q);
            }
        );
        this._zoomCtrl = this._addSlider(
            T('Zoom', 'Zoom'), 0.6, 1.8, 1.0,
            v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
            v => {
                const q = Math.round(v * 20) / 20;
                if (Math.abs(q - this._settings.get_double('zoom')) >= 0.005)
                    this._settings.set_double('zoom', q);
            }
        );
        this._airCtrl = this._addSlider(
            T('Paper airiness', 'Aération du papier'), 0.0, 1.0, 0.5,
            v => `${Math.round(v * 100)} %`,
            v => {
                const q = Math.round(v * 100) / 100;
                if (Math.abs(q - this._settings.get_double('airiness')) >= 0.005)
                    this._settings.set_double('airiness', q);
            }
        );
        this._grainCtrl = this._addSlider(
            T('Paper grain', 'Grain du papier'), 0.0, 1.0, 0.15,
            v => `${Math.round(v * 100)} %`,
            v => {
                const q = Math.round(v * 100) / 100;
                if (Math.abs(q - this._settings.get_double('grain')) >= 0.005)
                    this._settings.set_double('grain', q);
            }
        );
        this._fpsCtrl = this._addSlider(
            T('Frame rate', 'Fluidité'), 15, 60, 30,
            v => `${Math.round(v / 5) * 5} ${T('fps', 'ips')}`,
            v => {
                const q = Math.max(15, Math.min(60, Math.round(v / 5) * 5));
                if (q !== this._settings.get_int('fps'))
                    this._settings.set_int('fps', q);
            }
        );

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // 5. Quick actions
        const resetItem = new StayOpenMenuItem(T('Reset settings', 'Réinitialiser les réglages'), () => {
            this._settings.set_boolean('active', true);
            this._settings.set_boolean('paused', false);
            this._settings.set_double('speed', 1.2);
            this._settings.set_double('zoom', 1.0);
            this._settings.set_double('airiness', 0.5);
            this._settings.set_double('grain', 0.15);
            this._settings.set_int('fps', 30);
        });
        this.menu.addMenuItem(resetItem);

        const prefsItem = new PopupMenu.PopupMenuItem(T('Preferences…', 'Préférences avancées…'));
        prefsItem.connect('activate', () => {
            this._ext.openPreferences();
        });
        this.menu.addMenuItem(prefsItem);
    }

    _addSlider(title, min, max, defaultVal, formatFn, onCommit) {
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
        slider.connect('drag-begin', () => {
            dragging = true;
        });
        slider.connect('drag-end', () => {
            dragging = false;
            const val = min + slider.value * (max - min);
            onCommit(val);
        });
        slider.connect('notify::value', () => {
            const val = min + slider.value * (max - min);
            valueLabel.text = formatFn(val);
            if (!this._syncing)
                onCommit(val);
        });

        container.add_child(header);
        container.add_child(slider);
        item.add_child(container);
        this.menu.addMenuItem(item);

        return {
            setValue: val => {
                if (dragging)
                    return;
                const clamped = Math.max(min, Math.min(max, val));
                slider.value = (clamped - min) / (max - min);
                valueLabel.text = formatFn(clamped);
            },
        };
    }

    syncFromSettings() {
        this._syncing = true;
        try {
            const active = this._settings.get_boolean('active');
            const paused = this._settings.get_boolean('paused');
            const occluded = this._ext._occluded && this._settings.get_boolean('pause-on-maximized');
            const palIdx = Math.max(0, Math.min(PALETTES.length - 1, this._settings.get_int('palette')));
            const modeId = this._settings.get_string('mode');

            this._activeSwitch.setToggleState(active);
            this._playSwitch.setToggleState(!paused);
            this._playSwitch.setSensitive(active);
            this._playSwitch.label.text = (active && !paused && occluded)
                ? T('Motion active (auto-paused)', 'Animation (en veille GPU)')
                : T('Motion active', 'Animation en mouvement');

            const pal = PALETTES[palIdx];
            this._paletteHint.text = pal.name.replace(/^Lavis\s+/, '');
            this._paletteItems.forEach((item, idx) => {
                item.setOrnament(idx === palIdx ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
            });

            const modeObj = MODES.find(m => m.id === modeId) || MODES[0];
            this._modeHint.text = modeObj.short;
            for (const entry of this._modeItems) {
                entry.item.setOrnament(
                    entry.id === modeObj.id ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE
                );
            }

            this._speedCtrl.setValue(this._settings.get_double('speed'));
            this._zoomCtrl.setValue(this._settings.get_double('zoom'));
            this._airCtrl.setValue(this._settings.get_double('airiness'));
            this._grainCtrl.setValue(this._settings.get_double('grain'));
            this._fpsCtrl.setValue(this._settings.get_int('fps'));

            const isDark = this._ext._currentDark >= 0.5;
            const dotColor = active
                ? (isDark ? pal.dotDark : pal.dotLight)
                : 'rgba(160, 165, 175, 0.45)';
            const dotOpacity = active && (paused || occluded) ? 130 : 255;
            this._panelDot.set_style(`background-color: ${dotColor};`);
            this._panelDot.opacity = dotOpacity;
        } finally {
            this._syncing = false;
        }
    }
});

export default class LavisAquarelleLiveExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._ifaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._bgSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._actors = [];
        this._effects = [];
        this._indicator = null;
        this._timeSec = _savedTimeSec;
        this._lastTickUs = GLib.get_monotonic_time();
        this._currentDark = this._targetDarkMix();
        this._lastDotDark = this._currentDark >= 0.5;
        this._occluded = false;
        this._timeoutId = 0;

        this._monitorsChangedId = Main.layoutManager.connect('monitors-changed', () => {
            this._rebuildActors();
            this._updateOcclusion();
        });
        this._ifaceChangedId = this._ifaceSettings.connect('changed::color-scheme', () => {
            this._ensureRunningOrRepaint();
            if (this._indicator)
                this._indicator.syncFromSettings();
        });

        // Smart GPU occlusion listeners (auto-pause at 0% GPU when desktop is fully covered)
        this._wsChangedId = global.workspace_manager.connect('active-workspace-changed', () => {
            this._updateOcclusion();
        });
        this._restackedId = global.display.connect('restacked', () => {
            this._updateOcclusion();
        });
        this._wmSizeChangedId = global.window_manager.connect('size-changed', () => {
            this._updateOcclusion();
        });
        this._wmMinimizeId = global.window_manager.connect('minimize', () => {
            this._updateOcclusion();
        });
        this._wmUnminimizeId = global.window_manager.connect('unminimize', () => {
            this._updateOcclusion();
        });
        this._wmDestroyId = global.window_manager.connect('destroy', () => {
            this._updateOcclusion();
        });

        this._settingsChangedId = this._settings.connect('changed', (_s, key) => {
            if (key === 'show-indicator') {
                this._syncIndicatorVisibility();
                return;
            }
            if (key === 'palette' && this._settings.get_boolean('sync-static'))
                this._syncStaticWallpaper(this._settings.get_int('palette'));

            if (key === 'active')
                this._syncActorVisibility();

            if (key === 'pause-on-maximized') {
                this._updateOcclusion();
                if (this._indicator)
                    this._indicator.syncFromSettings();
                return;
            }

            if (key === 'fps' || key === 'active' || key === 'paused' || key === 'mode')
                this._restartTimer();
            else
                this._pushUniformsNow();

            if (this._indicator)
                this._indicator.syncFromSettings();
        });

        this._rebuildActors();
        this._syncIndicatorVisibility();
        this._updateOcclusion();
        this._restartTimer();
    }

    disable() {
        _savedTimeSec = this._timeSec;
        this._stopTimer();
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        if (this._monitorsChangedId) {
            Main.layoutManager.disconnect(this._monitorsChangedId);
            this._monitorsChangedId = 0;
        }
        if (this._ifaceChangedId) {
            this._ifaceSettings.disconnect(this._ifaceChangedId);
            this._ifaceChangedId = 0;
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
        this._bgSettings = null;
        this._ifaceSettings = null;
        this._settings = null;
    }

    _computeOccluded() {
        const monitors = Main.layoutManager.monitors;
        if (!monitors || monitors.length === 0)
            return false;

        const ws = global.workspace_manager.get_active_workspace();
        if (!ws)
            return false;

        const covered = new Set();
        for (const win of ws.list_windows()) {
            if (!win || win.minimized || !win.showing_on_its_workspace())
                continue;
            const wtype = win.get_window_type();
            if (wtype === Meta.WindowType.DESKTOP || wtype === Meta.WindowType.DOCK)
                continue;
            const isMax = Boolean(win.maximized_horizontally && win.maximized_vertically);
            if (win.is_fullscreen() || isMax)
                covered.add(win.get_monitor());
        }
        return covered.size >= monitors.length;
    }

    _updateOcclusion() {
        if (!this._settings)
            return;
        const next = this._settings.get_boolean('pause-on-maximized') && this._computeOccluded();
        if (next === this._occluded)
            return;
        this._occluded = next;
        this._restartTimer();
        if (this._indicator)
            this._indicator.syncFromSettings();
    }

    _isEffectivelyPaused() {
        return this._settings.get_boolean('paused') ||
            (this._settings.get_boolean('pause-on-maximized') && this._occluded);
    }

    _syncIndicatorVisibility() {
        const show = this._settings.get_boolean('show-indicator');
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
        const bgDir = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share', 'backgrounds', 'lavis-aquarelle']);
        const lightPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-jour.png`]);
        const darkPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-nuit.png`]);
        if (GLib.file_test(lightPath, GLib.FileTest.EXISTS))
            this._bgSettings.set_string('picture-uri', `file://${lightPath}`);
        if (GLib.file_test(darkPath, GLib.FileTest.EXISTS))
            this._bgSettings.set_string('picture-uri-dark', `file://${darkPath}`);
    }

    _targetDarkMix() {
        const mode = this._settings.get_string('mode');
        if (mode === 'dark')
            return 1.0;
        if (mode === 'light')
            return 0.0;
        if (mode === 'solar') {
            const now = GLib.DateTime.new_now_local();
            const h = now.get_hour() + now.get_minute() / 60.0;
            const s = 0.5 + 0.5 * Math.cos(((h - 1.0) / 24.0) * 2.0 * Math.PI);
            const t = Math.max(0.0, Math.min(1.0, (s - 0.25) / 0.5));
            return t * t * (3.0 - 2.0 * t);
        }
        const scheme = this._ifaceSettings.get_string('color-scheme');
        return scheme === 'prefer-dark' ? 1.0 : 0.0;
    }

    _destroyActors() {
        for (const actor of this._actors) {
            if (actor.get_parent())
                actor.get_parent().remove_child(actor);
            actor.destroy();
        }
        this._actors = [];
        this._effects = [];
    }

    _syncActorVisibility() {
        const active = this._settings.get_boolean('active');
        for (const actor of this._actors)
            actor.visible = active;
    }

    _pushUniformsNow() {
        const palette = this._settings.get_int('palette');
        const zoom = this._settings.get_double('zoom');
        const airiness = this._settings.get_double('airiness');
        const grain = this._settings.get_double('grain');
        for (const item of this._effects)
            item.effect.updateUniforms(this._timeSec, item.aspect, this._currentDark, palette, zoom, airiness, grain);
    }

    _rebuildActors() {
        this._destroyActors();
        const bgGroup = Main.layoutManager._backgroundGroup;
        if (!bgGroup)
            return;

        const active = this._settings.get_boolean('active');
        for (const monitor of Main.layoutManager.monitors) {
            const actor = new St.Widget({
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                reactive: false,
                visible: active,
                style: 'background-color: #0b111e;',
            });
            const effect = new WatercolorShaderEffect();
            actor.add_effect(effect);
            bgGroup.add_child(actor);
            bgGroup.set_child_above_sibling(actor, null);
            const aspect = monitor.width / Math.max(monitor.height, 1);
            this._actors.push(actor);
            this._effects.push({effect, aspect});
        }
        this._pushUniformsNow();
    }

    _stopTimer() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
    }

    _ensureRunningOrRepaint() {
        if (!this._settings.get_boolean('active'))
            return;
        if (!this._timeoutId)
            this._restartTimer();
        else
            this._pushUniformsNow();
    }

    _restartTimer() {
        this._stopTimer();
        if (!this._settings.get_boolean('active'))
            return;

        const paused = this._isEffectivelyPaused();
        const targetDark = this._targetDarkMix();
        if (paused && Math.abs(targetDark - this._currentDark) < 0.002) {
            this._currentDark = targetDark;
            this._pushUniformsNow();
            return;
        }

        const fps = Math.max(10, Math.min(60, this._settings.get_int('fps')));
        const intervalMs = Math.max(16, Math.round(1000 / fps));
        this._lastTickUs = GLib.get_monotonic_time();

        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, intervalMs, () => {
            if (!this._settings || !this._settings.get_boolean('active')) {
                this._timeoutId = 0;
                return GLib.SOURCE_REMOVE;
            }

            const nowUs = GLib.get_monotonic_time();
            const dt = Math.min(0.25, Math.max(0.0, (nowUs - this._lastTickUs) / 1000000.0));
            this._lastTickUs = nowUs;

            const effPaused = this._isEffectivelyPaused();
            const animEnabled = this._ifaceSettings.get_boolean('enable-animations');
            if (!effPaused && animEnabled)
                this._timeSec += dt * this._settings.get_double('speed');

            const tDark = this._targetDarkMix();
            this._currentDark += (tDark - this._currentDark) * Math.min(1.0, dt * 2.8);
            this._pushUniformsNow();

            // Auto-refresh top-bar dot when Solar 24h mode crosses Day <-> Night
            const isDarkNow = this._currentDark >= 0.5;
            if (isDarkNow !== this._lastDotDark) {
                this._lastDotDark = isDarkNow;
                if (this._indicator)
                    this._indicator.syncFromSettings();
            }

            // Once paused/occluded and Day/Night crossfade settles, sleep cleanly (0% GPU!)
            if (effPaused && Math.abs(tDark - this._currentDark) < 0.002) {
                this._currentDark = tDark;
                this._pushUniformsNow();
                this._timeoutId = 0;
                return GLib.SOURCE_REMOVE;
            }

            return GLib.SOURCE_CONTINUE;
        });
    }
}
