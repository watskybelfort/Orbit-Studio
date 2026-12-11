/**
 * Ajustes → Apariencia: tema (oscuro/claro/acrílico), las tres perillas
 * (acento, transparencia, tinte), semáforo Mac, los ajustes de "a mi manera"
 * (escala de la interfaz, tipografía y radio de esquinas) y temas custom con
 * nombre, que además se pueden sacar y meter como archivo.
 * Todo se aplica EN VIVO y se persiste en settings.json.
 */

import { useEffect, useRef, useState } from 'react';
import { AiSection } from './AiSection';
import { GallerySection } from './GallerySection';
import { InputSection } from './InputSection';
import { MidiSection } from './MidiSection';
import { RecordingSection } from './RecordingSection';
import { UpdateSection } from './UpdateSection';
import { LanguageRow } from './LanguageRow';
import { findSettingsSections, type SettingsSectionId } from './settings-catalog';
import { consumeSettingsRequest, useSettingsNav } from './settings-nav';

import {
  commitAppearance,
  DEFAULT_APPEARANCE,
  UI_FONTS,
  UI_RADIUS_MAX,
  UI_RADIUS_MIN,
  appearanceFromSettings,
  isUiFontId,
  normalizeAppearance,
  type Appearance,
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
import { UI_SCALE_MAX, UI_SCALE_MIN } from '../theme/ui-scale';
import { useUiStore } from '../state/ui';
import { forgetWorkspace, setWorkspaceMemory, workspaceMemoryOn } from '../state/workspace-memory';
import {
  STARTUP_PROJECT_KEY,
  STARTUP_PROJECT_OPTIONS,
  WINDOW_BUTTONS_KEY,
  parseStartupSetting,
  type StartupProjectSetting,
} from '../state/startup-project';
import { IconSearch } from '../icons';
import { START_SCREEN_KEY, openStartScreen, parseStartScreenSetting } from '../shell/start-flow';
import './settings.css';

/** Las ocho propuestas viven en theme/palette.ts (regla 4 de CLAUDE.md). */
const ACCENT_PALETTE = ACCENT_PRESETS;

const THEME_LABEL: Record<ThemeId, string> = {
  dark: 'Oscuro',
  light: 'Claro',
  acrylic: 'Acrílico',
};

interface CustomTheme {
  theme: ThemeId;
  overrides: ThemeOverrides;
  /** Escala/tipografía/radio; falta en los temas guardados antes de existir. */
  appearance?: Appearance;
}

type CustomThemes = Record<string, CustomTheme>;

function parseCustomThemes(raw: unknown): CustomThemes {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: CustomThemes = {};
  for (const [name, v] of Object.entries(raw as Record<string, unknown>)) {
    const t = v as Partial<CustomTheme>;
    if (t && isThemeId(t.theme)) {
      out[name] = {
        theme: t.theme,
        overrides: t.overrides ?? {},
        // Los temas guardados antes de existir estilo/animaciones/vidrio no
        // traen esos campos: se normalizan ya al leerlos para que aplicarlos
        // no escriba `undefined` en los atributos de <html>.
        ...(t.appearance ? { appearance: normalizeAppearance(t.appearance) } : null),
      };
    }
  }
  return out;
}

/** Aviso del exportar/importar de temas (verde = bien, rojo = archivo malo). */
type FileNotice = { kind: 'ok' | 'error'; text: string } | null;

export function SettingsPanel() {
  const [section, setSection] = useState<SettingsSectionId>('appearance');
  const [query, setQuery] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const [theme, setTheme] = useState<ThemeId>('dark');
  const [overrides, setOverrides] = useState<ThemeOverrides>({});
  const [appearance, setAppearance] = useState<Appearance>(DEFAULT_APPEARANCE);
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
        setAppearance(appearanceFromSettings(settings));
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
        setSettingsError('No se pudieron leer los ajustes guardados. Reabre Ajustes o reinicia la app.');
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
        setSettingsError('No se pudo aplicar el tema en este equipo.');
      });
    void saveThemeToSettings(nextTheme, { ...nextOverrides, trafficLights });
  };

  /** Escala/fuente/radio: se aplican al instante y se guardan al parar. */
  const commitLook = (next: Appearance) => {
    setAppearance(next);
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
    const next = { ...customThemes, [name]: { theme, overrides, appearance } };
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
    const name = `Tema Orbit ${THEME_LABEL[theme]}`;
    const written = downloadThemeFile(buildThemeFile(name, theme, overrides, appearance));
    setFileNotice({ kind: 'ok', text: `Guardando ${written} (elige dónde en el diálogo).` });
  };

  const importThemeFile = async () => {
    const picked = await pickThemeFile();
    if (!picked) return;
    const result = parseThemeFile(picked.text);
    if (!result.ok) {
      setFileNotice({ kind: 'error', text: `No se pudo importar ${picked.name}: ${result.error}` });
      return;
    }
    const file = result.file;
    commit(file.theme, file.overrides);
    commitLook(file.appearance);
    // Además de aplicarlo, queda en "Mis temas" para poder volver a él.
    const next = {
      ...customThemes,
      [file.name]: { theme: file.theme, overrides: file.overrides, appearance: file.appearance },
    };
    setCustomThemes(next);
    void window.orbit?.settings.set({ customThemes: next });
    setFileNotice({ kind: 'ok', text: `Tema «${file.name}» importado y guardado en Mis temas.` });
  };

  return (
    <div className="settings">
      <header className="settings-header">
        <div className="settings-header__top">
          <h2>Preferencias del estudio</h2>
          <div className="settings-search-box" role="search">
            <IconSearch size={14} />
            <input
              className="settings-search"
              type="search"
              aria-label="Buscar una categoría de ajustes"
              placeholder="Buscar: tema, micro, latencia…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); }
              }}
            />
          </div>
        </div>
        <nav className="settings-nav" aria-label="Categorías de ajustes">
          {sections.map((item) => (
            <button key={item.id} aria-pressed={visibleSection === item.id} onClick={() => setSection(item.id)}>{item.label}</button>
          ))}
        </nav>
        <p className="settings-description" aria-live="polite">{currentSection?.description ?? 'No encontramos una categoría con esas palabras.'}</p>
      </header>
      <div className="settings-body" ref={bodyRef}>
      {settingsError && <p className="set-error" role="alert">{settingsError}</p>}
      {!currentSection && (
        <div className="settings-empty">
          <p>Prueba con «tema», «micro», «ventanas» o «MIDI».</p>
          <button className="tbtn" onClick={() => setQuery('')}>Ver todos los ajustes</button>
        </div>
      )}
      <section className="settings-section" aria-label="Color y transparencia" hidden={visibleSection !== 'appearance'}>
      <h3 className="set-heading">Color y transparencia</h3>

      <div className="set-row">
        <span className="set-label">Tema</span>
        <div className="theme-cards">
          {(
            [
              ['dark', 'Oscuro'],
              ['light', 'Claro'],
              ['acrylic', 'Acrílico'],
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
          El acrílico real necesita Windows 11; se aplica el fondo oscuro equivalente.
        </p>
      )}

      <div className="set-row">
        <span className="set-label">Acento</span>
        <div className="swatches">
          {ACCENT_PALETTE.map((c) => (
            <button
              key={c}
              className={`swatch${(overrides.accent ?? ACCENT_DEFAULT) === c ? ' selected' : ''}`}
              aria-label={`Acento ${c}`}
              aria-pressed={(overrides.accent ?? ACCENT_DEFAULT) === c}
              style={{ background: c }}
              onClick={() => commit(theme, { ...overrides, accent: c })}
            />
          ))}
          <input
            type="color"
            className="color-input"
            value={overrides.accent ?? ACCENT_DEFAULT}
            onChange={(e) => commit(theme, { ...overrides, accent: e.target.value })}
            title="Color personalizado"
            aria-label="Color de acento personalizado"
          />
        </div>
      </div>

      <div className={`set-row${theme !== 'acrylic' ? ' disabled' : ''}`}>
        <span className="set-label">Transparencia</span>
        <input
          type="range"
          aria-label="Transparencia del acrílico"
          min={0.2}
          max={0.92}
          step={0.01}
          disabled={theme !== 'acrylic'}
          value={overrides.glassAlpha ?? 0.55}
          onChange={(e) => commit(theme, { ...overrides, glassAlpha: Number(e.target.value) })}
        />
        <span className="set-value">
          {Math.round((1 - (overrides.glassAlpha ?? 0.55)) * 100)}% vidrio
        </span>
      </div>

      <div className={`set-row${theme !== 'acrylic' ? ' disabled' : ''}`}>
        <span className="set-label">Tinte</span>
        <input
          type="color"
          className="color-input"
          aria-label="Tinte del acrílico"
          disabled={theme !== 'acrylic'}
          value={overrides.glassTint ?? GLASS_TINT_DEFAULT}
          onChange={(e) => commit(theme, { ...overrides, glassTint: e.target.value })}
        />
      </div>

      </section>
      <section className="settings-section" aria-label="Espacio de trabajo" hidden={visibleSection !== 'workspace'}>
      <LanguageRow />
      <h3 className="set-heading">Ventanas y concentración</h3>
      <div className="set-row">
        <span className="set-label">Semáforo macOS</span>
        <button
          className={`set-toggle${trafficLights ? ' on' : ''}`}
          role="switch"
          aria-label="Botones de ventana estilo macOS"
          aria-checked={trafficLights}
          onClick={() => setTraffic(!trafficLights)}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {trafficLights ? 'Botones a la izquierda, estilo Mac' : 'Botones Windows a la derecha'}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">Ventana de Orbit</span>
        <span className="set-value">
          {windowReset
            ? 'Vuelve al tamaño de fábrica, centrada en esta pantalla'
            : 'Abre maximizada o al tamaño y en el sitio en que la dejaste. F11: pantalla completa'}
        </span>
        <button
          className="set-reset"
          title="Olvidar el tamaño y el sitio guardados de la ventana principal"
          disabled={!window.orbit}
          onClick={resetMainWindow}
        >
          Restablecer posición y tamaño
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">Al abrir Orbit</span>
        <select
          className="set-select"
          aria-label="Proyecto al abrir Orbit"
          value={startupProject}
          disabled={!settingsReady}
          onChange={(e) => chooseStartupProject(parseStartupSetting(e.target.value))}
        >
          {STARTUP_PROJECT_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="set-value">
          {startupProject === 'last'
            ? 'Si quedó trabajo sin guardar, primero se ofrece recuperarlo'
            : 'Empieza siempre con un proyecto nuevo'}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">Pantalla de inicio</span>
        <button
          className={`set-toggle${startScreen ? ' on' : ''}`}
          role="switch"
          aria-label="Pantalla de inicio al abrir Orbit"
          aria-checked={startScreen}
          disabled={!settingsReady}
          onClick={toggleStartScreen}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {startScreen
            ? 'Al abrir Orbit con un proyecto vacío: nuevo beat, grabar voz sobre un beat, plantillas y recientes'
            : 'Orbit abre directamente el escritorio'}
        </span>
        <button className="set-reset" title="Abrir ahora la pantalla de inicio" onClick={openStartScreen}>
          Ver ahora
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">Recordar el escritorio</span>
        <button
          className={`set-toggle${rememberLayout ? ' on' : ''}`}
          role="switch"
          aria-label="Recordar el escritorio"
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
            ? 'Las ventanas vuelven a salir donde las dejaste'
            : 'Cada arranque sale con la disposición de fábrica'}
        </span>
        <button
          className="set-reset"
          title="Olvidar la disposición guardada"
          onClick={forgetWorkspace}
        >
          Olvidar
        </button>
      </div>

      <div className="set-row">
        <span className="set-label">Modo enfoque</span>
        <button className={`set-toggle${compact ? ' on' : ''}`} role="switch" aria-label="Modo enfoque" aria-checked={compact} onClick={() => useUiStore.setState({ compact: !compact })}>
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">Oculta los paneles laterales para dar espacio a los editores.</span>
      </div>
      <p className="set-note">En Ver → Organizar puedes elegir un escritorio para componer, arreglar, grabar voz o mezclar, y guardar tu distribución en el proyecto. F11 alterna la pantalla completa.</p>
      </section>

      <section className="settings-section" aria-label="Acabado, lectura y temas personales" hidden={visibleSection !== 'appearance'}>
      <h3 className="set-heading">Estilo y movimiento</h3>
      <div className="set-row">
        <span className="set-label">Estilo de la interfaz</span>
        <div className="style-cards" role="group" aria-label="Estilo de la interfaz">
          {(
            [
              ['soft', 'Suave (iOS)', 'Esquinas redondeadas y transiciones cortas'],
              ['classic', 'Clásico', 'El aspecto original de Orbit'],
            ] as const
          ).map(([id, label, hint]) => (
            <button
              key={id}
              className={`style-card${appearance.style === id ? ' selected' : ''}`}
              aria-pressed={appearance.style === id}
              onClick={() => commitLook({ ...appearance, style: id })}
            >
              <span className="style-card__name">{label}</span>
              <span className="style-card__hint">{hint}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="set-note">
        Suave redondea las esquinas, suaviza las sombras y añade transiciones cortas. Clásico
        devuelve el aspecto de siempre. Ninguno de los dos cambia la densidad de los editores.
      </p>

      <div className="set-row">
        <span className="set-label">Animaciones</span>
        <button
          className={`set-toggle${appearance.motion ? ' on' : ''}`}
          role="switch"
          aria-label="Animaciones y transiciones"
          aria-checked={appearance.motion}
          onClick={() => commitLook({ ...appearance, motion: !appearance.motion })}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {appearance.motion
            ? 'Los menús y los cambios de vista se mueven en 150–200 ms'
            : 'Todo aparece y cambia al instante'}
        </span>
      </div>

      <div className="set-row">
        <span className="set-label">Menús translúcidos</span>
        <button
          className={`set-toggle${appearance.glassMenus ? ' on' : ''}`}
          role="switch"
          aria-label="Menús translúcidos"
          aria-checked={appearance.glassMenus}
          onClick={() => commitLook({ ...appearance, glassMenus: !appearance.glassMenus })}
        >
          <span className="set-toggle-knob" />
        </button>
        <span className="set-value">
          {theme === 'acrylic'
            ? 'En acrílico los menús ya son de vidrio'
            : appearance.glassMenus
              ? 'Menús y popups con fondo translúcido y desenfoque'
              : 'Menús y popups con fondo sólido'}
        </span>
      </div>

      <h3 className="set-heading">Lectura y tamaño</h3>
      <div className="settings-size-presets" role="group" aria-label="Tamaños de interfaz">
        {([{ label: 'Más espacio', scale: 0.9 }, { label: 'Equilibrado', scale: 1 }, { label: 'Lectura cómoda', scale: 1.15 }] as const).map((preset) => (
          <button key={preset.scale} className="set-reset" aria-pressed={Math.abs(appearance.scale - preset.scale) < 0.001} onClick={() => commitLook({ ...appearance, scale: preset.scale })}>{preset.label} <span>{Math.round(preset.scale * 100)}%</span></button>
        ))}
      </div>

      <div className="set-row">
        <span className="set-label">Tamaño de interfaz</span>
        <input
          type="range"
          aria-label="Tamaño de interfaz"
          min={UI_SCALE_MIN}
          max={UI_SCALE_MAX}
          step={0.05}
          value={appearance.scale}
          onChange={(e) => commitLook({ ...appearance, scale: Number(e.target.value) })}
        />
        <span className="set-value">{Math.round(appearance.scale * 100)}%</span>
        <button
          className="set-reset"
          disabled={appearance.scale === DEFAULT_APPEARANCE.scale}
          title="Volver al 100%"
          onClick={() => commitLook({ ...appearance, scale: DEFAULT_APPEARANCE.scale })}
        >
          100%
        </button>
      </div>
      <p className="set-note">
        Aumenta el tamaño para leer con más comodidad o redúcelo para ver más pistas a la vez.
      </p>

      <div className="set-row">
        <span className="set-label">Tipografía</span>
        <select
          className="set-select"
          aria-label="Tipografía de la interfaz"
          value={appearance.font}
          onChange={(e) => {
            const id = e.target.value;
            if (isUiFontId(id)) commitLook({ ...appearance, font: id });
          }}
        >
          {UI_FONTS.map((f) => (
            <option key={f.id} value={f.id}>
              {f.label}
            </option>
          ))}
        </select>
        <span className="set-value">Fuentes que ya trae el sistema</span>
      </div>

      <div className="set-row">
        <span className="set-label">Radio de esquinas</span>
        <input
          type="range"
          aria-label="Radio de esquinas"
          min={UI_RADIUS_MIN}
          max={UI_RADIUS_MAX}
          step={1}
          value={appearance.radius}
          onChange={(e) => commitLook({ ...appearance, radius: Number(e.target.value) })}
        />
        <span className="set-value">{appearance.radius} px</span>
        <span className="radius-preview" style={{ borderRadius: `${appearance.radius}px` }} />
      </div>

      <h3 className="set-heading">Mis temas</h3>
      <div className="custom-themes">
        {Object.keys(customThemes).length === 0 && <p className="set-note">Guarda tu combinación de color, tamaño y tipografía para recuperarla con un clic.</p>}
        {Object.entries(customThemes).map(([name, t]) => (
          <div key={name} className="custom-theme">
            <button className="custom-apply" onClick={() => applyCustom(t)}>
              <span className="swatch" style={{ background: t.overrides.accent ?? ACCENT_DEFAULT }} />
              {name}
            </button>
            <button className="custom-del" title="Borrar" aria-label={`Borrar tema ${name}`} onClick={() => deleteCustom(name)}>
              ×
            </button>
          </div>
        ))}
        {savingName === null ? (
          <button className="tbtn" onClick={() => setSavingName('')}>
            Guardar tema actual…
          </button>
        ) : (
          <input
            className="scrubber-input"
            autoFocus
            placeholder="Nombre del tema"
            aria-label="Nombre del tema"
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
          Exportar tema a archivo…
        </button>
        <button className="tbtn" onClick={() => void importThemeFile()}>
          Importar tema…
        </button>
      </div>
      {fileNotice && (
        <p role="status" className={fileNotice.kind === 'error' ? 'set-error' : 'set-note'}>{fileNotice.text}</p>
      )}
      </section>
      {visibleSection === 'devices' && (
        <section className="settings-section" aria-label="Audio y MIDI">
          <InputSection />
          <MidiSection />
        </section>
      )}
      {visibleSection === 'recording' && (
        <section className="settings-section" aria-label="Grabación">
          <RecordingSection />
        </section>
      )}
      {visibleSection === 'plugins' && (
        <section className="settings-section" aria-label="Plugins">
          <GallerySection />
        </section>
      )}
      {visibleSection === 'ai' && (
        <section className="settings-section" aria-label="IA local">
          <AiSection />
        </section>
      )}
      {visibleSection === 'updates' && (
        <section className="settings-section" aria-label="Actualizaciones">
          <UpdateSection />
        </section>
      )}
      </div>
    </div>
  );
}
