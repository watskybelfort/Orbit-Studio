/**
 * Reparto de las tool calls del puente de Claude a la ventana del editor.
 *
 * El host WS (packages/claude-bridge) recibe la llamada en el main y aquí se
 * le manda al renderer por IPC, donde el ToolExecutor la ejecuta. Antes se
 * mandaba a ciegas con `webContents.send` y se esperaba la respuesta 60 s, y
 * eso fallaba en silencio en tres casos medidos (diciembre de 2026, v3.21):
 *
 * 1. **La página se recarga con la llamada en vuelo.** En desarrollo pasa
 *    cada vez que alguien guarda un archivo de `packages/engine` (Vite hace
 *    «page reload»): el documento que recibió la llamada desaparece y su
 *    promesa con él. El main esperaba los 60 s enteros para decir «no
 *    respondió», y con las llamadas serializadas por conexión, la siguiente
 *    esperaba detrás.
 * 2. **La llamada llega mientras la página se monta.** `webContents.send` a un
 *    documento que todavía no ha registrado su listener de `claude:tool-call`
 *    se pierde sin error. Mismo resultado: 60 s y «no respondió».
 * 3. **El renderer se ha ido** (caído o matado) con la ventana todavía en
 *    pie: otra vez 60 s contra nadie.
 *
 * Lo que se hace ahora:
 *
 * - El renderer avisa cuando ya escucha (`markReady`, desde el preload al
 *   registrar `onToolCall`). Hasta entonces las llamadas ESPERAN en cola —no
 *   se han ejecutado, así que entregarlas luego es seguro— con un tope propio
 *   (`readyWaitMs`) y un error que dice qué pasa.
 * - Cuando el documento cambia (`markGone`: navegación/recarga confirmada,
 *   renderer caído, ventana cerrada), las llamadas en vuelo fallan EN EL ACTO
 *   con un error claro: se pudieron aplicar a medias, así que no se reintentan.
 * - El tope total de 60 s se queda para lo que de verdad es un editor que
 *   recibió la llamada y no terminó, y ahora el mensaje lo dice así.
 *
 * Sin Electron: el main inyecta cómo se manda una llamada y le cuenta los
 * eventos de la ventana. Así se prueba tal cual en Vitest.
 */

export type ToolResult = { text: string } | { error: string };

export interface ToolCallMessage {
  id: string;
  tool: string;
  args: unknown;
}

/** Por qué el documento que tenía las llamadas dejó de existir. */
export type GoneReason = 'reload' | 'crash' | 'closed';

export interface ClaudeDispatcherOptions {
  /** Manda la llamada al renderer listo (`webContents.send`). */
  send: (msg: ToolCallMessage) => void;
  newId: () => string;
  /** Tope total por llamada, desde que llega hasta que responde. */
  timeoutMs: number;
  /** Cuánto puede esperar una llamada a que la página esté escuchando. */
  readyWaitMs: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface ClaudeDispatcher {
  /** Hay una ventana con su listener de tool calls registrado. */
  markReady(): void;
  /** El listener se quitó (sin cambiar de documento). */
  markUnready(): void;
  /** El documento que recibía las llamadas ya no existe. */
  markGone(reason: GoneReason): void;
  /** Respuesta del renderer a la llamada `id`. Las tardías se ignoran. */
  deliver(id: string, result: unknown): void;
  dispatch(req: { tool: string; args: unknown }): Promise<ToolResult>;
  /** Para diagnóstico y tests. */
  readonly ready: boolean;
  readonly inFlight: number;
  readonly queued: number;
}

interface Pending {
  msg: ToolCallMessage;
  resolve: (r: ToolResult) => void;
  totalTimer: unknown;
  readyTimer: unknown;
  sent: boolean;
}

export const CLAUDE_TOOL_TIMEOUT_MS = 60_000;
/**
 * Un arranque en frío en desarrollo (Vite transformando cientos de módulos)
 * tardó hasta ~10 s en montar la App en las medidas; 30 s deja margen sin que
 * una ventana muerta se coma el minuto entero.
 */
export const CLAUDE_READY_WAIT_MS = 30_000;

export function createClaudeDispatcher(opts: ClaudeDispatcherOptions): ClaudeDispatcher {
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let ready = false;
  const pending = new Map<string, Pending>();

  const finish = (id: string, result: ToolResult): void => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimer(p.totalTimer);
    if (p.readyTimer !== undefined) clearTimer(p.readyTimer);
    p.resolve(result);
  };

