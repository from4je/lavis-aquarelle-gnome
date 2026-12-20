import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

const APP_ID = 'io.github.from4je.LavisAquarelle';
const EXT_UUID = 'lavis-aquarelle-live@lavis-aquarelle';
const SCHEMA_ID = 'org.gnome.shell.extensions.lavis-aquarelle-live';

const IS_FR = GLib.get_language_names().some(l => l.toLowerCase().startsWith('fr'));
const T = (en, fr) => (IS_FR ? fr : en);

const PALETTES = [
    {slug: 'aquarelle',  name: 'Aquarelle',  swatches: ['#2f6ee5', '#e89b5a', '#c95c48']},
    {slug: 'sumie',      name: 'Sumi-e',     swatches: ['#525666', '#d9b355', '#8c8984']},
    {slug: 'botanique',  name: 'Botanique',  swatches: ['#2e9678', '#77b887', '#c9a66b']},
    {slug: 'cyanotype',  name: 'Cyanotype',  swatches: ['#1c6ec4', '#26b0c4', '#d4b578']},
    {slug: 'crepuscule', name: 'Crépuscule', swatches: ['#7a48d6', '#d15a8e', '#e5b25c']},
    {slug: 'sakura',     name: 'Sakura',     swatches: ['#e56b96', '#f0a68b', '#6bb078']},
    {slug: 'boreal',     name: 'Boréal',     swatches: ['#23c496', '#2ea2d9', '#5a6ae0']},
    {slug: 'carnet',     name: 'Carnet',     swatches: ['#a86232', '#d99844', '#c9a374']},
    {slug: 'alphabet',   name: 'Alphabet',   swatches: ['#4285f4', '#ea4335', '#fbbc05', '#34a853']},
];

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
    return fps <= 0 ? T('Auto', 'Auto') : `${fps} ${T('fps', 'ips')}`;
}

const MODES = [
    {id: 'auto',  label: T('Auto (GNOME theme)', 'Auto (thème GNOME)')},
    {id: 'solar', label: T('24h Solar Cycle', 'Cycle Solaire 24h')},
    {id: 'dark',  label: T('Night', 'Nuit')},
    {id: 'light', label: T('Day', 'Jour')},
];

const MOTIONS = [
    {id: 'parallax', label: T('4D Parallax (drifting washes)', 'Parallaxe 4D (plans dérivants)')},
    {id: 'orbit',    label: T('3D Orbit (tilted central axis)', 'Orbite 3D (axe central incliné)')},
];

function dataHome() {
    return GLib.get_user_data_dir();
}

function loadExtensionSettings() {
    const schemaDir = GLib.build_filenamev([dataHome(), 'gnome-shell', 'extensions', EXT_UUID, 'schemas']);
    if (!GLib.file_test(GLib.build_filenamev([schemaDir, 'gschemas.compiled']), GLib.FileTest.EXISTS))
        return null;
    const src = Gio.SettingsSchemaSource.new_from_directory(
        schemaDir, Gio.SettingsSchemaSource.get_default(), false
    );
    const schema = src.lookup(SCHEMA_ID, true);
    if (!schema)
        return null;
    return new Gio.Settings({settings_schema: schema});
}

function runCmd(argv) {
    try {
        const proc = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        const [, stdout, stderr] = proc.communicate_utf8(null, null);
        return {ok: proc.get_successful(), stdout: stdout || '', stderr: stderr || ''};
    } catch (e) {
        return {ok: false, stdout: '', stderr: String(e)};
    }
}

