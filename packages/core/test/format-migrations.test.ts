/**
 * Lo que cambia al abrir un proyecto de una versión anterior: en orden, una vez
 * por proyecto y con su marca (`MIGRATIONS`, en `format.ts`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createEmptyProject, migrateProject, MIGRATIONS, parseProject, serializeProject,
  type Migration, type Project,
} from '../src';

/** Un proyecto como los que guardaba la v3.24: sin marcas. */
function old(title = 'Tema'): Project {
  const project = createEmptyProject(title);
  delete project.migrations;
  return project;
}

/** Suma al título: si corriera dos veces, se vería. */
const adds = (id: string): Migration => ({ id, run: (p) => { p.meta.title += `+${id}`; } });

describe('las migraciones al abrir', () => {
  it('corren en orden, una sola vez, y dejan su marca', () => {
    const p = old();
    migrateProject(p, [adds('a'), adds('b')]);
    expect(p.meta.title).toBe('Tema+a+b');
    expect(p.migrations).toEqual(['a', 'b']);
    migrateProject(p, [adds('a'), adds('b')]);
    expect(p.meta.title).toBe('Tema+a+b');
  });

  it('a un proyecto a medio camino le hacen solo lo que le falta', () => {
    const p = old();
    migrateProject(p, [adds('a')]);
    migrateProject(p, [adds('a'), adds('b')]);
    expect(p.meta.title).toBe('Tema+a+b');
  });

  it('un proyecto nuevo nace con todo hecho', () => {
    const p = createEmptyProject('Nuevo');
    expect(p.migrations).toEqual(MIGRATIONS.map((m) => m.id));
    const json = serializeProject(p);
    expect(serializeProject(parseProject(json))).toBe(json);
  });

  it('la marca de una versión más nueva se conserva', () => {
    const p = old();
    p.migrations = ['del-futuro'];
    const saved = JSON.parse(serializeProject(parseProject(JSON.stringify(p)))) as Project;
    expect(saved.migrations).toEqual(['del-futuro', ...MIGRATIONS.map((m) => m.id)]);
  });

  it('unas marcas estropeadas no impiden abrir', () => {
    for (const broken of [null, 7, 'a', { a: 1 }, [null, 3, 'a']]) {
      const json = JSON.stringify({ ...old(), migrations: broken });
      const p = parseProject(json);
      expect(p.migrations!.every((id) => typeof id === 'string')).toBe(true);
    }
  });

  it('ningún id se repite', () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Los proyectos que guardó la v3.24 de verdad.
  const CORPUS = join(import.meta.dirname, '../../engine/test/golden/corpus');
  for (const file of readdirSync(CORPUS).filter((f) => f.endsWith('.orbit'))) {
    it(`${file}: abrirlo dos veces da lo mismo que abrirlo una`, () => {
      const once = serializeProject(parseProject(readFileSync(join(CORPUS, file), 'utf8')));
      expect(JSON.parse(once).migrations).toEqual(MIGRATIONS.map((m) => m.id));
      expect(serializeProject(parseProject(once))).toBe(once);
    });
  }
});
