/**
 * El autoguardado en disco (`main/autosave-store.ts`), contra una carpeta
 * temporal de verdad.
 *
 * Lo que cubre: con el cartel «Recuperar» sin contestar no se autoguardaba nada
 * —para no pisar lo ofrecido— y otro cierre inesperado se llevaba todo lo hecho
 * desde que se abrió. Cada «sesión» de aquí es una apertura de Orbit.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAutosaveStore } from '../src/main/autosave-store';
import { DISCARDED_ON_EXIT, createAutosaveExitGate } from '../src/main/discard-on-exit';

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orbit-autosave-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = () => {
  const gate = createAutosaveExitGate(() => dir);
  return { gate, autosave: createAutosaveStore(() => dir, gate) };
};
const pending = () => readFile(join(dir, 'pending.orbit'), 'utf8').catch(() => null);
/** Lo escrito hace `minutes`: dos escrituras del mismo test caen en el mismo milisegundo. */
const age = (minutes: number) => {
  const at = new Date(Date.now() - minutes * 60_000);
  return utimes(join(dir, 'pending.orbit'), at, at);
};

describe('autoguardado con el cartel «Recuperar» sin contestar', () => {
  it('sigue guardando lo nuevo, y ni lo ofrecido ni lo nuevo se pierden si se cierra mal otra vez', async () => {
    await open().autosave.write('A');
    await age(10);

    const second = open().autosave;
    expect(await second.check()).toMatchObject([{ json: 'A', fresh: true }]);
    await second.write('B');
    await second.write('B2');
    expect(await pending()).toBe('B2');

    // Se cierra mal sin haber contestado: vuelven las dos, la más nueva primero.
    const third = open().autosave;
    expect(await third.check()).toMatchObject([
      { json: 'B2', fresh: true },
      { json: 'A', fresh: false },
    ]);
    // Y otra vez, sin haber hecho nada.
    expect((await open().autosave.check()).map((o) => o.json)).toEqual(['B2', 'A']);
  });

  it('cerrar bien sin contestar —guardando o «Salir sin guardar»— tampoco se lleva lo ofrecido', async () => {
    await open().autosave.write('A');
    const saved = open().autosave;
    await saved.check();
    await saved.write('B');
    await saved.clear();
    const left = open();
    expect((await left.autosave.check()).map((o) => o.json)).toEqual(['A']);
    await left.autosave.write('C');
    left.gate.discard();
    expect(await readFile(join(dir, DISCARDED_ON_EXIT), 'utf8')).toBe('C');
    expect((await open().autosave.check()).map((o) => o.json)).toEqual(['A']);
  });

  it('la fecha que se enseña es la de cuando se guardó, no la de cuando se apartó', async () => {
    await open().autosave.write('A');
    await age(90);
    await open().autosave.check();
    const [offer] = await open().autosave.check();
    expect(Date.now() - offer!.mtimeMs).toBeGreaterThan(89 * 60_000);
  });
});

describe('contestar', () => {
  it('Recuperar: pasa a ser la red de esta sesión, y lo que había en curso queda en las copias', async () => {
    await open().autosave.write('A');
    const { autosave } = open();
    const [offer] = await autosave.check();
    await autosave.write('B');
    await autosave.adopt(offer!.id);
    expect(await pending()).toBe('A');
    expect(await readFile(join(dir, 'backup-1.orbit'), 'utf8')).toBe('B');
    expect((await open().autosave.check()).map((o) => o.json)).toEqual(['A']);
  });

  it('Descartar borra ESA oferta y nada más', async () => {
    await open().autosave.write('A');
    await age(10);
    const second = open().autosave;
    await second.check();
    await second.write('B');
    const third = open().autosave;
    const [b] = await third.check();
    await third.write('C');
    await third.discard(b!.id);
    expect(await pending()).toBe('C');
    expect((await third.check()).map((o) => o.json)).toEqual(['C', 'A']);
  });

  it('un nombre que no es el de una oferta no toca nada', async () => {
    const { autosave } = open();
    await autosave.write('A');
    await writeFile(join(dir, 'ajeno.txt'), 'x');
    const before = (await readdir(dir)).sort();
    for (const id of ['ajeno.txt', 'pending.orbit', 'offered-1-abcdef12.orbit/../ajeno.txt']) {
      await autosave.discard(id);
      await autosave.adopt(id);
    }
    expect((await readdir(dir)).sort()).toEqual(before);
  });
});

describe('«Salir sin guardar» y el anillo de copias', () => {
  it('con la compuerta cerrada no se escribe', async () => {
    const { gate, autosave } = open();
    gate.discard();
    await autosave.write('A');
    expect(await pending()).toBeNull();
  });

  it('una escritura en marcha cuando se descarta se aparta al terminar', async () => {
    const { gate, autosave } = open();
    await autosave.write('A');
    const writing = autosave.write('B');
    await Promise.resolve();
    await Promise.resolve();
    gate.discard();
    await writing;
    expect(await pending()).toBeNull();
  });

  it('guarda los cinco estados anteriores', async () => {
    const { autosave } = open();
    for (let i = 0; i < 8; i++) await autosave.write(String(i));
    const ring = await Promise.all([1, 2, 3, 4, 5].map((n) => readFile(join(dir, `backup-${n}.orbit`), 'utf8')));
    expect(ring).toEqual(['6', '5', '4', '3', '2']);
    expect(existsSync(join(dir, 'backup-6.orbit'))).toBe(false);
  });
});
