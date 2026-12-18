/**
 * Puente Claude en el renderer: recibe tool calls del main (window.orbit.claude),
 * las ejecuta con el ToolExecutor contra el ProjectStore vivo (origin 'claude',
 * un paso de undo por tool) y publica la actividad para el panel lateral.
 */

import { create } from 'zustand';
import {
  ToolExecutor,
  createSerialQueue,
  type GeneratePackFn,
  type LibraryFn,
  type LibrarySound,
  type RenderFn,
  type SaveFileFn,
} from '@orbit/claude-bridge';
import { renderProject } from '@orbit/engine';
import { loadManifest, type SoundEntry } from '@orbit/sound-library';
import { addSamplerChannels } from '../browser/sound-actions';
import { generatePack, packEntries, readPackEntries } from '../browser/pack-generator';
import { store } from './app';
import { composerHost } from './composer';
import { claudeTuneHost } from './flow-tune';
import { collectPluginSources, collectSamples } from '../export/render-inputs';
import { canUseRenderWorker, renderProjectInWorker, type RenderLane } from '../export/render-in-worker';

/**
 * Carril del worker para los renders de Claude (`render`, `analyze_mix`,
 * `advise_mix`) y los packs que genera.
 *
 * No es `default`: ese lo usa la medida de loudness de Exportar y se cancela
 * tirando el worker cuando el panel se cierra o el proyecto cambia, y se
 * llevaría por delante el render de Claude a medio camino. `bounce` no lo
 * cancela nadie (solo muere por error o por su watchdog), así que un render de
 * Claude como mucho espera en cola a un Consolidar. Lo propio sería un carril
 * `claude` en `render-in-worker.ts`; mientras no exista, este.
 */
export const CLAUDE_RENDER_LANE: RenderLane = 'bounce';

/** El render de las tools de Claude, en el worker; sin worker (tests), directo. */
export const renderForClaude: RenderFn = (compiled, opts) =>
  canUseRenderWorker()
    ? renderProjectInWorker(compiled, opts, CLAUDE_RENDER_LANE)
    : Promise.resolve(renderProject(compiled, opts));

export interface ClaudeActivityEntry {
  id: number;
  tool: string;
  /** Primera línea del resultado, o el mensaje de error. */
  summary: string;
  ok: boolean;
  running: boolean;
  /** Momento de inicio (epoch ms). */
  at: number;
}

interface ClaudeState {
  /** Hay un cliente MCP (Claude Code) conectado al host WS. */
  connected: boolean;
  /** Puente disponible (estamos dentro de Electron). */
  available: boolean;
  entries: ClaudeActivityEntry[];
  /**
   * Petición escrita en el panel: viaja adjunta a la SIGUIENTE get_project
   * que haga Claude (MCP no permite empujarle mensajes) y se consume ahí.
   */
  pendingRequest: string | null;
}

export const useClaudeStore = create<ClaudeState>(() => ({
  connected: false,
  available: typeof window !== 'undefined' && !!window.orbit?.claude,
  entries: [],
  pendingRequest: null,
}));

/** Deja una petición para Claude (o la limpia con null). */
export function setClaudeRequest(request: string | null): void {
  useClaudeStore.setState({ pendingRequest: request && request.trim() !== '' ? request.trim() : null });
}

const MAX_ENTRIES = 200;
let nextEntryId = 1;

function pushEntry(entry: ClaudeActivityEntry): void {
  useClaudeStore.setState((s) => ({
    entries: [...s.entries.slice(-(MAX_ENTRIES - 1)), entry],
  }));
}

function updateEntry(id: number, patch: Partial<ClaudeActivityEntry>): void {
  useClaudeStore.setState((s) => ({
    entries: s.entries.map((e) => (e.id === id ? { ...e, ...patch } : e)),
  }));
}

function firstLine(text: string): string {
  const line = text.split('\n', 1)[0] ?? '';
  return line.length > 160 ? `${line.slice(0, 157)}…` : line;
}

/** Lo que la librería de Claude necesita de `window.orbit`. */
export type ClaudeLibraryApi = Pick<OrbitApi, 'library' | 'pack'>;

