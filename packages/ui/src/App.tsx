import { useEffect, useState } from 'react';
import './theme/base.css';
import './theme/tokens.css';
import { TitleBar } from './shell/TitleBar';
import { MenuBar } from './shell/MenuBar';
import { AboutDialog } from './shell/AboutDialog';
import { NameDialogHost } from './shell/NameDialog';
import { StartDialogHost } from './shell/StartDialog';
import {
  START_SCREEN_KEY,
  START_WAITING_DESKTOP,
  isProjectEmpty,
  openStartScreen,
  parseStartScreenSetting,
  shouldShowStart,
} from './shell/start-flow';
import { OverlayHosts } from './shell/OverlayHosts';
import { PanelSplitter } from './shell/PanelSplitter';
import { ShortcutsDialog } from './shell/ShortcutsDialog';
import { Transport } from './shell/Transport';
import { Workspace } from './shell/Workspace';
import { StudioNavigation } from './shell/StudioNavigation';
import { PANEL_NAMES } from './shell/window-catalog';
import { RouteCableOverlay } from './shell/RouteCableOverlay';
import { Browser } from './browser';
import { ClaudePanel } from './claude/ClaudePanel';
import { IconClose } from './icons';
import { applyTheme, loadThemeFromSettings } from './theme/theme';
import { useShortcuts } from './hooks/useShortcuts';
import { ensureAudioReady } from './state/app';
import {
  applyRecovery,
  checkRecovery,
  discardRecovery,
  initAutosave,
  isDirty,
  useAutosave,
  type RecoveryOffer,
} from './state/autosave';
import { initPresence } from './collab/presence';
import { restoreDetached } from './state/detached';
import { flushWorkspaceMemory, initWorkspaceMemory, whenWindowSettled } from './state/workspace-memory';
import { flushPendingPanelWidths, loadPanelWidths } from './state/panel-widths';
import {
  STARTUP_PROJECT_KEY,
  decideStartup,
  missingProjectNotice,
  parseStartupSetting,
  resolveWindowButtons,
} from './state/startup-project';
import { initClaudeBridge } from './state/claude';
import { initLiveInput } from './state/live-input';
import { initPlugins } from './state/plugins';
import { CommandPalette, loadRecentCommands } from './palette';
import { applyPresetUnfocused, registerDefaultCommands } from './palette/default-commands';
import { registerTuneFlow } from './state/flow-tune';
import { registerMatchFlow } from './state/flow-match';
import { toast } from './state/toasts';
import { store } from './state/app';
import { openRecentProject, refreshRecents, saveProject, useProjectFile } from './state/project-file';
import { createSaveAndCloseRunner } from './state/save-and-close';
import { useBounceStore } from './state/bounce';
import { dismissCaptureRecovery, useTrackCapture } from './state/track-capture';
import { dismissRecorderError, dismissRecorderNotice, dismissRecorderRecovery, useRecorderStore } from './state/recorder';
import { checkRecordingRecovery, discardInterruptedTake, recoverInterruptedTake, useTakeRecovery } from './state/recording-recovery';
import { dismissAudioEditRecovery, useAudioEditStore } from './editors/audio/audio-edit-actions';
import { useProject } from './state/useProject';
import { useUiStore } from './state/ui';
import { dismissUpdate, initUpdateCheck, useUpdateCheck } from './state/update-check';
// Capa de diseño nativo: se importa al final para que sus reglas ganen sobre
// los CSS de cada componente (todas viven bajo data-style='soft').
import './theme/native.css';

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

