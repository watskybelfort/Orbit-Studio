/**
 * Ajustes → Apariencia: tema (oscuro/claro/acrílico), las tres perillas
 * (acento, transparencia, tinte), semáforo Mac, los ajustes de "a mi manera"
 * (escala de la interfaz, tipografía y radio de esquinas) y temas custom con
 * nombre, que además se pueden sacar y meter como archivo.
 * Todo se aplica EN VIVO y se persiste en settings.json.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatPercent, tr, formatUnit } from '@orbit/core';
import { ScaleSlider } from './ScaleSlider';
import { PopupButton, Slider, Tile } from '../kit';
import { titleOf } from '../kit/tip-host';
import { useUiStyle } from '../kit/use-ui-style';
import { AiSection } from './AiSection';
import { GallerySection } from './GallerySection';
import { InputSection } from './InputSection';
import { MidiSection } from './MidiSection';
import { RecordingSection } from './RecordingSection';
import { UpdateSection } from './UpdateSection';
import { LanguageRow } from './LanguageRow';
import { findSettingsSections, type SettingsSectionId } from './settings-catalog';
import { filterSettingsSections, type SettingsFilterItem } from './settings-filter';
import { consumeSettingsRequest, useSettingsNav } from './settings-nav';

import {
  commitAppearance,
  LOOK_VERSION,
  UI_FONTS,
  UI_RADIUS_MAX,
  UI_RADIUS_MIN,
  appearanceFromTheme,
  choiceFromSettings,
  chosen,
  isUiFontId,
  resolveAppearance,
  type Appearance,
  type AppearanceChoice,
} from '../theme/appearance';
import {
  applyTheme,
  isThemeId,
  saveThemeToSettings,
  type ThemeId,
  type ThemeOverrides,
} from '../theme/theme';
import {
  buildThemeFile,
  downloadThemeFile,
  parseThemeFile,
  pickThemeFile,
} from '../theme/theme-file';
import { ACCENT_DEFAULT, ACCENT_PRESETS, GLASS_TINT_DEFAULT } from '../theme/palette';
import { UI_SCALE_DEFAULT, UI_SCALE_MAX, UI_SCALE_MIN, currentUiScale } from '../theme/ui-scale';
import { useMedia } from '../theme/use-media';
import { useUiStore } from '../state/ui';
import { forgetWorkspace, setWorkspaceMemory, workspaceMemoryOn } from '../state/workspace-memory';
import {
  STARTUP_PROJECT_KEY,
  STARTUP_PROJECT_OPTIONS,
  WINDOW_BUTTONS_KEY,
  parseStartupSetting,
  type StartupProjectSetting,
} from '../state/startup-project';
import { IconClose, IconInfo, IconMic, IconMidi, IconPlug, IconSearch, IconSpark, IconSun, IconWindow } from '../icons';
import { START_SCREEN_KEY, openStartScreen, parseStartScreenSetting } from '../shell/start-flow';
import './settings.css';

/** Las ocho propuestas viven en theme/palette.ts (regla 4 de CLAUDE.md). */
const ACCENT_PALETTE = ACCENT_PRESETS;

const THEME_LABEL: Record<ThemeId, string> = {
  dark: tr('Oscuro', 'Dark'),
  light: tr('Claro', 'Light'),
  acrylic: tr('Acrílico', 'Acrylic'),
  auto: /^mac/i.test(globalThis.navigator?.platform ?? '') ? tr('Según macOS', 'Match macOS') : tr('Según Windows', 'Match Windows'),
};

/** La ficha de cada sección en la barra de la izquierda. */
const SECTION_TILE: Record<SettingsSectionId, [color: 1 | 2 | 3 | 4 | 5 | 6, icon: ReactNode]> = {
  appearance: [1, <IconSun key="i" size={14} />],
  workspace: [4, <IconWindow key="i" size={14} />],
  devices: [5, <IconMidi key="i" size={14} />],
  recording: [3, <IconMic key="i" size={14} />],
  plugins: [2, <IconPlug key="i" size={14} />],
  ai: [4, <IconSpark key="i" size={14} />],
  updates: [6, <IconInfo key="i" size={14} />],
};

interface CustomTheme {
  theme: ThemeId;
  overrides: ThemeOverrides;
  /** Escala/tipografía/radio; falta en los temas guardados antes de existir. */
  appearance?: Appearance;
  look: typeof LOOK_VERSION;
}

