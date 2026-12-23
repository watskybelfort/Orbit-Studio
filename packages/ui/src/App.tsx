import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import './theme/v4.css'; // el orden de las capas: antes que ningún otro CSS
import './theme/compat.css'; // los nombres de hoy con los valores de la v4
import './theme/material.css'; // qué es cristal, qué es opaco y el velo
import './theme/estados.css'; // un color para cada significado
import './theme/letra.css'; // pesos, cabeceras y el gris
import './theme/base.css';
import './theme/tokens.css';
import './theme/marca.css';
import { AppCrash } from './shell/AppCrash';
import { dismissBootLogo, showBootLogo } from './shell/boot-logo';
import { ErrorBoundary } from './shell/ErrorBoundary';
import { TitleBar } from './shell/TitleBar';
import { MenuBar } from './shell/MenuBar';
import { AboutDialog } from './shell/AboutDialog';
import { NameDialogHost } from './shell/NameDialog';
import { useNameDialogStore } from './shell/name-dialog';
import { StartDialogHost } from './shell/StartDialog';
import {
  START_SCREEN_KEY,
  START_WAITING_DESKTOP,
  closeStartScreen,
  isProjectEmpty,
  openStartScreen,
  parseStartScreenSetting,
  shouldShowStart,
} from './shell/start-flow';
import { OverlayHosts } from './shell/OverlayHosts';
import { MonitorPanelHost } from './monitor/MonitorPanel';
import { restoreOutputDevice } from './state/input-monitor';
import { PanelSplitter } from './shell/PanelSplitter';
import { ShortcutsDialog } from './shell/ShortcutsDialog';
import { Transport } from './shell/Transport';
import { Workspace } from './shell/Workspace';
import { PluginWindows } from './plugin-window/PluginWindows';
import { StudioNavigation } from './shell/StudioNavigation';
import { PANEL_NAMES } from './shell/window-catalog';
import { preloadPanels, preloadReturning } from './shell/window-panels';
import { RouteCableOverlay } from './shell/RouteCableOverlay';
import { Browser } from './browser';
import { ClaudePanel } from './claude/ClaudePanel';
import { IconClose } from './icons';
import { installOverlays } from './kit/overlay/host';
import { applyTheme, loadThemeFromSettings } from './theme/theme';
import { useShortcuts } from './hooks/useShortcuts';
import { ensureAudioReady } from './state/app';
import {
  applyRecovery,
  checkRecovery,
  discardRecovery,
  initAutosave,
  isDirty,
  settleRecoveryOffer,
  useAutosave,
  type RecoveryOffer,
} from './state/autosave';
import { initPresence } from './collab/presence';
import { flushWorkspaceMemory, initWorkspaceMemory, whenWindowSettled } from './state/workspace-memory';
import { flushPendingPanelWidths, loadPanelWidths } from './state/panel-widths';
import { flushPendingViewPrefs } from './state/editor-view-prefs';
import {
  STARTUP_PROJECT_KEY,
  decideStartup,
  missingProjectNotice,
  parseStartupSetting,
  resolveWindowButtons,
} from './state/startup-project';
import { initClaudeBridge } from './state/claude';
import { consumeLocaleHandoff, consumeLocaleReopen, getLocale, tr } from './i18n/locale';
import { restoreLocaleHandoff } from './i18n/locale-session';
import { initLiveInput } from './state/live-input';
import { initPlugins } from './state/plugins';
import { loadRecentPicks } from './kit/recent-picks';
import { CommandPalette, usePaletteStore } from './palette';
import { applyPresetUnfocused, registerDefaultCommands } from './palette/default-commands';
import { registerTuneFlow } from './state/flow-tune';
import { registerMatchFlow } from './state/flow-match';
import { toast } from './state/toasts';
import { bridgeStoreNotice, noticeFromStore } from './state/store-notices';
import { store } from './state/app';
import { openRecentProject, projectWindowTitle, refreshRecents, saveProject, useProjectFile } from './state/project-file';
import { createSaveAndCloseRunner } from './state/save-and-close';
import { useBounceStore } from './state/bounce';
import { dismissCaptureRecovery, useTrackCapture } from './state/track-capture';
import { dismissRecorderError, dismissRecorderRecovery, useRecorderStore } from './state/recorder';
import {
  checkRecordingRecovery,
  discardInterruptedTake,
  recoverInterruptedTake,
  useTakeRecovery,
  watchOfferInProject,
} from './state/recording-recovery';
import { formatTakeDuration } from './state/take-journal';
import { formatWhen } from './state/format-when';
import { dismissAudioEditRecovery, useAudioEditStore } from './editors/audio/audio-edit-actions';
import { useUiStore } from './state/ui';
import { dismissUpdate, initUpdateCheck, useUpdateCheck } from './state/update-check';
// El acabado suave: se importa al final para que sus reglas ganen sobre los CSS
// de cada componente (todas viven bajo data-style='soft').
import './theme/suave';

