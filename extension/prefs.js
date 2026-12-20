import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const IS_FR = GLib.get_language_names().some(l => l.toLowerCase().startsWith('fr'));
const T = (en, fr) => (IS_FR ? fr : en);

const PALETTES = [
    T('Lavis Aquarelle (Bluish Night / Warm Day)', 'Lavis Aquarelle (Nuit bleutée / Jour chaleureux)'),
    T('Lavis Sumi-e (Ink & Kintsugi Gold)', 'Lavis Sumi-e (Encre & Or Kintsugi)'),
    T('Lavis Botanique (Forest & Sage)', 'Lavis Botanique (Forêt & Sauge)'),
    T('Lavis Cyanotype (Abyss & Prussian Blue)', 'Lavis Cyanotype (Abysses & Cyanotype)'),
    T('Lavis Crépuscule (Plum, Lavender & Honey)', 'Lavis Crépuscule (Prune, Lavande & Miel)'),
    T('Lavis Sakura (Cherry Blossom & Matcha)', 'Lavis Sakura (Cerisier & Matcha)'),
    T('Lavis Boréal (Aurora & Glacier)', 'Lavis Boréal (Aurore & Glacier)'),
    T('Lavis Carnet (Sepia & Espresso — zero blue light)', 'Lavis Carnet (Sépia & Café — zéro lumière bleue)'),
    T('Lavis Alphabet (Cobalt, Vermilion, Ochre & Viridian)', 'Lavis Alphabet (Cobalt, Vermillon, Ocre & Viridien)'),
];

const MODES = [
    {id: 'auto',  label: T('Automatic (follow GNOME theme)', 'Automatique (suit le thème GNOME)')},
    {id: 'solar', label: T('24h Solar Cycle (continuous transition)', 'Cycle Solaire 24h (transition continue)')},
    {id: 'dark',  label: T('Night', 'Nuit')},
    {id: 'light', label: T('Day', 'Jour')},
];

const MOTIONS = [
    {id: 'parallax', label: T('4D Parallax (drifting watercolor planes)', 'Parallaxe 4D (plans aquarelle dérivants)')},
    {id: 'orbit',    label: T('3D Orbit (tilted central vertical axis)', 'Orbite 3D (axe central vertical incliné)')},
];