type CustomThemes = Record<string, CustomTheme>;

function parseCustomThemes(raw: unknown): CustomThemes {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: CustomThemes = {};
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = v as Partial<Omit<CustomTheme, 'look'>> & { look?: unknown };
    if (t && isThemeId(t.theme)) {
      out[name] = {
        theme: t.theme,
        overrides: t.overrides ?? {},
        // Los de la v3 se pasan a la v4 al leerlos, y los que no traían algún
        // campo quedan completos.
        ...(t.appearance ? { appearance: appearanceFromTheme(t.appearance, t.look) } : null),
        look: LOOK_VERSION,
      };
    }
  }
  return out;
}

/** Aviso del exportar/importar de temas (verde = bien, rojo = archivo malo). */
type FileNotice = { kind: 'ok' | 'error'; text: string } | null;

/** Clase que esconde una fila que no casa con la búsqueda (ver `settings.css`). */
const SEARCH_MISS = 'set-search-miss';

/** Lo que cuenta como una fila al buscar. */
const ROWS =
  '.set-row, .midi-devices, .midi-maps, .input-routes, .custom-themes, .settings-size-presets, .ai-model, .gal-source';

/**
 * Aplica `filterSettingsSections` a las filas y títulos de las secciones visibles.
 * Solo las de primer nivel: una fila anidada en otra (las rutas de entrada)
 * va con su madre, y una nota, con la fila o el título de encima.
 */
function applyRowFilter(body: HTMLElement, query: string): void {
  const sections = Array.from(body.querySelectorAll<HTMLElement>('.settings-section')).filter((section) => !section.hidden);
  const nodesOf = sections.map((section) =>
    Array.from(section.querySelectorAll<HTMLElement>(`.set-heading, ${ROWS}`)).filter(
      (node) => !node.parentElement?.closest(ROWS),
    ),
  );
  const items: SettingsFilterItem[][] = nodesOf.map((nodes) =>
    nodes.map((node) => ({
      kind: node.classList.contains('set-heading') ? 'heading' : 'row',
      text: `${node.textContent ?? ''} ${node.dataset['keywords'] ?? ''} ${titleOf(node) ?? ''}`,
    })),
  );
  // La categoría entera a la vez: una sección sin nada que case se esconde
  // (antes salía completa, y «idioma» enseñaba Color, Estilo y Lectura).
  const result = filterSettingsSections(items, query);
  sections.forEach((section, s) => {
    section.classList.toggle(SEARCH_MISS, !result[s]!.section);
    nodesOf[s]!.forEach((node, i) => node.classList.toggle(SEARCH_MISS, !result[s]!.items[i]));
    section.querySelectorAll<HTMLElement>(':scope > :is(.set-note, .set-error)').forEach((note) => {
      note.classList.toggle(SEARCH_MISS, note.previousElementSibling?.classList.contains(SEARCH_MISS) === true);
    });
  });
}

/** Cuánto tapa el acrílico; se enseña al revés, como transparencia. */
const GLASS_ALPHA = { min: 0.2, max: 0.92, factory: 0.55 };