function getExtensionState() {
    const extDir = GLib.build_filenamev([dataHome(), 'gnome-shell', 'extensions', EXT_UUID]);
    if (!GLib.file_test(extDir, GLib.FileTest.IS_DIR))
        return {installed: false, discovered: false, enabled: false, state: 'MISSING'};

    // Fast <1ms D-Bus query to GNOME Shell (avoids spawning gnome-extensions subprocess!)
    try {
        const reply = Gio.DBus.session.call_sync(
            'org.gnome.Shell.Extensions',
            '/org/gnome/Shell/Extensions',
            'org.gnome.Shell.Extensions',
            'GetExtensionInfo',
            new GLib.Variant('(s)', [EXT_UUID]),
            new GLib.VariantType('(a{sv})'),
            Gio.DBusCallFlags.NONE,
            500,
            null
        );
        const dict = reply.get_child_value(0).recursiveUnpack();
        if (dict && Object.keys(dict).length > 0) {
            const st = Number(dict.state ?? 0);
            // GNOME Shell ExtensionState: 1 = ACTIVE / ENABLED, 2 = INACTIVE / DISABLED
            return {installed: true, discovered: true, enabled: st === 1, state: st === 1 ? 'ACTIVE' : 'INACTIVE'};
        }
        return {installed: true, discovered: false, enabled: false, state: 'NEEDS_RELOGIN'};
    } catch (_e) {
        // Fallback when GNOME Shell D-Bus is unavailable (e.g. headless / non-GNOME env)
        const res = runCmd(['gnome-extensions', 'info', EXT_UUID]);
        if (!res.ok)
            return {installed: true, discovered: false, enabled: false, state: 'NEEDS_RELOGIN'};
        const enabled = /Enabled:\s*Yes/i.test(res.stdout);
        const m = res.stdout.match(/State:\s*(\S+)/i);
        return {installed: true, discovered: true, enabled, state: m ? m[1].toUpperCase() : 'UNKNOWN'};
    }
}

function enableExtensionFast() {
    try {
        Gio.DBus.session.call_sync(
            'org.gnome.Shell.Extensions',
            '/org/gnome/Shell/Extensions',
            'org.gnome.Shell.Extensions',
            'EnableExtension',
            new GLib.Variant('(s)', [EXT_UUID]),
            new GLib.VariantType('(b)'),
            Gio.DBusCallFlags.NONE,
            500,
            null
        );
        return true;
    } catch (_e) {
        return runCmd(['gnome-extensions', 'enable', EXT_UUID]).ok;
    }
}

function ensureExtensionEnabled() {
    const info = getExtensionState();
    if (!info.installed)
        return info;
    if (info.discovered && !info.enabled) {
        enableExtensionFast();
        return getExtensionState();
    }
    if (!info.discovered) {
        // Pre-register in org.gnome.shell enabled-extensions so Wayland activates it on next login
        try {
            const shellSettings = new Gio.Settings({schema_id: 'org.gnome.shell'});
            const cur = shellSettings.get_strv('enabled-extensions');
            if (!cur.includes(EXT_UUID)) {
                cur.push(EXT_UUID);
                shellSettings.set_strv('enabled-extensions', cur);
            }
        } catch (_e) {}
    }
    return info;
}

function syncStaticWallpaper(palIdx) {
    const pal = PALETTES[palIdx];
    if (!pal)
        return;
    try {
        const bgSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        const bgDir = GLib.build_filenamev([dataHome(), 'backgrounds', 'lavis-aquarelle']);
        const lightPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-jour.png`]);
        const darkPath = GLib.build_filenamev([bgDir, `lavis-${pal.slug}-nuit.png`]);
        if (GLib.file_test(lightPath, GLib.FileTest.EXISTS))
            bgSettings.set_string('picture-uri', `file://${lightPath}`);
        if (GLib.file_test(darkPath, GLib.FileTest.EXISTS))
            bgSettings.set_string('picture-uri-dark', `file://${darkPath}`);
    } catch (_e) {}
}

function openWebGLPreview() {
    const htmlPath = GLib.build_filenamev([dataHome(), 'backgrounds', 'lavis-aquarelle', 'live-shader-preview.html']);
    if (GLib.file_test(htmlPath, GLib.FileTest.EXISTS))
        Gio.AppInfo.launch_default_for_uri(`file://${htmlPath}`, null);
}

