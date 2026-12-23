import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- guion .mjs sin tipos
import { idleThreads, lanePath, linkModules, turnCommand, turnsFor, unlinkModules, withTurn } from './carril.mjs';

const base = resolve(tmpdir(), 'orbit-carriles');

describe('carril: qué se puede quitar', () => {
  it('solo un hijo directo de orbit-carriles', () => {
    expect(lanePath(base, 'mixer')).toBe(join(base, 'mixer'));
    expect(lanePath(base, 'ola-2b')).toBe(join(base, 'ola-2b'));
  });

  // Solo la función que valida: no hay nada que borre cerca de estas rutas.
  it('rechaza todo lo demás', () => {
    for (const malo of ['', '.', '..', '../x', 'a/b', 'a\\b', '/', 'C:\\', '~', 'Mixer', '-x', ' ', 'x'.repeat(25), undefined, null, 3]) {
      expect(() => lanePath(base, malo), String(malo)).toThrow();
    }
    for (const mala of ['', '.', 'orbit-carriles', resolve(tmpdir()), resolve(base, '..')]) {
      expect(() => lanePath(mala, 'mixer'), mala).toThrow();
    }
  });
});

describe('carril: las dependencias se enlazan y se sueltan sin tocar el original', () => {
  function maqueta() {
    const dir = mkdtempSync(join(tmpdir(), 'orbit-carril-test-'));
    const root = join(dir, 'repo');
    const lane = join(dir, 'copia');
    for (const p of ['node_modules/react', 'node_modules/@types/node', 'node_modules/.vite', 'node_modules/@orbit', 'packages/core']) {
      mkdirSync(join(root, p), { recursive: true });
    }
    writeFileSync(join(root, 'node_modules/react/index.js'), 'react');
    writeFileSync(join(root, 'packages/core/yo.txt'), 'repo');
    mkdirSync(join(lane, 'packages/core'), { recursive: true });
    writeFileSync(join(lane, 'packages/core/yo.txt'), 'copia');
    return { root, lane };
  }

  it('@orbit apunta a la copia y lo demás al repo', () => {
    const { root, lane } = maqueta();
    symlinkSync(join(root, 'packages/core'), join(root, 'node_modules/@orbit/core'), 'junction');
    linkModules(root, lane);
    expect(readFileSync(join(lane, 'node_modules/@orbit/core/yo.txt'), 'utf8')).toBe('copia');
    expect(realpathSync(join(lane, 'node_modules/react'))).toBe(realpathSync(join(root, 'node_modules/react')));
    expect(existsSync(join(lane, 'node_modules/.vite'))).toBe(false);

    expect(unlinkModules(lane)).toEqual([]);
    expect(readdirSync(join(lane, 'node_modules')).filter((f) => lstatSync(join(lane, 'node_modules', f)).isSymbolicLink())).toEqual([]);
    // Los dos originales siguen enteros: se soltó el enlace, no lo enlazado.
    expect(readFileSync(join(root, 'node_modules/react/index.js'), 'utf8')).toBe('react');
    expect(readFileSync(join(lane, 'packages/core/yo.txt'), 'utf8')).toBe('copia');
    expect(readFileSync(join(root, 'packages/core/yo.txt'), 'utf8')).toBe('repo');
  });
});

describe('carril: turnos para lo pesado', () => {
  it('entre uno y cuatro, según la memoria libre', () => {
    expect([0, 1.6, 2.9, 4, 6.5, 8, 20].map(turnsFor)).toEqual([1, 1, 1, 2, 3, 4, 4]);
  });

  it.each([
    ['con hilos libres, los que diga la memoria', 20, 2],
    ['con el procesador lleno, de uno en uno', 1, 1],
  ])('nunca hay más a la vez de los que caben, y un fallo suelta su turno: %s', async (_caso, hilos, caben) => {
    const dir = mkdtempSync(join(tmpdir(), 'orbit-turnos-test-'));
    const idle = async (ms: number) => {
      await new Promise((r) => setTimeout(r, ms));
      return hilos;
    };
    const opciones = { free: () => 4, idle, waitMs: 2, tries: 500 };
    let dentro = 0;
    let maximo = 0;
    const tarea = (i: number) => withTurn(dir, async () => {
      maximo = Math.max(maximo, ++dentro);
      await new Promise((r) => setTimeout(r, 8));
      dentro--;
      if (i === 2) throw new Error('falló');
      return i;
    }, opciones);
    const fin = await Promise.allSettled([0, 1, 2, 3, 4, 5].map(tarea));
    expect(maximo).toBe(caben);
    expect(fin.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('pasan por orden de llegada, y quien se fue sin avisar no tapa la cola', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbit-turnos-test-'));
    const perdido = join(dir, '1000000000000-1-0001.espera');
    writeFileSync(perdido, '');
    utimesSync(perdido, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const orden: number[] = [];
    // Cada uno mira a su ritmo, y el último es el que mira más a menudo: sin cola ganaría él.
    await Promise.all([0, 1, 2, 3, 4].map((i) => withTurn(dir, async () => {
      orden.push(i);
      await new Promise((r) => setTimeout(r, 15));
    }, { free: () => 1, waitMs: 9 - 2 * i, tries: 2000 })));
    expect(orden).toEqual([0, 1, 2, 3, 4]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('los hilos libres salen de comparar dos fotos del procesador', () => {
    const foto = (...ocupados: number[]) => ocupados.map((user) => ({ times: { user, sys: 0, idle: 1000 - user } }));
    const luego = (antes: ReturnType<typeof foto>, ...user: number[]) =>
      antes.map(({ times }, i) => ({ times: { user: times.user + user[i]!, sys: 0, idle: times.idle + 100 - user[i]! } }));
    const antes = foto(300, 900);
    expect(idleThreads(antes, luego(antes, 100, 100))).toBe(0);
    expect(idleThreads(antes, luego(antes, 0, 100))).toBe(1);
    expect(idleThreads(antes, luego(antes, 50, 0))).toBe(1.5);
    expect(idleThreads(antes, antes)).toBe(0); // sin tiempo entre las dos, no se inventa nada
  });

  it('a Vitest se le pide la caché; a lo demás y a quien ya decide, nada', () => {
    expect(turnCommand(['npx', 'vitest', 'run', 'packages/core'])).toEqual(['npx', 'vitest', 'run', 'packages/core', '--experimental.fsModuleCache']);
    expect(turnCommand(['npx', 'tsc', '--noEmit'])).toEqual(['npx', 'tsc', '--noEmit']);
    const sin = ['npx', 'vitest', 'run', '--experimental.fsModuleCache=false'];
    expect(turnCommand(sin)).toEqual(sin);
  });

  it('un turno de un proceso muerto se recupera; el de uno vivo se respeta', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orbit-turnos-test-'));
    writeFileSync(join(dir, '0.turno'), '999999999');
    expect(await withTurn(dir, () => 'pasa', { free: () => 1, waitMs: 1, tries: 3 })).toBe('pasa');
    writeFileSync(join(dir, '0.turno'), String(process.pid));
    await expect(withTurn(dir, () => 'no', { free: () => 1, waitMs: 1, tries: 3 })).rejects.toThrow('sin turno');
  });
});