// Shell raíz: tema persistido, barra de título, toolbar (menús + transporte),
// browser lateral, workspace con ventanas internas y panel de Claude.

/**
 * Pantalla de inicio con una sola ventana principal detrás (la Playlist): el
 * primer arranque enseñaba Playlist, Mixer y Separar stems uno encima de otro.
 */
function showStartScreen(): void {
  applyPresetUnfocused(START_WAITING_DESKTOP);
  openStartScreen();
}

/**
 * Tras Descartar un cartel de Recuperar (el autosave o la toma interrumpida):
 * se arranca como si no hubiera habido nada, con la pantalla de inicio si está
 * encendida, pero solo cuando ya no queda NINGÚN cartel de recuperar a la
 * vista y el proyecto sigue vacío.
 */
function showStartAfterDiscard(otherRecoveryPending: boolean): void {
  if (otherRecoveryPending) return;
  void window.orbit?.settings
    .get()
    .then((settings) => {
      if (!parseStartScreenSetting(settings[START_SCREEN_KEY])) return;
      if (useTakeRecovery.getState().offer !== null || !isProjectEmpty(store.project)) return;
      showStartScreen();
    })
    .catch(() => undefined);
}

/**
 * El proyecto a reabrir tras un cambio de idioma. Se lee al cargar el módulo
 * —una vez por recarga— y no dentro del efecto: en desarrollo, StrictMode
 * monta el efecto dos veces y el primero, abortado, se lo comería.
 */
let localeReopen: string | null = consumeLocaleReopen();
/**
 * El proyecto VIVO que cruzó el recargo del cambio de idioma, con su historial
 * (`i18n/locale-handoff.ts`). Mismo motivo que arriba para leerlo aquí.
 */
let localeHandoff = consumeLocaleHandoff();
if (typeof document !== 'undefined') document.documentElement.lang = getLocale();
// Lo primero que escucha en la ventana: decide qué cierran un clic y Esc.
if (typeof window !== 'undefined') installOverlays(window);
// Los diálogos nativos (abrir, guardar, cerrar sin guardar) los pinta el main,
// que no tiene localStorage: se le dice el idioma al arrancar.
void window.orbit?.app.setLocale?.(getLocale());

/** La tarjeta de recuperación apila sus filas (solo medidas: el color es del tema). */
const RECOVERY_STACK = { flexDirection: 'column', alignItems: 'stretch' } as const;
const RECOVERY_ROW = { display: 'flex', alignItems: 'center', gap: 10 } as const;

function readProjectTitle(): string {
  return store.project.meta.title;
}

/**
 * El cartel de «Recuperar» que dejó el arranque. En un store y no en el estado
 * de `AppShell`: mientras no se resuelve, el autoguardado no escribe
 * (`recoveryPending`), así que si la interfaz falla y vuelve a abrirse el
 * cartel tiene que seguir ahí, o el proyecto se quedaría sin red.
 */