export default class LavisAquarellePrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage({
            title: 'Lavis Aquarelle',
            icon_name: 'preferences-desktop-wallpaper-symbolic',
        });
        window.add(page);

        // --- Appearance & Palette ---
        const groupAppearance = new Adw.PreferencesGroup({
            title: T('Appearance &amp; Palette', 'Ambiance &amp; Palette'),
            description: T(
                'Real-time GPU GLSL watercolor shader in 4-direction parallax or tilted 3D orbit over stationary cotton paper.',
                'Shader GLSL temps réel en parallaxe 4 directions ou orbite 3D inclinée sur papier coton fixe.'
            ),
        });
        page.add(groupAppearance);

        const activeRow = new Adw.SwitchRow({
            title: T('Live wallpaper enabled (GLSL)', 'Fond animé actif (GLSL)'),
            subtitle: T(
                'Turn off to display the airy native-resolution static wallpaper underneath (0% GPU)',
                'Désactiver pour afficher le fond statique haute définition dessous (0 % GPU)'
            ),
        });
        settings.bind('active', activeRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        groupAppearance.add(activeRow);

        const paletteRow = new Adw.ComboRow({
            title: T('Palette', 'Palette'),
            model: Gtk.StringList.new(PALETTES),
            selected: settings.get_int('palette'),
        });
        const settingsIds = [];
        const connectSetting = (sig, cb) => settingsIds.push(settings.connect(sig, cb));

        paletteRow.connect('notify::selected', () => {
            if (settings.get_int('palette') !== paletteRow.selected)
                settings.set_int('palette', paletteRow.selected);
        });
        connectSetting('changed::palette', () => {
            paletteRow.selected = settings.get_int('palette');
        });
        groupAppearance.add(paletteRow);

        const currentMode = settings.get_string('mode');
        const modeIdx = Math.max(0, MODES.findIndex(m => m.id === currentMode));
        const modeRow = new Adw.ComboRow({
            title: T('Day / Night mode', 'Mode Jour / Nuit'),
            model: Gtk.StringList.new(MODES.map(m => m.label)),
            selected: modeIdx,
        });
        modeRow.connect('notify::selected', () => {
            const chosen = MODES[modeRow.selected];
            if (chosen && settings.get_string('mode') !== chosen.id)
                settings.set_string('mode', chosen.id);
        });
        connectSetting('changed::mode', () => {
            const idx = Math.max(0, MODES.findIndex(m => m.id === settings.get_string('mode')));
            modeRow.selected = idx;
        });
        groupAppearance.add(modeRow);

        const currentMotion = settings.get_string('motion');
        const motionIdx = Math.max(0, MOTIONS.findIndex(m => m.id === currentMotion));
        const motionRow = new Adw.ComboRow({
            title: T('Motion style', 'Style de mouvement'),
            model: Gtk.StringList.new(MOTIONS.map(m => m.label)),
            selected: motionIdx,
        });
        motionRow.connect('notify::selected', () => {
            const chosen = MOTIONS[motionRow.selected];
            if (chosen && settings.get_string('motion') !== chosen.id)
                settings.set_string('motion', chosen.id);
        });
        groupAppearance.add(motionRow);

        // --- 3D Orbit Sliders (contextual when Motion == 3D Orbit) ---
        const groupOrbit = new Adw.PreferencesGroup({
            title: T('3D Orbit Geometry', 'Géométrie Orbite 3D'),
            description: T(
                'Control the tilted central axis, perspective depth, and orbital ring opening in real time.',
                'Règle en direct l’inclinaison de l’axe central, la perspective 3D et l’ouverture des anneaux.'
            ),
            visible: currentMotion === 'orbit',
        });
        page.add(groupOrbit);

        const sliderTimers = new Map();
        window.connect('close-request', () => {
            for (const [id, flushFn] of sliderTimers) {
                GLib.source_remove(id);
                flushFn();
            }
            sliderTimers.clear();
            for (const sid of settingsIds)
                settings.disconnect(sid);
            settingsIds.length = 0;
            return false;
        });

        function addOrbitSlider(title, subtitle, key, min, max, step, mark, fmt, quantize) {
            const row = new Adw.ActionRow({title, subtitle});
            const valLbl = new Gtk.Label({
                xalign: 1.0,
                valign: Gtk.Align.CENTER,
                width_chars: 6,
            });
            const scale = new Gtk.Scale({
                orientation: Gtk.Orientation.HORIZONTAL,
                width_request: 200,
                valign: Gtk.Align.CENTER,
                draw_value: false,
                adjustment: new Gtk.Adjustment({
                    lower: min, upper: max, step_increment: step, page_increment: step * 2,
                    value: settings.get_double(key),
                }),
            });
            scale.add_mark(mark, Gtk.PositionType.BOTTOM, null);
            let syncing = false;
            let timerId = 0;
            let pendingVal = mark;
            const commitNow = () => {
                const q = quantize(pendingVal);
                if (Math.abs(q - settings.get_double(key)) >= step * 0.25)
                    settings.set_double(key, q);
            };
            const syncVal = () => {
                syncing = true;
                const v = settings.get_double(key);
                scale.set_value(v);
                valLbl.label = fmt(v);
                syncing = false;
            };
            syncVal();
            scale.connect('value-changed', () => {
                const v = scale.get_value();
                valLbl.label = fmt(v);
                if (syncing)
                    return;
                pendingVal = v;
                if (timerId)
                    return;
                timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                    sliderTimers.delete(timerId);
                    timerId = 0;
                    commitNow();
                    return GLib.SOURCE_REMOVE;
                });
                sliderTimers.set(timerId, () => {
                    timerId = 0;
                    commitNow();
                });
            });
            connectSetting(`changed::${key}`, syncVal);
            row.add_suffix(scale);
            row.add_suffix(valLbl);
            groupOrbit.add(row);
        }

        addOrbitSlider(
            T('3D axis tilt', 'Inclinaison 3D'),
            T('Tilt the central vertical axis toward you (0°–62°)', 'Incline l’axe vertical central vers l’utilisateur (0°–62°)'),
            'orbit-tilt', 0.0, 62.0, 1.0, 26.0,
            v => `${Math.round(v)}°`,
            v => Math.round(v)
        );
        addOrbitSlider(
            T('Axis roll', 'Biais de l’axe'),
            T('Diagonal artistic angle of the orbital plane (-30° to +30°)', 'Angle diagonal du plan orbital (-30° à +30°)'),
            'orbit-roll', -30.0, 30.0, 1.0, -10.0,
            v => `${Math.round(v)}°`,
            v => Math.round(v)
        );
        addOrbitSlider(
            T('3D perspective depth', 'Relief 3D'),
            T('Perspective proximity and near/far parallax contrast', 'Force de la perspective et du parallaxe proche/lointain'),
            'orbit-depth', 0.2, 1.6, 0.05, 1.15,
            v => (Math.round(v * 20) / 20).toFixed(2),
            v => Math.round(v * 20) / 20
        );
        addOrbitSlider(
            T('Orbit spread', 'Ouverture orbitale'),
            T('Radius of the 3 concentric rings around the center', 'Rayon des 3 anneaux concentriques autour du centre'),
            'orbit-spread', 0.6, 1.6, 0.05, 1.05,
            v => `${(Math.round(v * 20) / 20).toFixed(2)}×`,
            v => Math.round(v * 20) / 20
        );

        connectSetting('changed::motion', () => {
            const m = settings.get_string('motion');
            const idx = Math.max(0, MOTIONS.findIndex(item => item.id === m));
            motionRow.selected = idx;
            groupOrbit.visible = (m === 'orbit');
        });

        // --- Composition & Motion ---
        const groupMotion = new Adw.PreferencesGroup({
            title: T('Composition &amp; Animation', 'Composition &amp; Animation'),
        });
        page.add(groupMotion);

        const speedRow = new Adw.SpinRow({
            title: T('Animation speed', 'Vitesse de l’animation'),
            subtitle: T('1.2 = calm desktop drift, 2.0 = lively', '1.2 = calme bureau, 2.0 = dynamique'),
            digits: 1,
            adjustment: new Gtk.Adjustment({
                lower: 0.2, upper: 4.0, step_increment: 0.1, page_increment: 0.5,
                value: settings.get_double('speed'),
            }),
        });
        settings.bind('speed', speedRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(speedRow);

        const zoomRow = new Adw.SpinRow({
            title: T('Wash zoom', 'Zoom des lavis'),
            subtitle: T(
                '0.6 = zoomed out, 1.0 = balanced, 1.8 = closer',
                '0.6 = très dézoomé, 1.0 = équilibré, 1.8 = rapproché'
            ),
            digits: 2,
            adjustment: new Gtk.Adjustment({
                lower: 0.6, upper: 1.8, step_increment: 0.05, page_increment: 0.15,
                value: settings.get_double('zoom'),
            }),
        });
        settings.bind('zoom', zoomRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(zoomRow);

        const airRow = new Adw.SpinRow({
            title: T('Paper airiness', 'Aération du papier'),
            subtitle: T(
                '0.0 = dense washes, 0.5 = balanced (~50% bare paper), 1.0 = ultra-airy',
                '0.0 = dense, 0.5 = équilibré (~50 % papier nu), 1.0 = très aéré'
            ),
            digits: 2,
            adjustment: new Gtk.Adjustment({
                lower: 0.0, upper: 1.0, step_increment: 0.05, page_increment: 0.15,
                value: settings.get_double('airiness'),
            }),
        });
        settings.bind('airiness', airRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(airRow);

        const grainRow = new Adw.SpinRow({
            title: T('Paper grain', 'Grain du papier'),
            subtitle: T(
                '0.0 = silky smooth (zero grain), 0.15 = delicate paper, 1.0 = rough cold-press',
                '0.0 = lisse soyeux (zéro grain), 0.15 = papier fin, 1.0 = grain marqué'
            ),
            digits: 2,
            adjustment: new Gtk.Adjustment({
                lower: 0.0, upper: 1.0, step_increment: 0.05, page_increment: 0.15,
                value: settings.get_double('grain'),
            }),
        });
        settings.bind('grain', grainRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(grainRow);

        const fpsRow = new Adw.SpinRow({
            title: T('Frame rate (FPS)', 'Images par seconde (FPS)'),
            subtitle: T('0 = Auto VSync (match monitor Hz), or 15–240 fps (30 fps low battery)', '0 = Auto VSync (fréquence de l’écran), ou 15–240 ips (30 ips économe)'),
            adjustment: new Gtk.Adjustment({
                lower: 0, upper: 240, step_increment: 5, page_increment: 15,
                value: settings.get_int('fps'),
            }),
        });
        settings.bind('fps', fpsRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(fpsRow);

        const scaleRow = new Adw.SpinRow({
            title: T('GPU render scale', 'Qualité / résolution GPU'),
            subtitle: T(
                '0.50 = ultra-low battery, 0.75 = crisp &amp; fast (recommended), 1.00 = full native pixels',
                '0.50 = batterie max, 0.75 = net &amp; rapide (recommandé), 1.00 = résolution native'
            ),
            digits: 2,
            adjustment: new Gtk.Adjustment({
                lower: 0.50, upper: 1.00, step_increment: 0.05, page_increment: 0.10,
                value: settings.get_double('render-scale'),
            }),
        });
        settings.bind('render-scale', scaleRow, 'value', Gio.SettingsBindFlags.DEFAULT);
        groupMotion.add(scaleRow);

        // --- Desktop & Power ---
        const groupDesktop = new Adw.PreferencesGroup({
            title: T('Desktop &amp; Battery', 'Bureau &amp; Batterie'),
        });
        page.add(groupDesktop);

        const autoPauseRow = new Adw.SwitchRow({
            title: T('Auto-pause when desktop is covered', 'Pause auto si une fenêtre couvre le bureau'),
            subtitle: T(
                'Drops GPU usage to 0% whenever maximized or fullscreen windows cover all monitors',
                'Coupe le rendu GPU (0 %) dès qu’une fenêtre maximisée ou plein écran masque le bureau'
            ),
        });
        settings.bind('pause-on-maximized', autoPauseRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        groupDesktop.add(autoPauseRow);

        const indicatorRow = new Adw.SwitchRow({
            title: T('Top-bar quick menu', 'Menu rapide dans la barre supérieure'),
            subtitle: T(
                'Show the Lavis Aquarelle indicator icon next to system controls',
                'Affiche l’icône Lavis Aquarelle près de la zone système'
            ),
        });
        settings.bind('show-indicator', indicatorRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        groupDesktop.add(indicatorRow);

        const syncStaticRow = new Adw.SwitchRow({
            title: T('Sync static GNOME wallpaper', 'Synchroniser le fond d’écran statique'),
            subtitle: T(
                'Keep GNOME static Light/Dark wallpapers matched to the active palette',
                'Met aussi à jour le PNG statique GNOME lors d’un changement de palette'
            ),
        });
        settings.bind('sync-static', syncStaticRow, 'active', Gio.SettingsBindFlags.DEFAULT);
        groupDesktop.add(syncStaticRow);
    }
}
