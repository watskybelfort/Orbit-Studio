/**
 * Registro persistente del main (auditoría 05-H15).
 *
 * En la app empaquetada los `console.warn` del main no van a ningún sitio, no
 * había `uncaughtException` ni `unhandledRejection` (una excepción sacaba la
 * caja nativa de Electron, en inglés y con el stack) y, cuando alguien decía
 * «se cerró» o «no guardó», no había nada que pedirle. Esto escribe en
 * `userData/logs/main.log`:
 *
 *  - Con TOPE: al pasar de `maxBytes` rota a `main.1.log` … `main.<keep>.log`
 *    y el más viejo se cae. Nunca crece sin fin.
 *  - Sin la carpeta del usuario: la ruta de su perfil se cambia por `~`, para
 *    que el registro se pueda adjuntar a un reporte sin enseñar su nombre.
 *  - Síncrono y pequeño: solo avisos, errores y eventos de vida; si escribir
 *    falla, se calla (un registro que tumba la app es peor que no tenerlo).
 *
 * Sin Electron: el llamador le da la carpeta.
 */

import { appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const LOG_FILE = 'main.log';
export const LOG_MAX_BYTES = 1024 * 1024;
export const LOG_KEEP = 3;

export type LogLevel = 'info' | 'warn' | 'error';

/** Cambia la carpeta del usuario (con `\` o `/`, sin distinguir mayúsculas) por `~`. */
export function redactHome(text: string, home: string): string {
  if (!home) return text;
  const variants = new Set([home, home.replace(/\\/g, '/'), home.replace(/\//g, '\\')]);
  let out = text;
  for (const v of variants) {
    if (!v) continue;
    const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '~');
  }
  return out;
}

/** Una pieza del mensaje como texto: los errores con su stack. */
export function describe(part: unknown): string {
  if (part instanceof Error) return part.stack ?? `${part.name}: ${part.message}`;
  if (typeof part === 'string') return part;
  try {
    return JSON.stringify(part);
  } catch {
    return String(part);
  }
}

export function formatLine(level: LogLevel, parts: readonly unknown[], at: Date, home: string): string {
  const text = parts.map(describe).join(' ');
  return `${at.toISOString()} ${level.toUpperCase()} ${redactHome(text, home)}\n`;
}

export interface MainLog {
  write(level: LogLevel, ...parts: unknown[]): void;
  readonly dir: string;
}

export function createMainLog(opts: {
  dir: () => string;
  home: string;
  maxBytes?: number;
  keep?: number;
  now?: () => Date;
}): MainLog {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const keep = opts.keep ?? LOG_KEEP;
  const now = opts.now ?? (() => new Date());

  function rotate(dir: string): void {
    rmSync(join(dir, `main.${keep}.log`), { force: true });
    for (let i = keep - 1; i >= 1; i--) {
      try {
        renameSync(join(dir, `main.${i}.log`), join(dir, `main.${i + 1}.log`));
      } catch {
        // ese hueco aún no existe
      }
    }
    renameSync(join(dir, LOG_FILE), join(dir, 'main.1.log'));
  }

  return {
    get dir() {
      return opts.dir();
    },
    write(level, ...parts) {
      try {
        const dir = opts.dir();
        mkdirSync(dir, { recursive: true });
        const file = join(dir, LOG_FILE);
        const line = formatLine(level, parts, now(), opts.home);
        let size = 0;
        try {
          size = statSync(file).size;
        } catch {
          // primera línea
        }
        if (size > 0 && size + Buffer.byteLength(line) > maxBytes) rotate(dir);
        appendFileSync(file, line, 'utf8');
      } catch {
        // sin disco o sin permisos: el registro no puede tumbar la app
      }
    },
  };
}