  const send = (p: Pending): void => {
    if (p.readyTimer !== undefined) {
      clearTimer(p.readyTimer);
      p.readyTimer = undefined;
    }
    p.sent = true;
    try {
      opts.send(p.msg);
    } catch (err) {
      finish(p.msg.id, { error: `No se pudo mandar "${p.msg.tool}" al editor: ${errorText(err)}` });
    }
  };

  const goneMessage = (tool: string, reason: GoneReason): string => {
    switch (reason) {
      case 'reload':
        return (
          `La ventana de Orbit se recargó mientras ejecutaba "${tool}" y la respuesta se perdió. ` +
          'Pudo quedar aplicada (o a medias): revísalo con get_project antes de repetirla.'
        );
      case 'crash':
        return (
          `El editor de Orbit se cayó mientras ejecutaba "${tool}". ` +
          'Lo que hiciera hasta ahí pudo quedar aplicado: revísalo con get_project.'
        );
      case 'closed':
        return `La ventana de Orbit se cerró mientras ejecutaba "${tool}".`;
    }
  };

  return {
    get ready() {
      return ready;
    },
    get inFlight() {
      let n = 0;
      for (const p of pending.values()) if (p.sent) n++;
      return n;
    },
    get queued() {
      let n = 0;
      for (const p of pending.values()) if (!p.sent) n++;
      return n;
    },

    markReady() {
      ready = true;
      for (const p of [...pending.values()]) if (!p.sent) send(p);
    },

    markUnready() {
      ready = false;
    },

    markGone(reason) {
      ready = false;
      // Solo las que ya se mandaron se perdieron; las que esperaban en cola
      // nunca llegaron a ejecutarse y siguen esperando al documento nuevo
      // (salvo que la ventana ya no exista).
      for (const p of [...pending.values()]) {
        if (p.sent || reason === 'closed') finish(p.msg.id, { error: goneMessage(p.msg.tool, reason) });
      }
    },

    deliver(id, result) {
      finish(id, normalizeToolResult(result));
    },

    dispatch(req) {
      const msg: ToolCallMessage = { id: opts.newId(), tool: req.tool, args: req.args };
      return new Promise<ToolResult>((resolve) => {
        const p: Pending = { msg, resolve, totalTimer: undefined, readyTimer: undefined, sent: false };
        pending.set(msg.id, p);
        p.totalTimer = setTimer(() => {
          finish(msg.id, {
            error: p.sent
              ? `El editor recibió "${req.tool}" pero no terminó en ${opts.timeoutMs / 1000} s ` +
                '(puede seguir trabajando: revisa con get_project antes de repetirla).'
              : `El editor no estuvo listo para "${req.tool}" en ${opts.timeoutMs / 1000} s.`,
          });
        }, opts.timeoutMs);
        if (ready) {
          send(p);
          return;
        }
        p.readyTimer = setTimer(() => {
          finish(msg.id, {
            error:
              `La ventana de Orbit no está lista para "${req.tool}": lleva ${opts.readyWaitMs / 1000} s ` +
              'cargando o recargándose sin llegar a escuchar al puente, así que no se ejecutó.',
          });
        }, opts.readyWaitMs);
      });
    },
  };
}

export function normalizeToolResult(result: unknown): ToolResult {
  if (typeof result === 'object' && result !== null) {
    const r = result as { text?: unknown; error?: unknown };
    if (typeof r.error === 'string') return { error: r.error };
    if (typeof r.text === 'string') return { text: r.text };
  }
  return { error: 'Respuesta inválida del editor (se esperaba { text } o { error })' };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