export function SettingsPanel() {
  const soft = useUiStyle() === 'soft';
  const [section, setSection] = useState<SettingsSectionId>('appearance');
  const [query, setQuery] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<ThemeId>('dark');
  const [overrides, setOverrides] = useState<ThemeOverrides>({});
  const [choice, setChoice] = useState<AppearanceChoice>({});
  const appearance = resolveAppearance(choice, currentUiScale());
  const windowsMotionOff = useMedia('(prefers-reduced-motion: reduce)');
  const windowsGlassOff = useMedia('(prefers-reduced-transparency: reduce)');
  const [customThemes, setCustomThemes] = useState<CustomThemes>({});
  const [savingName, setSavingName] = useState<string | null>(null);
  const [acrylicOk, setAcrylicOk] = useState(true);
  const [settingsReady, setSettingsReady] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [fileNotice, setFileNotice] = useState<FileNotice>(null);
  const trafficLights = useUiStore((s) => s.trafficLights);
  const compact = useUiStore((s) => s.compact);
  const [rememberLayout, setRememberLayout] = useState(workspaceMemoryOn());
  const [startupProject, setStartupProject] = useState<StartupProjectSetting>('last');
  const [windowReset, setWindowReset] = useState(false);
  const [startScreen, setStartScreen] = useState(true);
  const sections = findSettingsSections(query);
  const currentSection = sections.find((s) => s.id === section) ?? sections[0];
  const visibleSection = currentSection?.id;
  const requestedSection = useSettingsNav((s) => s.requested);

  // Otra ventana pidió abrir Ajustes en una sección (p. ej. stems → IA local):
  // se va ahí, se limpia la búsqueda para que no la esconda y se consume el
  // pedido para que el próximo «Ajustes» desde el menú abra lo de siempre.
  useEffect(() => {
    if (!requestedSection) return;
    setSection(requestedSection);
    setQuery('');
    consumeSettingsRequest();
  }, [requestedSection]);

  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [visibleSection]);

  // La búsqueda filtra también las FILAS de la categoría visible (crítico
  // C-27). Las secciones de Audio/MIDI, IA… montan filas a su ritmo (listas
  // de dispositivos, modelos): un observador vuelve a aplicar el filtro cuando
  // entran filas nuevas mientras haya algo escrito.
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const apply = () => applyRowFilter(body, query);
    apply();
    if (query.trim() === '') return;
    const observer = new MutationObserver(apply);
    observer.observe(body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [query, visibleSection]);

  useEffect(() => {
    void (async () => {
      try {
        const settings = (await window.orbit?.settings.get()) ?? {};
        const saved = settings['theme'];
        if (isThemeId(saved)) setTheme(saved);
        setOverrides({
          accent: typeof settings['accent'] === 'string' ? settings['accent'] : undefined,
          glassAlpha: typeof settings['glassAlpha'] === 'number' ? settings['glassAlpha'] : undefined,
          glassTint: typeof settings['glassTint'] === 'string' ? settings['glassTint'] : undefined,
        });
        setChoice(choiceFromSettings(settings));
        setCustomThemes(parseCustomThemes(settings['customThemes']));
        setStartupProject(parseStartupSetting(settings[STARTUP_PROJECT_KEY]));
        setStartScreen(parseStartScreenSetting(settings[START_SCREEN_KEY]));
        setSettingsReady(true);
        setSettingsError(null);
      } catch {
        // Sin settings no se puede distinguir "tema por defecto" de "tema del
        // usuario": tocar un swatch escribiría oscuro sobre una configuración
        // que nunca llegó a leerse. Se avisa y se bloquea la escritura.
        setSettingsReady(false);
        setSettingsError(
          tr(
            'No se pudieron leer los ajustes guardados. Reabre Ajustes o reinicia la app.',
            'Could not read the saved settings. Reopen Settings or restart the app.',
          ),
        );
      }
    })();
  }, []);

  const commit = (nextTheme: ThemeId, nextOverrides: ThemeOverrides) => {
    if (!settingsReady) return;
    setTheme(nextTheme);
    setOverrides(nextOverrides);
    void applyTheme(nextTheme, nextOverrides)
      .then((ok) => {
        if (nextTheme === 'acrylic') setAcrylicOk(ok);
      })
      .catch(() => {
        setSettingsError(tr('No se pudo aplicar el tema en este equipo.', 'Could not apply the theme on this computer.'));
      });
    void saveThemeToSettings(nextTheme, { ...nextOverrides, trafficLights });
  };

  /** Escala/fuente/radio: se aplican al instante y se guardan al parar. */
  const commitLook = (look: AppearanceChoice) => {
    if (!settingsReady) return;
    const next = chosen(look);
    setChoice(next);
    commitAppearance(next);
  };

  const setTraffic = (on: boolean) => {
    useUiStore.setState({ trafficLights: on });
    // `windowButtons` es la elección EXPLÍCITA (solo la escribe este
    // interruptor) y es la que manda al arrancar; `trafficLights` se mantiene
    // para las versiones anteriores que lean el mismo settings.json.
    void window.orbit?.settings.set({ [WINDOW_BUTTONS_KEY]: on ? 'mac' : 'windows', trafficLights: on });
  };

  const chooseStartupProject = (value: StartupProjectSetting) => {
    setStartupProject(value);
    void window.orbit?.settings.set({ [STARTUP_PROJECT_KEY]: value });
  };

  const toggleStartScreen = () => {
    const next = !startScreen;
    setStartScreen(next);
    void window.orbit?.settings.set({ [START_SCREEN_KEY]: next });
  };

  const resetMainWindow = () => {
    void window.orbit?.window.resetBounds().then((ok) => setWindowReset(ok));
  };

  const saveCustom = (name: string) => {
    const next: CustomThemes = { ...customThemes, [name]: { theme, overrides, appearance, look: LOOK_VERSION } };
    setCustomThemes(next);
    void window.orbit?.settings.set({ customThemes: next });
    setSavingName(null);
  };

  const applyCustom = (t: CustomTheme) => {
    commit(t.theme, t.overrides);
    // Los temas guardados antes de que existiera "a mi manera" no traen
    // apariencia: en ese caso se respeta la que el usuario tenga puesta.
    if (t.appearance) commitLook(t.appearance);
  };

  const deleteCustom = (name: string) => {
    const next = { ...customThemes };
    delete next[name];
    setCustomThemes(next);
    void window.orbit?.settings.set({ customThemes: next });
  };

  // ── Tema como archivo ──────────────────────────────────────────────────────

  const exportThemeFile = () => {
    const name = tr(`Tema Orbit ${THEME_LABEL[theme]}`, `Orbit ${THEME_LABEL[theme]} theme`);
    const written = downloadThemeFile(buildThemeFile(name, theme, overrides, appearance));
    setFileNotice({
      kind: 'ok',
      text: tr(`Guardando ${written} (elige dónde en el diálogo).`, `Saving ${written} (choose where in the dialog).`),
    });
  };

  const importThemeFile = async () => {
    const picked = await pickThemeFile();
    if (!picked) return;
    const result = parseThemeFile(picked.text);
    if (!result.ok) {
      setFileNotice({
        kind: 'error',
        text: tr(`No se pudo importar ${picked.name}: ${result.error}`, `Could not import ${picked.name}: ${result.error}`),
      });
      return;
    }
    const file = result.file;
    commit(file.theme, file.overrides);
    commitLook(file.appearance);
    // Además de aplicarlo, queda en "Mis temas" para poder volver a él.
    const next: CustomThemes = {
      ...customThemes,
      [file.name]: { theme: file.theme, overrides: file.overrides, appearance: file.appearance, look: file.look },
    };
    setCustomThemes(next);
    void window.orbit?.settings.set({ customThemes: next });
    setFileNotice({
      kind: 'ok',
      text: tr(`Tema «${file.name}» importado y guardado en Mis temas.`, `Theme “${file.name}” imported and saved to My themes.`),
    });
  };

  const accentInput = (
    <input
      type="color"
      className="color-input"
      value={overrides.accent ?? ACCENT_DEFAULT}
      onChange={(e) => commit(theme, { ...overrides, accent: e.target.value })}
      title={tr('Color personalizado', 'Custom color')}
      aria-label={tr('Color de acento personalizado', 'Custom accent color')}
    />
  );
  const description = (
    <p className="settings-description" aria-live="polite">{currentSection?.description ?? tr('No encontramos una categoría con esas palabras.', 'No category matches those words.')}</p>
  );

  return (
    <div className="settings">
      <header className="settings-header">
        <div className="settings-header__top">
          {!soft && <h2>{tr('Preferencias del estudio', 'Studio preferences')}</h2>}
          <div className="settings-search-box" role="search">
            <IconSearch size={14} />
            <input
              className="settings-search"
              type="search"
              aria-label={tr('Buscar en los ajustes', 'Search the settings')}
              placeholder={soft ? tr('Buscar', 'Search') : tr('Buscar: tema, micro, latencia…', 'Search: theme, mic, latency…')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); }
              }}
            />
          </div>
        </div>
        <nav className="settings-nav" aria-label={tr('Categorías de ajustes', 'Settings categories')}>
          {sections.map((item) => (
            <button key={item.id} aria-pressed={visibleSection === item.id} title={soft ? item.label : undefined} onClick={() => setSection(item.id)}>
              {soft && <Tile color={SECTION_TILE[item.id][0]}>{SECTION_TILE[item.id][1]}</Tile>}
              {soft ? <span className="settings-nav__name">{item.label}</span> : item.label}
            </button>
          ))}
        </nav>
        {!soft && description}
      </header>
      <div className="settings-body" ref={bodyRef}>
      {soft && (
        <header className="settings-title">
          {currentSection && <h2>{currentSection.label}</h2>}
          {description}
        </header>
      )}
      {settingsError && <p className="set-error" role="alert">{settingsError}</p>}
      {!currentSection && (
        <div className="settings-empty">
          <p>{tr('Prueba con «tema», «micro», «ventanas» o «MIDI».', 'Try “theme”, “mic”, “windows” or “MIDI”.')}</p>
          <button className="tbtn" onClick={() => setQuery('')}>{tr('Ver todos los ajustes', 'See all settings')}</button>
        </div>
      )}
      <section className="settings-section" aria-label={tr('Idioma', 'Language')} hidden={visibleSection !== 'appearance'}>
      {/* Lo primero de la primera categoría: estaba escondido en «Escritorio» (C-27). */}
      <LanguageRow />
      </section>
      <section className="settings-section" aria-label={tr('Color y transparencia', 'Color and transparency')} hidden={visibleSection !== 'appearance'}>
      <h3 className="set-heading">{tr('Color y transparencia', 'Color and transparency')}</h3>

      <div className="set-row">
        <span className="set-label">{tr('Tema', 'Theme')}</span>
        <div className="theme-cards">
          {(
            [
              ['dark', THEME_LABEL.dark],
              ['light', THEME_LABEL.light],
              ['acrylic', THEME_LABEL.acrylic],
              ['auto', THEME_LABEL.auto],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              className={`theme-card ${id}${theme === id ? ' selected' : ''}`}
              aria-pressed={theme === id}
              onClick={() => commit(id, overrides)}
            >
              <span className="theme-card-preview">
                <span className="tp-bar" />
                <span className="tp-row" />
                <span className="tp-row short" />
              </span>
              {label}
            </button>
          ))}
        </div>
      </div>
      {theme === 'acrylic' && !acrylicOk && (
        <p className="set-note">
          {tr('El acrílico real necesita Windows 11; se aplica el fondo oscuro equivalente.', 'True acrylic needs Windows 11; the equivalent dark background is applied instead.')}
        </p>
      )}

      <div className="set-row">
        <span className="set-label">{tr('Acento', 'Accent')}</span>
        <div className="swatches">
          {ACCENT_PALETTE.map((c) => (
            <button
              key={c}
              className={`swatch${(overrides.accent ?? ACCENT_DEFAULT) === c ? ' selected' : ''}`}
              aria-label={tr(`Acento ${c}`, `Accent ${c}`)}
              aria-pressed={(overrides.accent ?? ACCENT_DEFAULT) === c}
              style={{ background: c }}
              onClick={() => commit(theme, { ...overrides, accent: c })}
            />
          ))}
          {soft ? <label className="accent-other">{accentInput}{tr('Otro…', 'Other…')}</label> : accentInput}
        </div>
      </div>

      <div className={`set-row${theme !== 'acrylic' ? ' disabled' : ''}`}>
        <span className="set-label">{tr('Transparencia', 'Transparency')}</span>
        <Slider
          label={tr('Transparencia del acrílico', 'Acrylic transparency')}
          min={1 - GLASS_ALPHA.max}
          max={1 - GLASS_ALPHA.min}
          step={0.01}
          factory={1 - GLASS_ALPHA.factory}
          disabled={theme !== 'acrylic'}
          value={1 - (overrides.glassAlpha ?? GLASS_ALPHA.factory)}
          format={(v) => formatPercent(v)}
          onChange={(v) => commit(theme, { ...overrides, glassAlpha: Math.round((1 - v) * 100) / 100 })}
          classic={{
            after: <span className="set-value">{formatPercent(1 - (overrides.glassAlpha ?? 0.55))} {tr('vidrio', 'glass')}</span>,
          }}
        />
      </div>

      <div className={`set-row${theme !== 'acrylic' ? ' disabled' : ''}`}>
        <span className="set-label">{tr('Tinte', 'Tint')}</span>
        <input
          type="color"
          className="color-input"
          aria-label={tr('Tinte del acrílico', 'Acrylic tint')}
          disabled={theme !== 'acrylic'}
          value={overrides.glassTint ?? GLASS_TINT_DEFAULT}
          onChange={(e) => commit(theme, { ...overrides, glassTint: e.target.value })}
        />
      </div>

      </section>
      <section className="settings-section" aria-label={tr('Espacio de trabajo', 'Workspace')} hidden={visibleSection !== 'workspace'}>
      <h3 className="set-heading">{tr('Ventanas y concentración', 'Windows and focus')}</h3>
      <div className="set-row">
        <span className="set-label">{tr('Semáforo macOS', 'macOS traffic lights')}</span>
        <button
          className={`set-toggle${trafficLights ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Botones de ventana estilo macOS', 'macOS-style window buttons')}
          aria-checked={trafficLights}
          onClick={() => setTraffic(!trafficLights)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {trafficLights
            ? tr('Botones a la izquierda, estilo Mac', 'Buttons on the left, Mac style')
            : tr('Botones Windows a la derecha', 'Windows buttons on the right')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Ventana de Orbit', 'Orbit window')}</span>
        <span className="set-value">
          {windowReset
            ? tr('Vuelve al tamaño de fábrica, centrada en esta pantalla', 'Back to the factory size, centered on this screen')
            : tr(
                'Abre maximizada o al tamaño y en el sitio en que la dejaste. F11: pantalla completa',
                'Opens maximized or at the size and place you left it. F11: full screen',
              )}
        </span>
        <button
          className="set-reset"
          title={tr('Olvidar el tamaño y el sitio guardados de la ventana principal', 'Forget the saved size and position of the main window')}
          disabled={!window.orbit}
          onClick={resetMainWindow}
        >
          {tr('Restablecer posición y tamaño', 'Reset position and size')}
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Al abrir Orbit', 'When Orbit opens')}</span>
        <PopupButton
          label={tr('Proyecto al abrir Orbit', 'Project when Orbit opens')}
          classic="set-select"
          value={startupProject}
          disabled={!settingsReady}
          options={STARTUP_PROJECT_OPTIONS.map(({ id, label }) => ({ value: id, label }))}
          onChange={chooseStartupProject}
        />
        <span className="set-value">
          {startupProject === 'last'
            ? tr('Si quedó trabajo sin guardar, primero se ofrece recuperarlo', 'If there is unsaved work, you are offered to recover it first')
            : tr('Empieza siempre con un proyecto nuevo', 'Always starts with a new project')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Pantalla de inicio', 'Start screen')}</span>
        <button
          className={`set-toggle${startScreen ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Pantalla de inicio al abrir Orbit', 'Start screen when Orbit opens')}
          aria-checked={startScreen}
          disabled={!settingsReady}
          onClick={toggleStartScreen}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {startScreen
            ? tr(
                'Al abrir Orbit con un proyecto vacío: nuevo beat, grabar voz sobre un beat, plantillas y recientes',
                'When Orbit opens with an empty project: new beat, record vocals over a beat, templates and recent files',
              )
            : tr('Orbit abre directamente el escritorio', 'Orbit opens straight into the workspace')}
        </span>
        <button className="set-reset" title={tr('Abrir ahora la pantalla de inicio', 'Open the start screen now')} onClick={openStartScreen}>
          {tr('Ver ahora', 'Show now')}
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Recordar el escritorio', 'Remember the workspace')}</span>
        <button
          className={`set-toggle${rememberLayout ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Recordar el escritorio', 'Remember the workspace')}
          aria-checked={rememberLayout}
          onClick={() => {
            const next = !rememberLayout;
            setRememberLayout(next);
            setWorkspaceMemory(next, true);
          }}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {rememberLayout
            ? tr('Las ventanas vuelven a salir donde las dejaste', 'Windows come back where you left them')
            : tr('Cada arranque sale con la disposición de fábrica', 'Every launch starts with the factory layout')}
        </span>
        <button
          className="set-reset"
          title={tr('Olvidar la disposición guardada', 'Forget the saved layout')}
          onClick={forgetWorkspace}
        >
          {tr('Olvidar', 'Forget')}
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Modo enfoque', 'Focus mode')}</span>
        <button className={`set-toggle${compact ? ' on' : ''}`} role="switch" aria-label={tr('Modo enfoque', 'Focus mode')} aria-checked={compact} onClick={() => useUiStore.setState({ compact: !compact })}>
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">{tr('Oculta los paneles laterales para dar espacio a los editores.', 'Hides the side panels to give the editors room.')}</span>
      </div>
      <p className="set-note">
        {tr(
          'En Ver → Organizar puedes elegir un escritorio para componer, arreglar, grabar voz o mezclar, y guardar tu distribución en el proyecto. F11 alterna la pantalla completa.',
          'In View → Arrange you can pick a workspace for composing, arranging, recording vocals or mixing, and save your layout in the project. F11 toggles full screen.',
        )}
      </p>
      </section>

      <section className="settings-section" aria-label={tr('Acabado, lectura y temas personales', 'Finish, readability and personal themes')} hidden={visibleSection !== 'appearance'}>
      <h3 className="set-heading">{tr('Estilo y movimiento', 'Style and motion')}</h3>
      <div className="set-row">
        <span className="set-label">{tr('Estilo de la interfaz', 'Interface style')}</span>
        <div className="style-cards" role="group" aria-label={tr('Estilo de la interfaz', 'Interface style')}>
          {(
            [
              ['soft', tr('Suave (iOS)', 'Soft (iOS)'), tr('Letra Inter, menús de cristal y animaciones', 'Inter type, glass menus and animations')],
              ['classic', tr('Clásico', 'Classic'), tr('El aspecto original de Orbit', 'Orbit’s original look')],
            ] as const
          ).map(([id, label, hint]) => (
            <button
              key={id}
              className={`style-card${appearance.style === id ? ' selected' : ''}`}
              aria-pressed={appearance.style === id}
              onClick={() => commitLook({ ...choice, style: id })}
            >
              <span className="style-card__name">{label}</span>
              <span className="style-card__hint">{hint}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="set-note">
        {tr(
          'Clásico es Orbit como era antes de Suave, con la letra de Windows. Ninguno de los dos cambia cuánto cabe en los editores.',
          'Classic is Orbit as it was before Soft, with the Windows typeface. Neither changes how much fits in the editors.',
        )}
      </p>

      <div className="set-row">
        <span className="set-label">{tr('Animaciones', 'Animations')}</span>
        <button
          className={`set-toggle${appearance.motion ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Animaciones y transiciones', 'Animations and transitions')}
          aria-checked={appearance.motion}
          onClick={() => commitLook({ ...choice, motion: !appearance.motion })}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {!appearance.motion
            ? tr('Todo aparece y cambia al instante', 'Everything appears and changes instantly')
            : windowsMotionOff
              ? tr('Ahora no se ven: Windows tiene apagados los efectos de animación', 'Not showing now: animation effects are off in Windows')
              : tr('Menús, ventanas y botones se mueven al abrirse y al tocarlos', 'Menus, windows and buttons move as they open and as you press them')}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Menús translúcidos', 'Translucent menus')}</span>
        <button
          className={`set-toggle${appearance.glassMenus ? ' on' : ''}`}
          role="switch"
          aria-label={tr('Menús translúcidos', 'Translucent menus')}
          aria-checked={appearance.glassMenus}
          onClick={() => commitLook({ ...choice, glassMenus: !appearance.glassMenus })}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {appearance.style === 'classic' && theme === 'acrylic'
            ? tr('En acrílico los menús ya son de vidrio', 'With acrylic, menus are already glass')
            : !appearance.glassMenus
              ? tr('Menús y avisos de fondo liso', 'Menus and notices with a solid background')
              : windowsGlassOff
                ? tr('Ahora salen lisos: Windows tiene apagados los efectos de transparencia', 'Solid for now: transparency effects are off in Windows')
                : tr('Menús y avisos de cristal, con lo de detrás desenfocado', 'Glass menus and notices, with what is behind them blurred')}
        </span>
      </div>

      <h3 className="set-heading">{tr('Lectura y tamaño', 'Readability and size')}</h3>
      <div className="settings-size-presets" role="group" aria-label={tr('Tamaños de interfaz', 'Interface sizes')}>
        {([{ label: tr('Más espacio', 'More room'), scale: 0.9 }, { label: tr('Equilibrado', 'Balanced'), scale: 1 }, { label: tr('Lectura cómoda', 'Comfortable reading'), scale: 1.15 }] as const).map((preset) => (
          <button key={preset.scale} className="set-reset" aria-pressed={Math.abs(appearance.scale - preset.scale) < 0.001} onClick={() => commitLook({ ...choice, scale: preset.scale })}>{preset.label} <span>{formatPercent(preset.scale)}</span></button>
        ))}
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Tamaño de interfaz', 'Interface size')}</span>
        <ScaleSlider scale={appearance.scale} onChange={(scale) => commitLook({ ...choice, scale })} />
        <button
          className="set-reset"
          disabled={appearance.scale === UI_SCALE_DEFAULT}
          title={tr('Volver al 100%', 'Back to 100%')}
          onClick={() => commitLook({ ...choice, scale: UI_SCALE_DEFAULT })}
        >
          100%
        </button>
      </div>
      <p className="set-note">
        {tr('Aumenta el tamaño para leer con más comodidad o redúcelo para ver más pistas a la vez.', 'Increase the size for easier reading or reduce it to see more tracks at once.')}
      </p>

      <div className="set-row">
        <span className="set-label">{tr('Tipografía', 'Typography')}</span>
        <PopupButton
          label={tr('Tipografía de la interfaz', 'Interface typography')}
          classic="set-select"
          value={appearance.font}
          options={UI_FONTS.map((f) => ({ value: f.id, label: f.label }))}
          onChange={(font) => commitLook({ ...choice, font })}
        />
        <span className="set-value">{tr('Inter viene con Orbit; las demás, con Windows', 'Inter comes with Orbit; the others, with Windows')}</span>
      </div>

      <div className="set-row">
        <span className="set-label">{tr('Radio de esquinas', 'Corner radius')}</span>
        <Slider
          label={tr('Radio de esquinas', 'Corner radius')}
          min={UI_RADIUS_MIN}
          max={UI_RADIUS_MAX}
          step={1}
          value={appearance.radius}
          format={(v) => formatUnit(v, 'px')}
          onChange={(radius) => commitLook({ ...choice, radius })}
          classic={{ after: <span className="set-value">{appearance.radius} px</span> }}
        />
        <span className="radius-preview" style={{ borderRadius: `${appearance.radius}px` }} />
      </div>

      <h3 className="set-heading">{tr('Mis temas', 'My themes')}</h3>
      <div className="custom-themes">
        {Object.keys(customThemes).length === 0 && <p className="set-note">{tr('Guarda tu combinación de color, tamaño y tipografía para recuperarla con un clic.', 'Save your mix of color, size and typography to bring it back with one click.')}</p>}
        {Object.entries(customThemes).map(([name, t]) => (
          <div key={name} className="custom-theme">
            <button className="custom-apply" onClick={() => applyCustom(t)}>
              <span className="swatch" style={{ background: t.overrides.accent ?? ACCENT_DEFAULT }} />
              {name}
            </button>
            <button className="custom-del" title={tr('Borrar', 'Delete')} aria-label={tr(`Borrar tema ${name}`, `Delete theme ${name}`)} onClick={() => deleteCustom(name)}>
              <IconClose className="glyph" size={12} />
            </button>
          </div>
        ))}
        {savingName === null ? (
          <button className="tbtn" onClick={() => setSavingName('')}>
            {tr('Guardar tema actual…', 'Save current theme…')}
          </button>
        ) : (
          <input
            className="scrubber-input"
            autoFocus
            placeholder={tr('Nombre del tema', 'Theme name')}
            aria-label={tr('Nombre del tema', 'Theme name')}
            value={savingName}
            onChange={(e) => setSavingName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && savingName.trim()) saveCustom(savingName.trim());
              if (e.key === 'Escape') setSavingName(null);
            }}
            onBlur={() => setSavingName(null)}
          />
        )}
      </div>

      <div className="set-row">
        <button className="tbtn" onClick={exportThemeFile}>
          {tr('Exportar tema a archivo…', 'Export theme to file…')}
        </button>
        <button className="tbtn" onClick={() => void importThemeFile()}>
          {tr('Importar tema…', 'Import theme…')}
        </button>
      </div>
      {fileNotice && (
        <p role="status" className={fileNotice.kind === 'error' ? 'set-error' : 'set-note'}>{fileNotice.text}</p>
      )}
      </section>
      {visibleSection === 'devices' && (
        <section className="settings-section" aria-label={tr('Audio y MIDI', 'Audio & MIDI')}>
          <InputSection />
          <MidiSection />
        </section>
      )}
      {visibleSection === 'recording' && (
        <section className="settings-section" aria-label={tr('Grabación', 'Recording')}>
          <RecordingSection />
        </section>
      )}
      {visibleSection === 'plugins' && (
        <section className="settings-section" aria-label="Plugins">
          <GallerySection />
        </section>
      )}
      {visibleSection === 'ai' && (
        <section className="settings-section" aria-label={tr('IA local', 'Local AI')}>
          <AiSection />
        </section>
      )}
      {visibleSection === 'updates' && (
        <section className="settings-section" aria-label={tr('Acerca de', 'About')}>
          <UpdateSection />
        </section>
      )}
      </div>
    </div>
  );
}
