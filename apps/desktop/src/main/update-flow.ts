/**
 * El orden de una actualización (INS-02): bajar, cerrar Orbit como siempre y, ya sin
 * ventanas, abrir el instalador. Antes de cerrar se pregunta por lo que no se guardó,
 * y si la persona se queda, no se instala nada.
 *
 * Sin importar Electron: el main pone cómo se cierra, cómo se lanza y qué se guarda.
 */

import { UpdateError, Updater, cleanPending, isIntact, isIntactSync, isNewer, type ReadyUpdate, type UpdateFailure, type UpdateSource } from './self-update';

/** Clave de settings.json. La escribe solo el main (settings-guard.ts). */
export const REOPEN_KEY = 'reopenAfterUpdate';
const CLEAN_AGAIN_MS = 60_000;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

export type DownloadResult = { ok: true } | { ok: false; reason: UpdateFailure };

export interface UpdateFlowDeps {
  /** Con clave pública, instalada y en Windows. Si no, Orbit solo avisa y enlaza. */
  enabled: boolean;
  source: UpdateSource;
  send(channel: 'update:progress' | 'update:stayed', payload?: unknown): void;
  closeMain(): void;
  /** Abre el instalador, que espera a que este proceso se acabe. */
  launch(installer: string, args: string[]): void;
  /** Vuelve a abrir Orbit, tal cual, cuando este proceso se acabe. */
  relaunch(): void;
  /** Proyectos que la persona ha abierto o guardado: solo uno de estos se reabre. */
  recents(): string[];
  saveReopen(value: { path: string | null; from: string } | null): void;
  readReopen(): unknown;
  log(line: string): void;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function createUpdateFlow(deps: UpdateFlowDeps) {
  const updater = new Updater(deps.source);
  let running: AbortController | null = null;
  let ready: ReadyUpdate | null = null;
  let armed = false;
  let project: string | null = null;
  let updated = false;

  return {
    mode: (): 'app' | 'link' => (deps.enabled ? 'app' : 'link'),

    async download(version: unknown): Promise<DownloadResult> {
      if (!deps.enabled || typeof version !== 'string' || !VERSION_RE.test(version)) return { ok: false, reason: 'signature' };
      if (running) return { ok: false, reason: 'cancelled' };
      running = new AbortController();
      let last = 0;
      try {
        ready = await updater.download(version, running.signal, (done, total) => {
          const now = Date.now();
          if (now - last < 100 && done < total) return;
          last = now;
          deps.send('update:progress', { done, total });
        });
        deps.log(`[update] ${version} bajada y comprobada`);
        return { ok: true };
      } catch (e) {
        const reason = e instanceof UpdateError ? e.reason : 'network';
        deps.log(`[update] ${version} no se pudo: ${reason}`);
        return { ok: false, reason };
      } finally {
        running = null;
      }
    },

    cancel(): void {
      running?.abort();
    },

    /** Falso si lo bajado ya no es lo que se firmó: hay que bajarlo otra vez. */
    async install(projectPath: unknown): Promise<boolean> {
      const target = ready;
      if (!deps.enabled || !target || armed) return false;
      if (!(await isIntact(target))) {
        ready = null;
        await cleanPending(deps.source.cacheDir);
        return false;
      }
      project = typeof projectPath === 'string' ? projectPath : null;
      armed = true;
      deps.closeMain();
      return true;
    },

    /** Se canceló el cierre: la persona se queda y no se instala nada. */
    stayed(): void {
      if (!armed) return;
      armed = false;
      deps.send('update:stayed');
    },

    /** «Guardar y salir» con otro nombre: se vuelve a ese. */
    saved(path: string): void {
      if (armed) project = path;
    },

    /** `will-quit`: ya no hay ventanas ni nada sin guardar. */
    quitting(): void {
      if (!armed || !ready) return;
      armed = false;
      deps.saveReopen({ path: project, from: deps.source.current });
      // Entre «Reiniciar» y aquí pueden pasar minutos: la pregunta de guardar espera a la persona.
      if (!isIntactSync(ready)) {
        deps.log('[update] lo bajado ya no es lo que se firmó: no se abre');
        deps.relaunch();
        return;
      }
      deps.log(`[update] se instala la ${ready.version}`);
      deps.launch(ready.path, ['--updated']);
    },

    /** Al arrancar. Devuelve el proyecto que hay que reabrir, si se acaba de actualizar. */
    async started(): Promise<string | null> {
      const raw = deps.readReopen();
      if (typeof raw !== 'object' || raw === null) return null;
      deps.saveReopen(null);
      await cleanPending(deps.source.cacheDir);
      // El instalador que nos abrió aún se está cerrando, y su archivo no se deja quitar.
      setTimeout(() => {
        if (!running && !ready) void cleanPending(deps.source.cacheDir);
      }, CLEAN_AGAIN_MS).unref();
      const { path, from } = raw as Record<string, unknown>;
      updated = typeof from === 'string' && VERSION_RE.test(from) && isNewer(deps.source.current, from);
      return typeof path === 'string' && deps.recents().some((r) => same(r, path)) ? path : null;
    },

    /** ¿Se acaba de actualizar? Una sola vez: es para saludar. */
    justUpdated(): boolean {
      const was = updated;
      updated = false;
      return was;
    },
  };
}