/**
 * Librería para las tools `list_library` / `load_sample`: el pack de fábrica
 * más los generados, con las MISMAS entradas que ve el browser — los ids y
 * las rutas de un pack van prefijados por `packEntries`, que es de donde sabe
 * `loadIntoEngine` por dónde leer el WAV.
 *
 * Leer la librería es IPC: el manifest de fábrica, la carpeta de packs y el
 * manifest de CADA pack generado, validados uno a uno. `load_sample` llama a
 * `list()` para resolver los nombres y luego a `load(ids)`, que volvía a leerlo
 * todo para reencontrar entradas que ya tenía. Ahora `load` usa lo que leyó el
 * `list()` de la misma llamada (las tools van de una en una) y solo relee si
 * le piden un id que no estaba. ENTRE llamadas no se cachea (cada `list()`
 * vuelve a leer): borrar un pack desde el browser no avisa a nadie todavía, y
 * una lista vieja ofrecería sonidos cuyo WAV ya no existe.
 */
export function makeClaudeLibrary(
  api: ClaudeLibraryApi,
  addChannels: typeof addSamplerChannels = addSamplerChannels,
): LibraryFn {
  let lastRead = new Map<string, SoundEntry>();

  const read = async (): Promise<{ entry: SoundEntry; pack: string }[]> => {
    const entries: { entry: SoundEntry; pack: string }[] = [];
    const factoryJson = await api.library.manifest().catch(() => null);
    if (factoryJson !== null) {
      try {
        const manifest = loadManifest(factoryJson);
        for (const entry of manifest.entries) entries.push({ entry, pack: manifest.pack });
      } catch {
        // manifest a medias: igual que el browser, mejor no enseñarlo que romper
      }
    }
    for (const raw of await api.pack.list().catch(() => [])) {
      try {
        const manifest = loadManifest(raw.manifest);
        for (const entry of packEntries(raw.slug, manifest)) entries.push({ entry, pack: manifest.pack });
      } catch {
        // ídem
      }
    }
    lastRead = new Map(entries.map(({ entry }) => [entry.id, entry]));
    return entries;
  };

  return {
    async list(): Promise<LibrarySound[]> {
      return (await read()).map(({ entry, pack }) => ({
        id: entry.id,
        name: entry.name,
        pack,
        category: entry.category,
        ...(entry.subcategory !== undefined ? { subcategory: entry.subcategory } : {}),
        tags: entry.tags,
        durationSec: entry.durationSec,
        ...(entry.bpm !== undefined ? { bpm: entry.bpm } : {}),
        ...(entry.keyRoot !== undefined ? { keyRoot: entry.keyRoot } : {}),
      }));
    },

    async load(ids, opts): Promise<{ id: string; name: string }[]> {
      if (ids.some((id) => !lastRead.has(id))) await read();
      // Se respeta el ORDEN que pidió quien llama, no el del manifest: quien
      // carga bombo, bajo y hat espera esos tres canales en ese orden.
      const ordered = ids.flatMap((id) => {
        const entry = lastRead.get(id);
        return entry ? [entry] : [];
      });

      const before = new Set(store.project.channelOrder);
      // Las opciones del bridge (origin 'claude', etiqueta y mixerTrack) van
      // tal cual: son las que hacen que la tool sea un solo paso de undo.
      await addChannels(ordered, opts);
      return store.project.channelOrder
        .filter((id) => !before.has(id))
        .map((id) => ({ id, name: store.project.channels[id]?.name ?? id }));
    },
  };
}

let started = false;

/**
 * Arranca la escucha de tool calls. Idempotente; fuera de Electron no hace
 * nada. Se llama una vez desde App.
 */