export function App() {
  const trafficLights = useUiStore((s) => s.trafficLights);
  const browserOpen = useUiStore((s) => s.browserOpen);
  const claudePanelOpen = useUiStore((s) => s.claudePanelOpen);
  const compact = useUiStore((s) => s.compact);
  const aboutOpen = useUiStore((s) => s.aboutOpen);
  const shortcutsOpen = useUiStore((s) => s.shortcutsOpen);
  const projectPath = useProjectFile((s) => s.path);
  const dirty = useAutosave((s) => s.dirty);
  const project = useProject();
  const bounceBusy = useBounceStore((s) => s.busy);
  const [recovery, setRecovery] = useState<RecoveryOffer | null>(null);
  const recoveryError = useAutosave((s) => s.error);
  const captureRecovery = useTrackCapture((s) => s.recoveryNotice);
  const recorderRecovery = useRecorderStore((s) => s.recoveryNotice);
  const recorderNotice = useRecorderStore((s) => s.notice);
  const recorderError = useRecorderStore((s) => s.error);
  const takeOffer = useTakeRecovery((s) => s.offer);
  const takeBusy = useTakeRecovery((s) => s.busy);
  const takeError = useTakeRecovery((s) => s.error);
  const audioEditRecovery = useAudioEditStore((s) => s.recoveryNotice);
  // Los avisos de archivo, autosave y consolidar ya van por la cola de avisos
  // (OverlayHosts): aquí solo queda el «consolidando…», que bloquea el hilo.
  const fileNotice = bounceBusy;
  const updateAvailable = useUpdateCheck((s) => s.available);
  const updateRelease = useUpdateCheck((s) => s.release);

  useShortcuts();

  useEffect(() => {
    let alive = true;
    initClaudeBridge();
    initPresence();
    initLiveInput();
    void initPlugins();
    // El escritorio vuelve a montarse como lo dejaste y, encima, los editores
    // que vivían en su propia ventana salen otra vez fuera (y en el monitor
    // donde estaban: el sitio lo recuerda el main). En ese orden: los
    // desacoplados mandan sobre la disposición interna.
    // Los anchos de los paneles se aplican ANTES de restaurar el escritorio:
    // `workspaceArea()` mide el panel vivo (o cae al token `--sidebar-width` /
    // `--assistant-width`), así que con los valores de fábrica mediría un área
    // que no es la que se va a ver y recortaría las ventanas de más.
    // Y nada se mide hasta que el main haya dejado la ventana con su geometría
    // de arranque (maximizada, o a su tamaño): medir la de 1440×900 recién
    // creada restauraba el escritorio encogido y lo volvía a guardar así.
    // Mientras tanto las ventanas internas no animan su entrada: en una
    // ventana aún oculta la animación podía quedarse a medias (cajas
    // translúcidas «a medio pintar» al reabrir).
    document.documentElement.dataset['restoring'] = '';
    // La pantalla de inicio espera a que el escritorio esté restaurado: deja
    // DETRÁS una sola ventana principal, y no puede pisarla la memoria.
    const workspaceReady = loadPanelWidths()
      .then(() => whenWindowSettled())
      .then(() => initWorkspaceMemory())
      .finally(() => {
        restoreDetached();
        requestAnimationFrame(() => {
          delete document.documentElement.dataset['restoring'];
        });
      });
    registerDefaultCommands();
    // Acciones del flujo (menús Audio y Mezcla, y la paleta): afinar al tema,
    // cuadrar al proyecto, voz por encima del beat y master a -14 LUFS.
    registerTuneFlow();
    registerMatchFlow();
    // Puente para quien aún escribe `useBounceStore.notice` a mano (el aviso
    // de AutomationEditor): sale por la cola como los demás.
    const offLegacyNotice = useBounceStore.subscribe((state, prev) => {
      if (state.notice && state.notice !== prev.notice) {
        toast({ text: state.notice, kind: 'info', dedupeKey: 'legacy-bounce-notice' });
      }
    });
    void loadRecentCommands();
    // Los recientes se piden una vez al arrancar; a partir de ahí los refresca
    // cada abrir/guardar (la lista la mantiene el main).
    void refreshRecents();
    // Recuperación: primero mirar si quedó un autosave pendiente, y solo
    // después arrancar el bucle (que no escribe hasta que algo cambie).
    // Diario de una toma que la app no cerró: si queda uno, se ofrece.
    const recordingChecked = checkRecordingRecovery();
    void checkRecovery().then(async (offer) => {
      if (alive && offer) setRecovery(offer);
      initAutosave();
      // Reabrir el último proyecto va DESPUÉS de mirar las recuperaciones, y
      // solo si no hay ninguna: nunca compite con el cartel de Recuperar.
      await recordingChecked;
      if (!alive) return;
      const settings = await window.orbit?.settings.get().catch(() => undefined);
      if (!settings || !alive) return;
      const recents = await window.orbit?.project.recent().catch(() => []) ?? [];
      const decision = decideStartup({
        setting: parseStartupSetting(settings[STARTUP_PROJECT_KEY]),
        recents,
        recoveryPending: offer !== null || useTakeRecovery.getState().offer !== null,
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
    // Aviso de versión nueva: sin red desde aquí (CSP), la consulta la hace
    // el main y esto solo decide si toca preguntarle y si toca enseñar el
    // cartel. Silencioso si no hay nada nuevo, si está apagado en Ajustes, o
    // si no hay red — no hay nada que reintentar en caliente en este efecto.
    void initUpdateCheck();
    loadThemeFromSettings().catch(() => {
      void applyTheme('dark');
    });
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
    };
    window.addEventListener('pagehide', flushOnLeave);
    return () => {
      alive = false;
      offLegacyNotice();
      offSaveAndClose?.();
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('pagehide', flushOnLeave);
    };
  }, []);

  /*
   * Título de la ventana: el nombre del proyecto manda, y el punto delante dice
   * que hay cambios sin guardar. Antes ponía "Orbit Studio" y nada más, así que
   * con dos proyectos abiertos en dos ventanas no se sabía cuál era cuál.
   */
  const projectName = project.meta.title || (projectPath ? projectPath.split(/[/\\]/).pop() : '') || 'Sin título';
  const windowTitle = `${dirty ? '● ' : ''}${projectName} — Orbit Studio`;

  return (
    <div className={`app-shell${compact ? ' compact' : ''}`}>
      <TitleBar trafficLights={trafficLights} title={windowTitle} />
      <div className="toolbar">
        <MenuBar />
        <Transport />
      </div>
      <StudioNavigation />
      <div className="app-columns">
        {/* En modo compacto los paneles no se montan pero conservan su flag:
            al salir del modo vuelven solos tal y como estaban. */}
        {browserOpen && !compact && (
          <aside className="sidebar">
            <div className="sidebar-header" title={PANEL_NAMES.browser.purpose}>{PANEL_NAMES.browser.name}</div>
            <Browser />
            <PanelSplitter side="browser" />
          </aside>
        )}
        <Workspace />
        {claudePanelOpen && !compact && (
          <aside className="claude-panel">
            <div className="sidebar-header sidebar-header--with-action">
              <span>Claude</span>
              <button
                className="sidebar-header__close"
                title="Ocultar el panel de Claude (se vuelve a abrir con el botón Claude de la barra)"
                aria-label="Ocultar el panel de Claude"
                onClick={() => useUiStore.setState({ claudePanelOpen: false })}
              >
                <IconClose size={12} />
              </button>
            </div>
            <ClaudePanel />
            <PanelSplitter side="claude" />
          </aside>
        )}
      </div>
      <CommandPalette />
      <RouteCableOverlay />
      {/* Único host de `askName()`: los módulos que no son React piden un
          nombre por promesa y este diálogo lo pinta (top layer del <dialog>). */}
      <NameDialogHost />
      <OverlayHosts />
      <StartDialogHost />
      {aboutOpen && <AboutDialog />}
      {shortcutsOpen && <ShortcutsDialog />}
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
          style={{
            position: 'fixed',
            bottom: 14,
            right: 14,
            zIndex: 1001,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '8px 12px',
            fontSize: 12,
            color: 'var(--text)',
          }}
        >
          <span>Hay una versión nueva: v{updateRelease.version}</span>
          <a href={updateRelease.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent)' }}>
            Ver la release
          </a>
          <button
            onClick={dismissUpdate}
            title="Cerrar"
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
      {(fileNotice ?? captureRecovery ?? recorderError ?? recorderNotice ?? recorderRecovery ?? audioEditRecovery) && (
        <div className="app-notice popup" role="status" style={{ maxWidth: 'min(680px, calc(100vw / var(--ui-scale, 1) - 32px))', width: 'max-content', overflowWrap: 'anywhere' }}>
          {fileNotice ?? captureRecovery ?? recorderError ?? recorderNotice ?? recorderRecovery ?? audioEditRecovery}
          {!fileNotice && captureRecovery && (
            <button className="tbtn" style={{ marginLeft: 8, pointerEvents: 'auto' }} onClick={dismissCaptureRecovery} aria-label="Cerrar aviso de captura">
              Entendido
            </button>
          )}
          {!fileNotice && !captureRecovery && recorderError && (
            <button className="tbtn" style={{ marginLeft: 8, pointerEvents: 'auto' }} onClick={dismissRecorderError} aria-label="Cerrar error de grabación">
              Entendido
            </button>
          )}
          {!fileNotice && !captureRecovery && !recorderError && recorderNotice && (
            <button className="tbtn" style={{ marginLeft: 8, pointerEvents: 'auto' }} onClick={dismissRecorderNotice} aria-label="Cerrar aviso de la toma">
              Entendido
            </button>
          )}
          {!fileNotice && !captureRecovery && !recorderError && !recorderNotice && recorderRecovery && (
            <button className="tbtn" style={{ marginLeft: 8, pointerEvents: 'auto' }} onClick={dismissRecorderRecovery} aria-label="Cerrar aviso de grabación">
              Entendido
            </button>
          )}
          {!fileNotice && !captureRecovery && !recorderError && !recorderNotice && !recorderRecovery && audioEditRecovery && (
            <button className="tbtn" style={{ marginLeft: 8, pointerEvents: 'auto' }} onClick={dismissAudioEditRecovery} aria-label="Cerrar aviso de edición de audio">
              Entendido
            </button>
          )}
        </div>
      )}
      {recovery && (
        <div className="app-recovery popup">
          <span className="recovery-text">
            {recoveryError ??
              `Hay trabajo sin guardar de la sesión anterior (${new Date(
                recovery.mtimeMs,
              ).toLocaleString()}).`}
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
            Recuperar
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
            Descartar
          </button>
        </div>
      )}
      {takeOffer && (() => {
        const seconds = Math.max(0, takeOffer.frames / Math.max(1, takeOffer.sampleRate));
        const duration = `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
        return (
          <div className="app-recovery popup">
            <span className="recovery-text">
              {takeError ??
                `Se cerró la app durante una toma de «${takeOffer.title}» (${duration}).`}
            </span>
            <button
              className="recovery-btn primary"
              disabled={takeBusy}
              onClick={() => void recoverInterruptedTake()}
            >
              {takeBusy ? 'Recuperando…' : 'Recuperar'}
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
              Descartar
            </button>
          </div>
        );
      })()}
    </div>
  );
}