const useRecoveryOffer = create<{ offer: RecoveryOffer | null }>(() => ({ offer: null }));

function setRecovery(offer: RecoveryOffer | null): void {
  useRecoveryOffer.setState({ offer });
}

/**
 * La raíz, con dos barreras de errores (`shell/ErrorBoundary.tsx`):
 *
 * - la de dentro coge lo que falle al pintar la app, y deja vivo lo que hay por
 *   encima (`AppRuntime`): el arranque no se repite al volver a abrir, Ctrl+S
 *   guarda y «Guardar y salir» contesta;
 * - la de fuera, que falle el propio arranque: sin ella, una ventana en blanco.
 */
export function App() {
  return (
    <ErrorBoundary name="Orbit Studio" fallback={(view) => <AppCrash {...view} />}>
      <AppRuntime />
    </ErrorBoundary>
  );
}

/** Lo que arranca una vez y no se ve: atajos, escuchas y el arranque de la app. */
function AppRuntime() {
  useShortcuts();

  // Las cuatro fuentes que aún escriben su aviso en un campo de su store salen
  // por la cola, cada una con su clave: ya no se tapan entre ellas.
  useEffect(() => {
    const offs = [
      bridgeStoreNotice(
        noticeFromStore(useTrackCapture, (s) => s.recoveryNotice, 'capture-recovery', 'warning', dismissCaptureRecovery),
      ),
      bridgeStoreNotice(noticeFromStore(useRecorderStore, (s) => s.error, 'recorder-error', 'error', dismissRecorderError)),
      bridgeStoreNotice(
        noticeFromStore(useRecorderStore, (s) => s.recoveryNotice, 'recorder-recovery', 'warning', dismissRecorderRecovery),
      ),
      bridgeStoreNotice(
        noticeFromStore(useAudioEditStore, (s) => s.recoveryNotice, 'audio-edit-recovery', 'warning', dismissAudioEditRecovery),
      ),
    ];
    return () => offs.forEach((off) => off());
  }, []);

  // Antes del primer pintado: hasta tener el escritorio restaurado no se enseña
  // ninguna ventana interna (`shell/window-motion.css`).
  useLayoutEffect(() => {
    document.documentElement.dataset['restoring'] = '';
  }, []);

  useEffect(() => {
    let alive = true;
    initClaudeBridge();
    initPresence();
    initLiveInput();
    // La salida de audio elegida en «Escucharme en vivo» es del equipo: vuelve sola.
    restoreOutputDevice();
    void initPlugins();
    // El escritorio vuelve a montarse como lo dejaste, y los editores que vivían
    // en su propia ventana salen otra vez fuera (y en el monitor donde estaban: el
    // sitio lo recuerda el main). Llenos: su código se pide lo primero y se espera.
    // Los anchos de los paneles se aplican ANTES de restaurar el escritorio:
    // `workspaceArea()` mide el panel vivo (o cae al token `--sidebar-width` /
    // `--assistant-width`), así que con los valores de fábrica mediría un área
    // que no es la que se va a ver y recortaría las ventanas de más.
    // Y nada se mide hasta que el main haya dejado la ventana con su geometría
    // de arranque (maximizada, o a su tamaño): medir la de 1440×900 recién
    // creada restauraba el escritorio encogido y lo volvía a guardar así.
    const returning = preloadReturning();
    const settled = whenWindowSettled();
    void settled.then(showBootLogo);
    const themeReady = loadThemeFromSettings().catch(() => applyTheme('dark'));
    // La pantalla de inicio espera a que el escritorio esté restaurado: deja
    // DETRÁS una sola ventana principal, y no puede pisarla la memoria.
    const workspaceReady = loadPanelWidths()
      .then(() => settled)
      .then(() => returning)
      .then(() => initWorkspaceMemory())
      .finally(() => {
        // El código del resto de ventanas, cuando nadie lo note.
        preloadPanels();
        requestAnimationFrame(() => {
          delete document.documentElement.dataset['restoring'];
        });
      });
    registerDefaultCommands();
    // Acciones del flujo (menús Audio y Mezcla, y la paleta): afinar al tema,
    // cuadrar al proyecto, voz por encima del beat y master a -14 LUFS.
    registerTuneFlow();
    registerMatchFlow();
    void loadRecentPicks();
    // Los recientes se piden una vez al arrancar; a partir de ahí los refresca
    // cada abrir/guardar (la lista la mantiene el main).
    void refreshRecents();
    // Recuperación: primero mirar si quedó un autosave pendiente, y solo
    // después arrancar el bucle (que no escribe hasta que algo cambie).
    // Diario de una toma que la app no cerró: si queda uno, se ofrece.
    const recordingChecked = checkRecordingRecovery();
    const started = checkRecovery().then(async (found) => {
      // Tras cambiar de idioma: si no había un cartel de Recuperar sin
      // resolver, el pendiente que haya es el autoguardado de este mismo
      // proyecto, que vuelve ahora entero — no se ofrece (04-H12).
      const handoff = alive ? localeHandoff : null;
      if (handoff) localeHandoff = null;
      let offer = found;
      if (handoff && offer && !handoff.recoveryPending) {
        settleRecoveryOffer();
        offer = null;
      }
      if (alive && offer) setRecovery(offer);
      initAutosave();
      // El proyecto vuelve tal cual estaba, sin pasar por la decisión de
      // arranque ni por la pantalla de inicio.
      if (handoff && restoreLocaleHandoff(handoff)) return;
      // Reabrir el último proyecto va DESPUÉS de mirar las recuperaciones, y
      // solo si no hay ninguna: nunca compite con el cartel de Recuperar.
      await recordingChecked;
      if (!alive) return;
      const settings = await window.orbit?.settings.get().catch(() => undefined);
      if (!settings || !alive) return;
      const recents = await window.orbit?.project.recent().catch(() => []) ?? [];
      // Doble clic en un `.orbit` con la app cerrada: ese archivo manda sobre
      // el ajuste de arranque (no sobre un cartel de Recuperar).
      const launchPath = await window.orbit?.project.takeLaunchPath().catch(() => null) ?? null;
      if (!alive) return;
      const recoveryPending = offer !== null || useTakeRecovery.getState().offer !== null;
      // Tras cambiar de idioma se vuelve al proyecto que estaba abierto, sea
      // cual sea el ajuste de arranque (ver `i18n/locale.ts`).
      const reopen = localeReopen;
      localeReopen = null;
      const decision = reopen && !recoveryPending
        ? ({ kind: 'open', path: reopen } as const)
        : decideStartup({
            setting: parseStartupSetting(settings[STARTUP_PROJECT_KEY]),
            recents,
            recoveryPending,
            launchPath,
          });
      if (!alive) return;
      if (decision.kind === 'open') await openRecentProject(decision.path);
      else if (decision.kind === 'missing') {
        toast({ text: missingProjectNotice(decision.name), kind: 'warning', dedupeKey: 'startup-missing' });
      }
      // Pantalla de inicio: solo arrancando vacío (ni con el último proyecto
      // reabierto ni encima del cartel de Recuperar), y cuando el escritorio
      // ya está restaurado.
      const show = shouldShowStart({
        decision: decision.kind,
        enabled: parseStartScreenSetting(settings[START_SCREEN_KEY]),
        projectIsEmpty: isProjectEmpty(store.project),
      });
      if (!show) return;
      await workspaceReady.catch(() => undefined);
      if (!alive || !isProjectEmpty(store.project)) return;
      showStartScreen();
    });
    // El logo se va cuando ya está lo que se va a ver: el escritorio, el tema y
    // el proyecto (o la pantalla de inicio). A un proyecto que tarda se le
    // espera un segundo; después entra la app y él llega cuando pueda.
    void Promise.allSettled([workspaceReady, themeReady])
      .then(() => Promise.race([started, new Promise((resolve) => setTimeout(resolve, 1000))]))
      .finally(() => requestAnimationFrame(dismissBootLogo));
    // Aviso de versión nueva: sin red desde aquí (CSP), la consulta la hace
    // el main y esto solo decide si toca preguntarle y si toca enseñar el
    // cartel. Silencioso si no hay nada nuevo, si está apagado en Ajustes, o
    // si no hay red — no hay nada que reintentar en caliente en este efecto.
    void initUpdateCheck();
    // Botones de la barra de título: en Windows, los de Windows a la derecha
    // salvo que el usuario haya elegido otra cosa en Ajustes (ver
    // `resolveWindowButtons`).
    void window.orbit?.settings
      .get()
      .then((settings) => {
        if (alive) {
          useUiStore.setState({
            trafficLights: resolveWindowButtons(settings, navigator.platform) === 'mac',
          });
        }
      })
      .catch(() => undefined);
    /*
     * "Guardar y salir" del diálogo de cierre. El main no sabe serializar el
     * proyecto, así que solo pide: aquí se guarda y, si el guardado salió
     * bien (markClean deja el flag a false), se vuelve a cerrar — esta vez sin
     * nada que preguntar. El runner es single-flight: los eventos repetidos
     * del main no encolan otro guardado. Si el usuario cancela el "guardar
     * como", seguimos sucios, se avisa al main y la ventana se queda donde
     * está, que es lo correcto.
     */
    const offSaveAndClose = window.orbit?.app.onSaveAndClose(
      createSaveAndCloseRunner({
        dirty: isDirty,
        save: () => saveProject(),
        flushClean: () => window.orbit?.app.setDirty(false) ?? Promise.resolve(false),
        close: () => window.orbit?.window.close() ?? Promise.resolve(),
        cancel: () => window.orbit?.app.cancelSaveAndClose() ?? Promise.resolve(),
      }),
    );
    // El AudioContext necesita un gesto: el primer pointerdown lo despierta.
    const wake = () => {
      ensureAudioReady();
      window.removeEventListener('pointerdown', wake);
    };
    window.addEventListener('pointerdown', wake);
    // Cerrar la ventana justo después de mover una ventana interna o un panel
    // perdía el cambio (los guardados esperan 400–700 ms). Al irse la página se
    // vacía lo pendiente por el canal SÍNCRONO: uno asíncrono podría no llegar.
    const flushOnLeave = () => {
      const write = (patch: Record<string, unknown>) => {
        window.orbit?.settings.setSync(patch);
      };
      flushWorkspaceMemory(write);
      flushPendingPanelWidths(write);
      flushPendingViewPrefs(write);
    };
    window.addEventListener('pagehide', flushOnLeave);
    return () => {
      alive = false;
      offSaveAndClose?.();
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('pagehide', flushOnLeave);
    };
  }, []);

  // Doble clic en un `.orbit` con Orbit ya abierto: se abre aquí, pasando por
  // la guardia de cambios sin guardar de `openRecentProject`.
  useEffect(() => window.orbit?.project.onOpenRequest((path) => void openRecentProject(path)), []);

  // La toma ofrecida ya está en el proyecto (p. ej. tras Recuperar el
  // autoguardado): el cartel sobra. Lo vigila su propio módulo, solo mientras
  // hay oferta.
  useEffect(() => watchOfferInProject(), []);

  return (
    <ErrorBoundary name="Orbit Studio" fallback={(view) => <AppCrash {...view} />}>
      <AppShell />
    </ErrorBoundary>
  );
}

