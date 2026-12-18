import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '@orbit/core';
import { localizedDefaultName } from '../src/i18n/default-names';

afterEach(() => setLocale('es'));

describe('nombres de fábrica traducidos al vuelo (crítico C-14)', () => {
  it('un proyecto empezado en español, abierto en inglés', () => {
    const en = (n: string) => localizedDefaultName(n, 'en');
    expect(en('Patrón 1')).toBe('Pattern 1');
    expect(en('Pista 12')).toBe('Track 12');
    expect(en('Arreglo 1')).toBe('Arrangement 1');
    expect(en('Canal 4')).toBe('Insert 4');
    expect(en('Nuevo proyecto')).toBe('New project');
    expect(en('Voz')).toBe('Vocals');
    expect(en('Voz · toma 3')).toBe('Vocals · take 3');
    expect(en('Voz · toma 3 (cruda)')).toBe('Vocals · take 3 (raw)');
    expect(en('Dobles · toma recuperada')).toBe('Doubles · recovered take');
    expect(en('Patrón 1 (copia)')).toBe('Pattern 1 (copy)');
    expect(en('Mi idea (copia)')).toBe('Mi idea (copy)');
  });

  it('y al revés: empezado en inglés, abierto en español (también «Insert N» de antes)', () => {
    const es = (n: string) => localizedDefaultName(n, 'es');
    expect(es('Pattern 2')).toBe('Patrón 2');
    expect(es('Track 1')).toBe('Pista 1');
    expect(es('Insert 7')).toBe('Canal 7');
    expect(es('Vocals · take 1')).toBe('Voz · toma 1');
  });

  it('un nombre que puso el usuario sale tal cual', () => {
    for (const name of ['Patrón loco', 'Mi beat', 'Kick 01', '808', 'Track 1 bueno', 'Drums', 'Lead · toma x']) {
      expect(localizedDefaultName(name, 'en')).toBe(name);
      expect(localizedDefaultName(name, 'es')).toBe(name);
    }
    // Su propia base sí se respeta dentro de una toma: «Lead» no se toca.
    expect(localizedDefaultName('Lead · toma 2', 'en')).toBe('Lead · take 2');
  });

  it('sin idioma explícito usa el de la interfaz', () => {
    setLocale('en');
    expect(localizedDefaultName('Patrón 1')).toBe('Pattern 1');
    setLocale('es');
    expect(localizedDefaultName('Pattern 1')).toBe('Patrón 1');
  });
});

describe('dónde se usa', () => {
  it('el título de la ventana traduce el título de fábrica y ya no enseña la carpeta (C-23)', async () => {
    const { projectWindowTitle } = await import('../src/state/project-file');
    setLocale('en');
    expect(projectWindowTitle({ title: 'Nuevo proyecto', path: null, recovered: false, dirty: false })).toBe(
      'New project — Orbit Studio',
    );
    expect(projectWindowTitle({ title: 'x', path: 'C:\\Users\\alguien\\beats\\tema.orbit', recovered: false, dirty: false })).toBe(
      'tema — Orbit Studio',
    );
  });

  it('el monitor nombra la pista del mixer en el idioma de la interfaz', async () => {
    const { trackLabel } = await import('../src/monitor/monitor-model');
    setLocale('en');
    expect(trackLabel({ mixer: [{ name: 'Master' }, { name: 'Canal 1' }] } as never, 1)).toBe('1 · Insert 1');
  });
});