// --- Fast headless CLI actions (for GNOME Desktop Actions / shortcuts) ---
function handleCliFlags(argv) {
    if (argv.includes('-h') || argv.includes('--help')) {
        print('Usage: lavis-aquarelle-gnome [OPTION]');
        print('  (no args)        Open the Lavis Aquarelle control window');
        print('  --start          Enable and start the live GLSL wallpaper service');
        print('  --stop           Switch to static wallpaper (0% GPU)');
        print('  --toggle         Toggle live GLSL wallpaper on/off');
        print('  --toggle-pause   Pause or resume live animation (0% GPU when paused)');
        print('  --motion MODE    Switch motion style: parallax or orbit');
        print('  --preview        Open the standalone browser WebGL preview');
        return true;
    }
    if (argv.includes('--preview')) {
        openWebGLPreview();
        return true;
    }
    const settings = loadExtensionSettings();
    const motionFlagIdx = argv.indexOf('--motion');
    if (motionFlagIdx >= 0) {
        const chosen = argv[motionFlagIdx + 1];
        if (settings && (chosen === 'parallax' || chosen === 'orbit')) {
            settings.set_string('motion', chosen);
            Gio.Settings.sync();
        }
        return true;
    }
    if (argv.includes('--start')) {
        ensureExtensionEnabled();
        if (settings) {
            settings.set_boolean('active', true);
            settings.set_boolean('paused', false);
            Gio.Settings.sync();
        }
        return true;
    }
    if (argv.includes('--stop')) {
        if (settings) {
            settings.set_boolean('active', false);
            Gio.Settings.sync();
        }
        return true;
    }
    if (argv.includes('--toggle-pause')) {
        if (settings) {
            settings.set_boolean('paused', !settings.get_boolean('paused'));
            Gio.Settings.sync();
        }
        return true;
    }
    if (argv.includes('--toggle')) {
        if (settings) {
            const next = !settings.get_boolean('active');
            if (next)
                ensureExtensionEnabled();
            settings.set_boolean('active', next);
            Gio.Settings.sync();
        }
        return true;
    }
    return false;
}

if (handleCliFlags(ARGV))
    System.exit(0);

// --- Native GTK4 / Libadwaita Control Center Application ---
const SWATCH_CSS = PALETTES.flatMap((pal, pIdx) =>
    pal.swatches.map((hex, sIdx) => `.lavis-sw-${pIdx}-${sIdx} { background-color: ${hex}; }`)
).join('\n');

const CSS = `
button.lavis-palette-card {
    padding: 10px 10px;
    border-radius: 12px;
    border: 1.5px solid alpha(@window_fg_color, 0.12);
    background-color: alpha(@window_fg_color, 0.04);
    background-image: none;
    box-shadow: none;
    transition: all 140ms ease;
}
button.lavis-palette-card:hover {
    background-color: alpha(@window_fg_color, 0.09);
    border-color: alpha(@accent_bg_color, 0.55);
}
button.lavis-palette-card.selected {
    border-color: @accent_bg_color;
    background-color: alpha(@accent_bg_color, 0.18);
}
.lavis-swatch {
    min-width: 13px;
    min-height: 13px;
    border-radius: 99px;
    border: 1px solid rgba(255, 255, 255, 0.28);
}
.lavis-palette-name {
    font-size: 0.88em;
    font-weight: 600;
}
.lavis-status-pill {
    padding: 4px 11px;
    border-radius: 99px;
    font-size: 0.82em;
    font-weight: 700;
}
.lavis-status-live {
    background-color: alpha(@success_bg_color, 0.22);
    color: @success_color;
}
.lavis-status-paused {
    background-color: alpha(@warning_bg_color, 0.22);
    color: @warning_color;
}
.lavis-status-off {
    background-color: alpha(@window_fg_color, 0.10);
    color: alpha(@window_fg_color, 0.72);
}
.lavis-slider-val {
    font-feature-settings: "tnum";
    opacity: 0.78;
    min-width: 56px;
}
${SWATCH_CSS}
`;

const app = new Adw.Application({
    application_id: APP_ID,
    flags: Gio.ApplicationFlags.DEFAULT_FLAGS,
});

