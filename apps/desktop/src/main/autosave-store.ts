/**
 * El autoguardado en disco (`userData/autosave`), separado del main para poder
 * probarlo contra una carpeta temporal de verdad.
 *
 *  - `pending.orbit`: la red de ESTA sesión. Existe = hay cambios sin guardar.
 *  - `backup-1…5.orbit`: el anillo con los estados anteriores.
 *  - `offered-<fecha>-<id>.orbit`: lo que dejó una sesión que no terminó bien y
 *    el usuario aún no ha contestado (Recuperar o Descartar).
 *
 * Por qué hay archivos apartados: lo que se ofrecía era el propio
 * `pending.orbit`, así que con el cartel sin contestar no se podía autoguardar
 * sin pisar la oferta. Se dejó de autoguardar, y en silencio: si Orbit se
 * cerraba mal otra vez, se perdía todo lo hecho desde que se abrió. Ahora al
 * mirar (`check`) lo pendiente se APARTA, y la sesión nueva escribe en el suyo.
 * Lo apartado solo se va cuando el usuario contesta: ni «Salir sin guardar», ni
 * guardar otra cosa, ni otro cierre inesperado lo tocan.
 */

import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { writeFileAtomic } from './atomic-write';
import { PENDING_AUTOSAVE, type AutosaveExitGate } from './discard-on-exit';

const KEEP = 5;
/** Cuántas ofertas se leen al arrancar; las más viejas esperan en disco a que se conteste a estas. */
const MAX_OFFERS = 5;
/** Lo único que `adopt` y `discard` aceptan: el nombre llega del renderer. */
const OFFERED = /^offered-(\d{1,15})-[0-9a-f]{8}\.orbit$/;

export interface AutosaveOffer {
  id: string;
  json: string;
  mtimeMs: number;
  /** Lo acaba de dejar la sesión anterior (las demás ya se habían ofrecido). */
  fresh: boolean;
}

export interface AutosaveStore {
  write(json: string): Promise<void>;
  /** Quita la red de esta sesión. No toca lo ofrecido. */
  clear(): Promise<void>;
  /** Aparta lo pendiente y devuelve todo lo que está sin contestar, lo más nuevo primero. */
  check(): Promise<AutosaveOffer[]>;
  /** Lo ofrecido pasa a ser la red de esta sesión (Recuperar). */
  adopt(id: string): Promise<void>;
  /** Descartar: borra ESA oferta. */
  discard(id: string): Promise<void>;
}

const missing = (err: unknown): boolean => (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';

export function createAutosaveStore(dir: () => string, gate: AutosaveExitGate): AutosaveStore {
  const pending = () => join(dir(), PENDING_AUTOSAVE);

  // De una en una: apartar y escribir tocan el mismo archivo.
  let tail: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(run: () => Promise<T>): Promise<T> => {
    const next = tail.then(run, run);
    tail = next.catch(() => undefined);
    return next;
  };

  /** Mete lo pendiente en el anillo de copias. */
  const rotate = async (): Promise<void> => {
    for (let i = KEEP - 1; i >= 1; i--) {
      // Un hueco del anillo que aún no existe no es un fallo.
      await rename(join(dir(), `backup-${i}.orbit`), join(dir(), `backup-${i + 1}.orbit`)).catch(() => undefined);
    }
    await copyFile(pending(), join(dir(), 'backup-1.orbit')).catch(() => undefined);
  };

  /** Aparta `pending.orbit` y devuelve su nombre nuevo, o null si no había. */
  const setAside = async (): Promise<string | null> => {
    let when: number;
    try {
      when = Math.floor((await stat(pending())).mtimeMs);
    } catch (err) {
      if (missing(err)) return null;
      throw err;
    }
    const id = `offered-${when}-${randomUUID().slice(0, 8)}.orbit`;
    // Si algo tiene el archivo cogido y no deja moverlo, una copia protege igual.
    await rename(pending(), join(dir(), id)).catch(() => copyFile(pending(), join(dir(), id)));
    return id;
  };

  return {
    write: (json) =>
      inOrder(async () => {
        // Tras «Salir sin guardar» ya no se escribe: el usuario descartó esto.
        if (gate.discarded) return;
        await mkdir(dir(), { recursive: true });
        await rotate();
        await writeFileAtomic(pending(), json, 'utf8');
        // Si «Salir sin guardar» llegó mientras se escribía, lo escrito se aparta.
        gate.afterWrite();
      }),

    clear: () => inOrder(() => rm(pending(), { force: true })),

    check: () =>
      inOrder(async () => {
        const fresh = await setAside();
        const names = await readdir(dir()).catch((): string[] => []);
        const offers: AutosaveOffer[] = [];
        const found = names
          .flatMap((id) => {
            const when = OFFERED.exec(id)?.[1];
            return when === undefined ? [] : [{ id, when: Number(when) }];
          })
          .sort((a, b) => b.when - a.when);
        for (const { id, when } of found) {
          if (offers.length === MAX_OFFERS) break;
          try {
            offers.push({ id, json: await readFile(join(dir(), id), 'utf8'), mtimeMs: when, fresh: id === fresh });
          } catch {
            // Una que no se deja leer no puede esconder a las demás; sigue en disco.
          }
        }
        return offers;
      }),

    adopt: (id) =>
      inOrder(async () => {
        if (!OFFERED.test(id)) return;
        // Lo que hubiera en curso, al anillo: se acaba de elegir lo otro.
        await rotate();
        await rename(join(dir(), id), pending());
        gate.afterWrite();
      }),

    discard: (id) =>
      inOrder(async () => {
        if (OFFERED.test(id)) await rm(join(dir(), id), { force: true });
      }),
  };
}
