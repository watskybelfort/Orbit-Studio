import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findSettingsSections } from '../src/settings/settings-catalog';
import { filterSettingsItems, filterSettingsSections, type SettingsFilterItem } from '../src/settings/settings-filter';

const h = (text: string): SettingsFilterItem => ({ kind: 'heading', text });
const r = (text: string): SettingsFilterItem => ({ kind: 'row', text });

describe('Ajustes: la búsqueda filtra filas (crítico C-27)', () => {
  const workspace = [
    h('Ventanas y concentración'),
    r('Semáforo macOS Botones a la izquierda'),
    r('Ventana de Orbit Recordar tamaño'),
    h('Al abrir'),
    r('Proyecto al arrancar Último proyecto'),
  ];

  it('sin nada escrito, todo a la vista', () => {
    expect(filterSettingsItems(workspace, '  ')).toEqual([true, true, true, true, true]);
  });

  it('solo quedan las filas que casan, y el título de su grupo', () => {
    expect(filterSettingsItems(workspace, 'semaforo')).toEqual([true, true, false, false, false]);
    expect(filterSettingsItems(workspace, 'ULTIMO proyecto')).toEqual([false, false, false, true, true]);
  });

  it('si ninguna fila casa (la categoría salió por un sinónimo), se enseña entera', () => {
    expect(filterSettingsItems(workspace, 'layout')).toEqual([true, true, true, true, true]);
  });

  it('el idioma vive en la primera categoría, no escondido en «Escritorio»', () => {
    expect(findSettingsSections('idioma').map((s) => s.id)).toContain('appearance');
    expect(findSettingsSections('idioma').map((s) => s.id)).not.toContain('workspace');
    expect(findSettingsSections('english').map((s) => s.id)).toEqual(['appearance']);
    const panel = readFileSync(new URL('../src/settings/SettingsPanel.tsx', import.meta.url), 'utf8');
    const language = panel.indexOf('<LanguageRow />');
    expect(language).toBeGreaterThan(-1);
    expect(panel.lastIndexOf("hidden={visibleSection !== 'appearance'}", language)).toBeGreaterThan(
      panel.lastIndexOf("hidden={visibleSection !== 'workspace'}", language),
    );
  });

  it('el desplegable no encoge por debajo de su opción más larga', () => {
    const css = readFileSync(new URL('../src/settings/settings.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.set-select \{\n(?:\s*\/\*[\s\S]*?\*\/\n)?\s*flex: none;/);
  });
});

describe('Ajustes: la búsqueda mira la categoría entera (crítico ronda 2, C-27)', () => {
  // Apariencia: Idioma es su propia sección, al lado de Color, Estilo y Lectura.
  const appearance: SettingsFilterItem[][] = [
    [h('Idioma'), r('Idioma Español English Al cambiarlo, Orbit recarga la interfaz idioma language')],
    [h('Color y transparencia'), r('Tema Oscuro Claro Acrílico'), r('Color de acento')],
    [h('Estilo y movimiento'), r('Animaciones')],
    [h('Lectura y tamaño'), r('Tamaño del texto'), r('Escala de la interfaz')],
  ];

  it('buscar «idioma» deja solo la sección de Idioma', () => {
    const result = filterSettingsSections(appearance, 'idioma');
    expect(result.map((s) => s.section)).toEqual([true, false, false, false]);
    expect(result[0]!.items).toEqual([true, true]);
    expect(result[1]!.items).toEqual([false, false, false]);
  });

  it('una palabra que casa en dos secciones deja las dos, cada una con lo suyo', () => {
    const result = filterSettingsSections(appearance, 'tamaño');
    expect(result.map((s) => s.section)).toEqual([false, false, false, true]);
    expect(result[3]!.items).toEqual([true, true, false]);
    const color = filterSettingsSections(appearance, 'color');
    expect(color.map((s) => s.section)).toEqual([false, true, false, false]);
  });

  it('sin nada escrito, o si no casa ninguna fila de la categoría, todo a la vista', () => {
    for (const q of ['', 'zzz']) {
      const result = filterSettingsSections(appearance, q);
      expect(result.every((s) => s.section && s.items.every(Boolean))).toBe(true);
    }
  });

  it('el panel usa el filtro de la categoría, no el de cada sección', () => {
    const src = readFileSync(new URL('../src/settings/SettingsPanel.tsx', import.meta.url), 'utf8');
    expect(src).toContain('filterSettingsSections(items, query)');
  });
});
