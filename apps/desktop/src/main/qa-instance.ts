/**
 * Instancias de QA sin ventana: abrir Orbit para probarlo sin que aparezca en
 * la pantalla de quien está trabajando, y varias a la vez.
 *
 * Solo en desarrollo. Empaquetada, `qaInstance` devuelve siempre la instancia
 * normal, igual que `ORBIT_DEBUG_PORT`: una variable de entorno no puede
 * esconder la ventana ni mover el puente en la app instalada.
 *
 *   ORBIT_OFFSCREEN=1920x1080   sin ventana, con ese tamaño de contenido
 *   ORBIT_QA_GRAFICA=1          además, una ventana de verdad (acrílico, gráfica y los
 *                               hercios del monitor) fuera de todos los monitores
 *   ORBIT_BRIDGE_PORT=7861      el puente de Claude en otro puerto (con
 *                               ORBIT_BRIDGE_INFO para no pisar bridge.json)
 *
 * El renderizado fuera de pantalla de Electron sigue componiendo fotogramas
 * (rAF corre y CDP captura), que es lo que NO pasa con una ventana oculta o
 * minimizada. Receta completa en `tools/qa/orbit-qa.mjs`.
 *
 * Sin ventana quiere decir sin NADA en pantalla. Un «Guardar» de Windows, un
 * aviso o el navegador salían encima de lo que estuviera haciendo esa persona
 * (pasó con la tool `render` del puente), así que `silenceNativeUi` contesta
 * por ella y lo deja escrito en el log.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';

export interface QaInstance {
  /** Tamaño del contenido sin ventana, o null si la ventana se enseña. */
  offscreen: { width: number; height: number } | null;
  /** Con `offscreen`: ventana de verdad, colocada donde ningún monitor la enseña. */
  gpu: boolean;
  /** Puerto del puente de Claude, o null para el de siempre. */
  bridgePort: number | null;
}

const NORMAL: QaInstance = { offscreen: null, gpu: false, bridgePort: null };

/** El mismo suelo que `minWidth`/`minHeight` de la ventana principal. */
const MIN = { width: 960, height: 600 };
const MAX = 7680;

export function parseOffscreen(value: string | undefined): QaInstance['offscreen'] {
  if (!value) return null;
  if (value === '1' || value === 'true') return { width: 1920, height: 1080 };
  const match = /^(\d{3,4})x(\d{3,4})$/i.exec(value.trim());
  if (!match) return null;
  const clamp = (n: number, low: number) => Math.min(MAX, Math.max(low, n));
  return { width: clamp(Number(match[1]), MIN.width), height: clamp(Number(match[2]), MIN.height) };
}

export function parseBridgePort(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const port = Number(value);
  return port >= 1024 && port <= 65535 ? port : null;
}

export function qaInstance(env: Record<string, string | undefined>, packaged: boolean): QaInstance {
  if (packaged) return NORMAL;
  const offscreen = parseOffscreen(env['ORBIT_OFFSCREEN']);
  return { offscreen, gpu: offscreen !== null && env['ORBIT_QA_GRAFICA'] === '1', bridgePort: parseBridgePort(env['ORBIT_BRIDGE_PORT']) };
}

// ─── Nada nativo en pantalla ─────────────────────────────────────────────────

/** Guarda en la carpeta de la instancia, con el nombre propuesto y nada más. */
export function saveAnswer(dir: string, defaultPath: unknown): { canceled: boolean; filePath: string } {
  const name = typeof defaultPath === 'string' ? basename(defaultPath) : '';
  return { canceled: false, filePath: join(dir, name === '' || name === '.' || name === '..' ? 'sin-nombre' : name) };
}

/** Abre lo que diga `abrir.txt` (una ruta absoluta por línea); sin él, cancela. */
export function openAnswer(list: string | null): { canceled: boolean; filePaths: string[] } {
  const filePaths = (list ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => isAbsolute(line));
  return { canceled: filePaths.length === 0, filePaths };
}

/** El botón de cancelar; si no lo dice, el último. Nunca el que confirma. */
export function messageAnswer(options: { cancelId?: unknown; buttons?: unknown }): { response: number; checkboxChecked: boolean } {
  const last = Array.isArray(options.buttons) ? Math.max(0, options.buttons.length - 1) : 0;
  return { response: typeof options.cancelId === 'number' ? options.cancelId : last, checkboxChecked: false };
}

/** Las opciones van en el último argumento: el primero puede ser la ventana. */
function optionsOf(args: readonly unknown[]): Record<string, unknown> {
  const last = args[args.length - 1];
  return typeof last === 'object' && last !== null ? (last as Record<string, unknown>) : {};
}

/**
 * Cambia `dialog` y `shell` de Electron por respuestas automáticas. Se hace
 * sobre los objetos y no en cada llamada para que también valga con lo que se
 * añada después.
 */
export function silenceNativeUi(
  native: { dialog: object; shell: object },
  dir: string,
  log: (line: string) => void,
): void {
  const say = (what: string, detail: unknown): void => log(`[qa] ${what}: ${String(detail)}`);
  const readList = (): string | null => {
    try {
      return readFileSync(join(dir, 'abrir.txt'), 'utf8');
    } catch {
      return null;
    }
  };
  Object.assign(native.dialog, {
    showSaveDialog: async (...args: unknown[]) => {
      const answer = saveAnswer(dir, optionsOf(args)['defaultPath']);
      mkdirSync(dir, { recursive: true });
      say('guardar', answer.filePath);
      return answer;
    },
    showOpenDialog: async () => {
      const answer = openAnswer(readList());
      say('abrir', answer.canceled ? 'cancelado (sin abrir.txt)' : answer.filePaths.join(', '));
      return answer;
    },
    showMessageBox: async (...args: unknown[]) => {
      const options = optionsOf(args);
      const answer = messageAnswer(options);
      say('aviso', `${String(options['message'])} → botón ${answer.response}`);
      return answer;
    },
    showErrorBox: (title: unknown, content: unknown) => say('error', `${String(title)}: ${String(content)}`),
  });
  Object.assign(native.shell, {
    openExternal: async (url: unknown) => say('enlace', url),
    openPath: async (path: unknown) => {
      say('carpeta', path);
      return '';
    },
    showItemInFolder: (path: unknown) => say('archivo', path),
    beep: () => undefined,
  });
}