/** Lo que se ve. Cada pieza lleva su barrera: aquí solo falla lo de este componente. */
function AppShell() {
  const trafficLights = useUiStore((s) => s.trafficLights);
  const browserOpen = useUiStore((s) => s.browserOpen);
  const claudePanelOpen = useUiStore((s) => s.claudePanelOpen);
  const compact = useUiStore((s) => s.compact);
  const aboutOpen = useUiStore((s) => s.aboutOpen);
  const shortcutsOpen = useUiStore((s) => s.shortcutsOpen);
  const projectPath = useProjectFile((s) => s.path);
  const projectRecovered = useProjectFile((s) => s.recovered);
  const dirty = useAutosave((s) => s.dirty);
  // Solo el título: suscribirse al proyecto entero repintaba todo el shell
  // (Browser y ventanas incluidos) con cada comando (auditoría 04-H1).
  const projectTitle = useSyncExternalStore(store.subscribe, readProjectTitle);
  const bounceBusy = useBounceStore((s) => s.busy);
  const recovery = useRecoveryOffer((s) => s.offer);
  const recoveryError = useAutosave((s) => s.error);
  const takeOffer = useTakeRecovery((s) => s.offer);
  const takeBusy = useTakeRecovery((s) => s.busy);
  const takeError = useTakeRecovery((s) => s.error);
  // Los avisos de archivo, autosave, consolidar, las recuperaciones de
  // grabación y del Editor de audio y el error del grabador van por la cola de
  // avisos (OverlayHosts; ver el efecto de `bridgeStoreNotice` más arriba):
  // aquí solo queda el «consolidando…», que bloquea el hilo.
  const fileNotice = bounceBusy;
  const updateAvailable = useUpdateCheck((s) => s.available);
  const updateRelease = useUpdateCheck((s) => s.release);

  /*
   * Título de la ventana: el nombre del proyecto manda, y el punto delante dice
   * que hay cambios sin guardar. Antes ponía "Orbit Studio" y nada más, así que
   * con dos proyectos abiertos en dos ventanas no se sabía cuál era cuál.
   */
  const windowTitle = projectWindowTitle({
    title: projectTitle,
    path: projectPath,
    recovered: projectRecovered,
    dirty,
  });

  return (
    <div className={`app-shell${compact ? ' compact' : ''}`}>
      {/* Cerrar, aquí, es cerrar Orbit: sin su barra, la ventana no tiene otra ×. */}
      <ErrorBoundary name={tr('Barra de título', 'Title bar')} place="bar" onClose={() => void window.orbit?.window.close()}>
        <TitleBar trafficLights={trafficLights} title={windowTitle} />
      </ErrorBoundary>
      <div className="toolbar">
        <ErrorBoundary name={tr('Menús', 'Menus')} place="bar">
          <MenuBar />
        </ErrorBoundary>
        <ErrorBoundary name={tr('Transporte', 'Transport')} place="bar">
          <Transport />
        </ErrorBoundary>
      </div>
      <ErrorBoundary name={tr('Barra de editores', 'Editor bar')} place="bar">
        <StudioNavigation />
      </ErrorBoundary>
      <div className="app-columns">
        {/* En modo compacto los paneles no se montan pero conservan su flag:
            al salir del modo vuelven solos tal y como estaban. */}
        {browserOpen && !compact && (
          <aside className="sidebar">
            <div className="sidebar-header" title={PANEL_NAMES.browser.purpose}>{PANEL_NAMES.browser.name}</div>
            <ErrorBoundary name={PANEL_NAMES.browser.name} place="panel">
              <Browser />
            </ErrorBoundary>
            <PanelSplitter side="browser" />
          </aside>
        )}
        <ErrorBoundary name={tr('Escritorio', 'Workspace')} place="panel">
          <Workspace />
        </ErrorBoundary>
        <ErrorBoundary name={tr('Ventanas de efecto', 'Effect windows')} place="panel">
          <PluginWindows />
        </ErrorBoundary>
        {claudePanelOpen && !compact && (
          <aside className="claude-panel">
            <div className="sidebar-header sidebar-header--with-action">
              <span>Claude</span>
              <button
                className="sidebar-header__close"
                title={tr(
                  'Ocultar el panel de Claude (se vuelve a abrir con el botón Claude de la barra)',
                  'Hide the Claude panel (the Claude button in the toolbar brings it back)',
                )}
                aria-label={tr('Ocultar el panel de Claude', 'Hide the Claude panel')}
                onClick={() => useUiStore.setState({ claudePanelOpen: false })}
              >
                <IconClose size={12} />
              </button>
            </div>
            <ErrorBoundary name="Claude" place="panel">
              <ClaudePanel />
            </ErrorBoundary>
            <PanelSplitter side="claude" />
          </aside>
        )}
      </div>
      <ErrorBoundary name={tr('Buscar acciones', 'Search actions')} place="loose" onClose={() => usePaletteStore.getState().closePalette()}>
        <CommandPalette />
      </ErrorBoundary>
      <ErrorBoundary name={tr('Cable de ruteo', 'Routing cable')} place="loose">
        <RouteCableOverlay />
      </ErrorBoundary>
      {/* Único host de `askName()`: los módulos que no son React piden un
          nombre por promesa y este diálogo lo pinta (top layer del <dialog>). */}
      <ErrorBoundary name={tr('Pedir un nombre', 'Ask for a name')} place="loose" onClose={() => useNameDialogStore.getState().cancel()}>
        <NameDialogHost />
      </ErrorBoundary>
      <OverlayHosts />
      <ErrorBoundary name={tr('Escucharme en vivo', 'Hear myself live')} place="loose">
        <MonitorPanelHost />
      </ErrorBoundary>
      <ErrorBoundary name={tr('Pantalla de inicio', 'Start screen')} place="loose" onClose={closeStartScreen}>
        <StartDialogHost />
      </ErrorBoundary>
      {aboutOpen && (
        <ErrorBoundary name={tr('Acerca de', 'About')} place="loose" onClose={() => useUiStore.setState({ aboutOpen: false })}>
          <AboutDialog />
        </ErrorBoundary>
      )}
      {shortcutsOpen && (
        <ErrorBoundary name={tr('Atajos', 'Shortcuts')} place="loose" onClose={() => useUiStore.setState({ shortcutsOpen: false })}>
          <ShortcutsDialog />
        </ErrorBoundary>
      )}
      {/*
        Cartel discreto de versión nueva. Esquina inferior derecha: arriba
        tapaba Ajustes, Guía y Buscar de la barra de navegación (la cuenta de
        antes dejaba fuera la fila del menú). Abajo convive con el
        `app-notice`, que va centrado, y deja libre el asa de redimensionar.
        `.popup` da la superficie/blur del tema; el resto son solo medidas —
        el color sale todo de variables del tema.
      */}
      {updateAvailable && updateRelease && (
        <div
          className="popup"
          role="status"
          style={{
            position: 'fixed',
            bottom: 14,
            right: 14,
            zIndex: 'var(--z-banner)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            fontSize: 12,
            color: 'var(--text)',
          }}
        >
          <span>{tr(`Hay una versión nueva: v${updateRelease.version}`, `A new version is out: v${updateRelease.version}`)}</span>
          <a href={updateRelease.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-ink)' }}>
            {tr('Ver la release', 'See the release')}
          </a>
          <button
            onClick={dismissUpdate}
            title={tr('Cerrar', 'Close')}
            aria-label={tr('Cerrar el aviso de versión nueva', 'Close the new version notice')}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-dim)',
              cursor: 'pointer',
              fontSize: 14,
              lineHeight: 1,
              padding: 0,
            }}
          >
            ×
          </button>
        </div>
      )}
      {/* Consolidar bloquea el hilo mientras renderiza: el aviso manda. */}
      {fileNotice && (
        <div className="app-notice popup" role="status" style={{ maxWidth: 'min(680px, calc(100vw / var(--ui-scale, 1) - 32px))', width: 'max-content', overflowWrap: 'anywhere' }}>
          {fileNotice}
        </div>
      )}
      {/*
        Las dos recuperaciones (autoguardado y toma interrumpida) conviven en
        el caso típico —la app murió grabando después de un autoguardado— y
        eran dos tarjetas fijas en el MISMO sitio: la segunda tapaba la primera
        (auditoría 04-H5). Ahora es una sola tarjeta con una fila por oferta,
        cada una con su `role` para que un lector de pantalla la anuncie.
      */}
      {(recovery || takeOffer) && (
        <div className="app-recovery popup" style={RECOVERY_STACK}>
          {recovery && (
            <div
              role="alertdialog"
              aria-label={tr('Recuperar el trabajo sin guardar', 'Recover unsaved work')}
              style={RECOVERY_ROW}
            >
              <span className="recovery-text">
                {recoveryError ??
                  tr(
                    `Hay trabajo sin guardar de la sesión anterior (${formatWhen(recovery.mtimeMs)}).`,
                    `There is unsaved work from the previous session (${formatWhen(recovery.mtimeMs)}).`,
                  )}
              </span>
              <button
                className="recovery-btn primary"
                onClick={() => {
                  // Si el autosave está a medias (que es justo el caso para el que
                  // existe), el cartel se queda con el motivo en vez de irse sin
                  // haber hecho nada.
                  // applyRecovery puede preguntar antes (diálogo propio) y entonces
                  // devuelve una promesa: el cartel solo se va si de verdad se
                  // recuperó, no si el usuario canceló.
                  void Promise.resolve(applyRecovery(recovery)).then((ok) => {
                    if (ok) setRecovery(null);
                  });
                }}
              >
                {tr('Recuperar', 'Recover')}
              </button>
              <button
                className="recovery-btn"
                onClick={() => {
                  discardRecovery();
                  setRecovery(null);
                  // Descartado lo de la sesión anterior, se arranca como si no
                  // hubiera habido nada: la pantalla de inicio, si está encendida
                  // (y si no queda el cartel de la toma interrumpida).
                  showStartAfterDiscard(false);
                }}
              >
                {tr('Descartar', 'Discard')}
              </button>
            </div>
          )}
          {takeOffer && (() => {
            const duration = formatTakeDuration(takeOffer.frames, takeOffer.sampleRate);
            return (
              <div
                role="alertdialog"
                aria-label={tr('Recuperar la toma interrumpida', 'Recover the interrupted take')}
                style={RECOVERY_ROW}
              >
                <span className="recovery-text">
                  {takeError ??
                    tr(
                      `Quedó sin guardar una toma de «${takeOffer.title}» (${duration}, ${formatWhen(takeOffer.startedAt)}): la app se cerró mientras se grababa.`,
                      `A take of “${takeOffer.title}” was left unsaved (${duration}, ${formatWhen(takeOffer.startedAt)}): the app closed while recording.`,
                    )}
                </span>
                <button
                  className="recovery-btn primary"
                  disabled={takeBusy}
                  onClick={() => void recoverInterruptedTake()}
                >
                  {takeBusy ? tr('Recuperando…', 'Recovering…') : tr('Recuperar', 'Recover')}
                </button>
                <button
                  className="recovery-btn"
                  disabled={takeBusy}
                  onClick={() => {
                    // Igual que Descartar del autosave: sin nada más que recuperar,
                    // la pantalla de inicio.
                    const autosavePending = recovery !== null;
                    void discardInterruptedTake().then(() => showStartAfterDiscard(autosavePending));
                  }}
                >
                  {tr('Descartar', 'Discard')}
                </button>
              </div>
            );
          })()}
        </div>
      )}
    </div>
  );
}