app.connect('activate', () => {
    let win = app.active_window;
    if (win) {
        win.present();
        return;
    }

    // Load custom CSS cleanly and set application icon
    Gtk.Window.set_default_icon_name('lavis-aquarelle-gnome');
    const cssProvider = new Gtk.CssProvider();
    cssProvider.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(
        Gdk.Display.get_default(), cssProvider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
    );

    const settings = loadExtensionSettings();
    let extInfo = ensureExtensionEnabled();

    win = new Adw.ApplicationWindow({
        application: app,
        title: 'Lavis Aquarelle',
        default_width: 540,
        default_height: 860,
    });

    const toolbarView = new Adw.ToolbarView();
    const header = new Adw.HeaderBar();
    const titleWidget = new Adw.WindowTitle({
        title: 'Lavis Aquarelle',
        subtitle: T('Live GPU Watercolor Desktop', 'Fond d’écran aquarelle animé'),
    });
    header.set_title_widget(titleWidget);

    const previewHtml = GLib.build_filenamev([dataHome(), 'backgrounds', 'lavis-aquarelle', 'live-shader-preview.html']);
    const previewBtn = new Gtk.Button({
        icon_name: 'web-browser-symbolic',
        tooltip_text: T('Open WebGL browser preview', 'Ouvrir l’aperçu WebGL dans le navigateur'),
        sensitive: GLib.file_test(previewHtml, GLib.FileTest.EXISTS),
    });
    previewBtn.connect('clicked', () => openWebGLPreview());
    header.pack_start(previewBtn);

    const resetBtn = new Gtk.Button({
        icon_name: 'view-refresh-symbolic',
        tooltip_text: T('Reset default settings', 'Réinitialiser les réglages par défaut'),
    });
    header.pack_end(resetBtn);
    toolbarView.add_top_bar(header);

    const outerBox = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});

    if (!settings || !extInfo.installed) {
        const statusPage = new Adw.StatusPage({
            icon_name: 'dialog-warning-symbolic',
            title: T('Extension not installed', 'Extension non installée'),
            description: T(
                'Run ./install.sh from lavis-aquarelle-gnome to install the GNOME Shell shader extension.',
                'Exécutez ./install.sh depuis lavis-aquarelle-gnome pour installer l’extension GNOME Shell.'
            ),
        });
        outerBox.append(statusPage);
        toolbarView.set_content(outerBox);
        win.set_content(toolbarView);
        win.present();
        return;
    }

    // Banner if GNOME Wayland has not yet discovered the newly installed extension
    const reloginBanner = new Adw.Banner({
        title: T(
            'Log out and log back in once so GNOME Wayland loads the live shader.',
            'Déconnectez-vous puis reconnectez-vous une fois pour charger le shader sous GNOME Wayland.'
        ),
        button_label: T('WebGL Preview', 'Aperçu WebGL'),
        revealed: !extInfo.discovered,
    });
    reloginBanner.connect('button-clicked', () => openWebGLPreview());
    outerBox.append(reloginBanner);

    const page = new Adw.PreferencesPage({vexpand: true});
    outerBox.append(page);

    // --- 1. Service status & main toggles ---
    const groupService = new Adw.PreferencesGroup({
        title: T('Live Wallpaper Service', 'Service fond d’écran animé'),
    });
    const statusPill = new Gtk.Label({valign: Gtk.Align.CENTER});
    groupService.set_header_suffix(statusPill);
    page.add(groupService);

    let syncing = false;

    const activeRow = new Adw.SwitchRow({
        title: T('Live GLSL wallpaper', 'Fond animé actif (GLSL)'),
        subtitle: T(
            'Turn off to reveal the airy static wallpaper underneath (0% GPU)',
            'Désactiver pour afficher le fond statique dessous (0 % GPU)'
        ),
        active: settings.get_boolean('active'),
    });
    activeRow.connect('notify::active', () => {
        if (syncing) return;
        const on = activeRow.active;
        if (on)
            extInfo = ensureExtensionEnabled();
        settings.set_boolean('active', on);
        refreshUi();
    });
    groupService.add(activeRow);

    const playRow = new Adw.SwitchRow({
        title: T('Motion active', 'Animation en mouvement'),
        subtitle: T(
            'Pause freezes the current watercolor frame at 0% GPU',
            'En pause, la toile reste figée à 0 % GPU'
        ),
        active: !settings.get_boolean('paused'),
    });
    playRow.connect('notify::active', () => {
        if (syncing) return;
        settings.set_boolean('paused', !playRow.active);
        refreshUi();
    });
    groupService.add(playRow);

    const modeRow = new Adw.ComboRow({
        title: T('Day / Night mode', 'Mode Jour / Nuit'),
        model: Gtk.StringList.new(MODES.map(m => m.label)),
    });
    modeRow.connect('notify::selected', () => {
        if (syncing) return;
        const chosen = MODES[modeRow.selected];
        if (chosen && settings.get_string('mode') !== chosen.id)
            settings.set_string('mode', chosen.id);
    });
    groupService.add(modeRow);

    const motionRow = new Adw.ComboRow({
        title: T('Motion style', 'Style de mouvement'),
        model: Gtk.StringList.new(MOTIONS.map(m => m.label)),
    });
    motionRow.connect('notify::selected', () => {
        if (syncing) return;
        const chosen = MOTIONS[motionRow.selected];
        if (chosen && settings.get_string('motion') !== chosen.id)
            settings.set_string('motion', chosen.id);
    });
    groupService.add(motionRow);

    // --- 2. Visual 3x3 Palette Grid ---
    const groupPalettes = new Adw.PreferencesGroup({
        title: T('Palettes', 'Palettes'),
        description: T(
            'Click any palette to switch the live desktop and static wallpaper instantly.',
            'Cliquez une palette pour changer instantanément le bureau animé et le fond statique.'
        ),
    });
    page.add(groupPalettes);

    const flow = new Gtk.FlowBox({
        selection_mode: Gtk.SelectionMode.NONE,
        max_children_per_line: 3,
        min_children_per_line: 3,
        column_spacing: 8,
        row_spacing: 8,
        homogeneous: true,
    });

    const palButtons = [];
    PALETTES.forEach((pal, idx) => {
        const btn = new Gtk.Button({css_classes: ['lavis-palette-card']});
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 6,
            halign: Gtk.Align.CENTER,
        });
        const dots = new Gtk.Box({spacing: 5, halign: Gtk.Align.CENTER});
        pal.swatches.forEach((_hex, sIdx) => {
            const dot = new Gtk.Box({css_classes: ['lavis-swatch', `lavis-sw-${idx}-${sIdx}`]});
            dots.append(dot);
        });
        const lbl = new Gtk.Label({label: pal.name, css_classes: ['lavis-palette-name']});
        box.append(dots);
        box.append(lbl);
        btn.set_child(box);
        btn.connect('clicked', () => {
            settings.set_int('palette', idx);
            if (settings.get_boolean('sync-static'))
                syncStaticWallpaper(idx);
        });
        flow.append(btn);
        palButtons.push(btn);
    });
    groupPalettes.add(flow);

    // --- 3. 3D Orbit Sliders (shown when Motion == 3D Orbit) ---
    const groupOrbit = new Adw.PreferencesGroup({
        title: T('3D Orbit Geometry', 'Géométrie Orbite 3D'),
        description: T(
            'Tune the tilted central vertical axis, perspective depth, and orbital ring opening.',
            'Règle l’inclinaison de l’axe vertical central, la perspective 3D et l’ouverture des anneaux.'
        ),
    });
    page.add(groupOrbit);

    // --- 4. Live Real-Time Sliders ---
    const groupSliders = new Adw.PreferencesGroup({
        title: T('Live Tuning', 'Réglages temps réel'),
    });
    page.add(groupSliders);

    const sliderTimers = new Map();

    function addSliderRow(title, min, max, step, mark, fmt, onCommit, targetGroup = groupSliders, throttleMs = 33) {
        const row = new Adw.ActionRow({title});
        const valLbl = new Gtk.Label({
            css_classes: ['lavis-slider-val'],
            xalign: 1.0,
            valign: Gtk.Align.CENTER,
        });
        const scale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            hexpand: false,
            width_request: 220,
            valign: Gtk.Align.CENTER,
            draw_value: false,
            adjustment: new Gtk.Adjustment({lower: min, upper: max, step_increment: step, page_increment: step * 2}),
        });
        scale.add_mark(mark, Gtk.PositionType.BOTTOM, null);

        let timerId = 0;
        let pendingVal = mark;
        scale.connect('value-changed', () => {
            const v = scale.get_value();
            valLbl.label = fmt(v);
            if (syncing)
                return;
            pendingVal = v;
            if (timerId)
                return;
            timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, throttleMs, () => {
                sliderTimers.delete(timerId);
                timerId = 0;
                onCommit(pendingVal);
                return GLib.SOURCE_REMOVE;
            });
            sliderTimers.set(timerId, () => {
                timerId = 0;
                onCommit(pendingVal);
            });
        });
        row.add_suffix(scale);
        row.add_suffix(valLbl);
        targetGroup.add(row);
        return {
            setValue: v => {
                scale.set_value(v);
                valLbl.label = fmt(v);
            },
        };
    }

    let settingsChangedId = 0;
    win.connect('close-request', () => {
        for (const [id, flushFn] of sliderTimers) {
            GLib.source_remove(id);
            flushFn();
        }
        sliderTimers.clear();
        if (settingsChangedId) {
            settings.disconnect(settingsChangedId);
            settingsChangedId = 0;
        }
        return false;
    });

    const orbitTiltCtrl = addSliderRow(
        T('3D axis tilt', 'Inclinaison 3D'), 0.0, 62.0, 1.0, 26.0,
        v => `${Math.round(v)}°`,
        v => {
            const q = Math.round(v);
            if (Math.abs(q - settings.get_double('orbit-tilt')) >= 0.5)
                settings.set_double('orbit-tilt', q);
        },
        groupOrbit
    );
    const orbitRollCtrl = addSliderRow(
        T('Axis roll', 'Biais de l’axe'), -30.0, 30.0, 1.0, -10.0,
        v => `${Math.round(v)}°`,
        v => {
            const q = Math.round(v);
            if (Math.abs(q - settings.get_double('orbit-roll')) >= 0.5)
                settings.set_double('orbit-roll', q);
        },
        groupOrbit
    );
    const orbitDepthCtrl = addSliderRow(
        T('3D depth', 'Relief 3D'), 0.2, 1.6, 0.05, 1.15,
        v => (Math.round(v * 20) / 20).toFixed(2),
        v => {
            const q = Math.round(v * 20) / 20;
            if (Math.abs(q - settings.get_double('orbit-depth')) >= 0.01)
                settings.set_double('orbit-depth', q);
        },
        groupOrbit
    );
    const orbitSpreadCtrl = addSliderRow(
        T('Orbit spread', 'Ouverture orbitale'), 0.6, 1.6, 0.05, 1.05,
        v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
        v => {
            const q = Math.round(v * 20) / 20;
            if (Math.abs(q - settings.get_double('orbit-spread')) >= 0.01)
                settings.set_double('orbit-spread', q);
        },
        groupOrbit
    );

    const speedCtrl = addSliderRow(
        T('Animation speed', 'Vitesse'), 0.2, 3.5, 0.1, 1.2,
        v => `${(Math.round(v * 10) / 10).toFixed(1)}×`,
        v => {
            const q = Math.round(v * 10) / 10;
            if (Math.abs(q - settings.get_double('speed')) >= 0.01)
                settings.set_double('speed', q);
        }
    );
    const zoomCtrl = addSliderRow(
        T('Wash zoom', 'Zoom'), 0.6, 1.8, 0.05, 1.0,
        v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
        v => {
            const q = Math.round(v * 20) / 20;
            if (Math.abs(q - settings.get_double('zoom')) >= 0.005)
                settings.set_double('zoom', q);
        }
    );
    const airCtrl = addSliderRow(
        T('Paper airiness', 'Aération'), 0.0, 1.0, 0.05, 0.5,
        v => `${Math.round(v * 100)} %`,
        v => {
            const q = Math.round(v * 100) / 100;
            if (Math.abs(q - settings.get_double('airiness')) >= 0.005)
                settings.set_double('airiness', q);
        }
    );
    const grainCtrl = addSliderRow(
        T('Paper grain', 'Grain du papier'), 0.0, 1.0, 0.05, 0.15,
        v => `${Math.round(v * 100)} %`,
        v => {
            const q = Math.round(v * 100) / 100;
            if (Math.abs(q - settings.get_double('grain')) >= 0.005)
                settings.set_double('grain', q);
        }
    );
    const scaleCtrl = addSliderRow(
        T('GPU quality', 'Qualité GPU'), 0.5, 1.0, 0.05, 0.75,
        v => `${Math.round(v * 20) * 5} %`,
        v => {
            const q = Math.round(v * 20) / 20;
            if (Math.abs(q - settings.get_double('render-scale')) >= 0.01)
                settings.set_double('render-scale', q);
        },
        groupSliders,
        120
    );
    const fpsCtrl = addSliderRow(
        T('Frame rate', 'Fluidité'), 0, FPS_STOPS.length - 1, 1, fpsToIndex(30),
        v => formatFps(FPS_STOPS[Math.max(0, Math.min(FPS_STOPS.length - 1, Math.round(v)))]),
        v => {
            const q = FPS_STOPS[Math.max(0, Math.min(FPS_STOPS.length - 1, Math.round(v)))];
            if (q !== settings.get_int('fps'))
                settings.set_int('fps', q);
        }
    );

    // --- 4. Desktop & Battery ---
    const groupDesktop = new Adw.PreferencesGroup({
        title: T('Desktop &amp; Battery', 'Bureau &amp; Batterie'),
    });
    page.add(groupDesktop);

    const autoPauseRow = new Adw.SwitchRow({
        title: T('Auto-pause when desktop is covered', 'Pause auto si une fenêtre couvre le bureau'),
        subtitle: T('Drops GPU usage to 0% behind maximized or fullscreen windows', '0 % GPU derrière les fenêtres maximisées ou plein écran'),
    });
    settings.bind('pause-on-maximized', autoPauseRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    groupDesktop.add(autoPauseRow);

    const indicatorRow = new Adw.SwitchRow({
        title: T('Top-bar quick menu', 'Menu rapide dans la barre supérieure'),
        subtitle: T('Show the watercolor-drop indicator next to system icons', 'Affiche l’icône goutte d’aquarelle dans la barre supérieure'),
    });
    settings.bind('show-indicator', indicatorRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    groupDesktop.add(indicatorRow);

    const syncStaticRow = new Adw.SwitchRow({
        title: T('Sync static wallpaper', 'Synchroniser le fond statique'),
        subtitle: T('Keep GNOME static backgrounds aligned with the active palette', 'Aligne automatiquement le fond statique GNOME sur la palette active'),
    });
    settings.bind('sync-static', syncStaticRow, 'active', Gio.SettingsBindFlags.DEFAULT);
    groupDesktop.add(syncStaticRow);

    let lastPillState = '';
    let lastPalIdx = -1;

    function refreshUi(key = null) {
        syncing = true;
        try {
            if (!key || key === 'speed')
                speedCtrl.setValue(settings.get_double('speed'));
            if (!key || key === 'zoom')
                zoomCtrl.setValue(settings.get_double('zoom'));
            if (!key || key === 'airiness')
                airCtrl.setValue(settings.get_double('airiness'));
            if (!key || key === 'grain')
                grainCtrl.setValue(settings.get_double('grain'));
            if (!key || key === 'render-scale')
                scaleCtrl.setValue(settings.get_double('render-scale'));
            if (!key || key === 'fps')
                fpsCtrl.setValue(fpsToIndex(settings.get_int('fps')));
            if (!key || key === 'orbit-tilt')
                orbitTiltCtrl.setValue(settings.get_double('orbit-tilt'));
            if (!key || key === 'orbit-roll')
                orbitRollCtrl.setValue(settings.get_double('orbit-roll'));
            if (!key || key === 'orbit-depth')
                orbitDepthCtrl.setValue(settings.get_double('orbit-depth'));
            if (!key || key === 'orbit-spread')
                orbitSpreadCtrl.setValue(settings.get_double('orbit-spread'));

            if (!key || key === 'mode') {
                const modeId = settings.get_string('mode');
                const mIdx = Math.max(0, MODES.findIndex(m => m.id === modeId));
                if (modeRow.selected !== mIdx)
                    modeRow.selected = mIdx;
            }

            if (!key || key === 'motion') {
                const motionId = settings.get_string('motion');
                const moIdx = Math.max(0, MOTIONS.findIndex(m => m.id === motionId));
                if (motionRow.selected !== moIdx)
                    motionRow.selected = moIdx;
                groupOrbit.visible = (motionId === 'orbit');
            }

            if (!key || key === 'palette') {
                const palIdx = Math.max(0, Math.min(PALETTES.length - 1, settings.get_int('palette')));
                if (palIdx !== lastPalIdx) {
                    if (lastPalIdx >= 0 && palButtons[lastPalIdx])
                        palButtons[lastPalIdx].remove_css_class('selected');
                    palButtons[palIdx].add_css_class('selected');
                    lastPalIdx = palIdx;
                }
            }

            if (!key || key === 'active' || key === 'paused') {
                const active = settings.get_boolean('active');
                const paused = settings.get_boolean('paused');
                activeRow.active = active;
                playRow.active = !paused;
                playRow.sensitive = active;
                reloginBanner.revealed = !extInfo.discovered;

                const nextState = !extInfo.discovered ? 'relogin' : (!active ? 'off' : (paused ? 'paused' : 'live'));
                if (nextState !== lastPillState) {
                    lastPillState = nextState;
                    statusPill.remove_css_class('lavis-status-live');
                    statusPill.remove_css_class('lavis-status-paused');
                    statusPill.remove_css_class('lavis-status-off');
                    statusPill.add_css_class('lavis-status-pill');

                    if (nextState === 'relogin') {
                        statusPill.label = T('Relogin required', 'Reconnexion requise');
                        statusPill.add_css_class('lavis-status-paused');
                    } else if (nextState === 'off') {
                        statusPill.label = T('Static · 0% GPU', 'Statique · 0 % GPU');
                        statusPill.add_css_class('lavis-status-off');
                    } else if (nextState === 'paused') {
                        statusPill.label = T('Paused · 0% GPU', 'En pause · 0 % GPU');
                        statusPill.add_css_class('lavis-status-paused');
                    } else {
                        statusPill.label = T('Active · GPU GLSL', 'Actif · GPU GLSL');
                        statusPill.add_css_class('lavis-status-live');
                    }
                }
            }
        } finally {
            syncing = false;
        }
    }

    resetBtn.connect('clicked', () => {
        settings.set_boolean('active', true);
        settings.set_boolean('paused', false);
        settings.set_double('speed', 1.2);
        settings.set_double('zoom', 1.0);
        settings.set_double('airiness', 0.5);
        settings.set_double('grain', 0.15);
        settings.set_double('render-scale', 0.75);
        settings.set_int('fps', 30);
        settings.set_double('orbit-tilt', 26.0);
        settings.set_double('orbit-roll', -10.0);
        settings.set_double('orbit-depth', 1.15);
        settings.set_double('orbit-spread', 1.05);
    });

    settingsChangedId = settings.connect('changed', (_s, key) => refreshUi(key));
    refreshUi(null);

    toolbarView.set_content(outerBox);
    win.set_content(toolbarView);
    win.present();
});

app.run([]);