export function initClaudeBridge(): void {
  if (started) return;
  const api = window.orbit;
  if (!api?.claude) return;
  started = true;

  // Guardado de WAVs que pida Claude (tool render): diálogo + escritura IPC.
  const saveFile: SaveFileFn = async (suggestedName, data) => {
    const path = await api.file.saveDialog(suggestedName);
    if (!path) throw new Error('El usuario canceló el diálogo de guardado');
    await api.file.write(path, data);
    return path;
  };

  /**
   * Packs de sonidos que pida Claude (tool generate_pack): las recetas y el
   * render viven en la UI, el executor solo pide el trabajo. Con addChannels
   * cada sonido entra además en un canal sampler por el MISMO camino que el
   * doble clic del browser — registra el sample y despacha por el bus.
   */
  const makePack: GeneratePackFn = async (request, opts) => {
    const pack = await generatePack(request);
    let added = 0;
    if (opts.addChannels) {
      // Un solo dispatch para todo el pack: la tool promete UN paso de undo y
      // con un canal por vuelta se comía un Ctrl+Z por sonido.
      const entries = await readPackEntries(pack.slug);
      await addSamplerChannels(entries, {
        ...(opts.origin !== undefined ? { origin: opts.origin } : {}),
        ...(opts.label !== undefined ? { label: opts.label } : {}),
      });
      added = entries.length;
    }
    return { ...pack, added };
  };

  const library = makeClaudeLibrary(api);

  const executor = new ToolExecutor(
    store,
    saveFile,
    () => {
      const request = useClaudeStore.getState().pendingRequest;
      if (request) useClaudeStore.setState({ pendingRequest: null });
      return request;
    },
    makePack,
    library,
    async (project, compiled) => {
      const { plugins } = collectPluginSources(project);
      const { samples } = await collectSamples(project, compiled);
      return { samples, plugins };
    },
    composerHost(),
    claudeTuneHost,
    renderForClaude,
  );

  // Si otra ejecución de este módulo dejó escuchas vivas, fuera antes de
  // registrar las nuevas (el porqué, al final de esta función).
  const stale = bridgeHolder()[BRIDGE_OFF_KEY];
  bridgeHolder()[BRIDGE_OFF_KEY] = undefined;
  stale?.();

  const offStatus = api.claude.onBridgeStatus((s) => {
    useClaudeStore.setState({ connected: s.connected });
  });

  /**
   * Una tool a la vez, hasta que termine DE VERDAD. El main da una llamada por
   * perdida a los 60 s y pasa a la siguiente, pero esta sigue viva aquí (un
   * pack de beats, un render largo): sin esta cola las dos corrían a la vez
   * contra el mismo proyecto. El porqué, en `tool-queue.ts` de claude-bridge.
   */
  const serial = createSerialQueue();

  const offTool = api.claude.onToolCall((req) => {
    const entryId = nextEntryId++;
    pushEntry({
      id: entryId,
      tool: req.tool,
      summary: '',
      ok: true,
      running: true,
      at: Date.now(),
    });
    void serial(() => executor.execute(req.tool, req.args))
      .then((result) => {
        updateEntry(entryId, { running: false, ok: true, summary: firstLine(result.text) });
        api.claude.sendToolResult(req.id, result);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        updateEntry(entryId, { running: false, ok: false, summary: message });
        api.claude.sendToolResult(req.id, { error: message });
      });
  });

  // Una sola escucha por documento, aunque este módulo se ejecute dos veces
  // (recarga en caliente en desarrollo: el módulo nuevo arranca con `started`
  // a false y el viejo sigue escuchando). Con dos escuchas cada llamada de
  // Claude se ejecutaría dos veces; el `window` es lo único que comparten.
  // La escucha vieja ya se soltó ANTES de registrar estas (arriba): soltarla
  // manda `claude:unready`, y después del `claude:ready` de la nueva dejaría
  // al main creyendo que nadie escucha.
  bridgeHolder()[BRIDGE_OFF_KEY] = () => {
    offStatus();
    offTool();
  };
}

/** Dónde deja `initClaudeBridge` cómo soltar sus escuchas (ver su final). */
const BRIDGE_OFF_KEY = '__orbitClaudeBridgeOff';

function bridgeHolder(): Record<typeof BRIDGE_OFF_KEY, (() => void) | undefined> {
  return window as unknown as Record<typeof BRIDGE_OFF_KEY, (() => void) | undefined>;
}
