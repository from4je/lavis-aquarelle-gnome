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
                'Real-time GPU GLSL watercolor shader with 4-direction parallax over stationary cotton paper.',
                'Shader GLSL temps réel en parallaxe 4 directions sur papier coton fixe.'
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
        paletteRow.connect('notify::selected', () => {
            if (settings.get_int('palette') !== paletteRow.selected)
                settings.set_int('palette', paletteRow.selected);
        });
        settings.connect('changed::palette', () => {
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
        settings.connect('changed::mode', () => {
            const idx = Math.max(0, MODES.findIndex(m => m.id === settings.get_string('mode')));
            modeRow.selected = idx;
        });
        groupAppearance.add(modeRow);

        // --- Composition & Motion ---
        const groupMotion = new Adw.PreferencesGroup({
            title: T('Composition &amp; Animation', 'Composition &amp; Animation'),
        });
        page.add(groupMotion);

        const speedRow = new Adw.SpinRow({
            title: T('Parallax speed', 'Vitesse du parallaxe'),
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
