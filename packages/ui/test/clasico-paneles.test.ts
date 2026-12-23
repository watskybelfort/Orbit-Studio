/**
 * «Clásico» no cambia de aspecto, tampoco en los paneles que la v4 rehízo por dentro:
 * lo que gana en cada pieza es lo que llevaba la v3.24 (medido contra ella, con el mismo
 * proyecto y la misma ventana).
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { styleOf, type Path } from './painted';
import { readText } from './read-source';

const WINDOW: Path = ['.workspace', 'section.iw.popup', '.iw-body'];
const classic = (path: Path, property: string) => styleOf('dark', [...WINDOW, ...path], property, { style: 'classic' });

describe('Clásico, como en la v3.24', () => {
  it.each([
    ['una escena de Live', ['.live', '.live-columns', '.live-column', 'button.live-pad'], { 'border-radius': '8px', height: '78px', padding: '9px 11px' }],
    ['«Parar todo»', ['.live', '.live-bar', 'button.live-stop'], { 'border-radius': '6px', height: '24px', 'font-size': '10px' }],
    ['un dato de Info', ['.pinfo', '.pinfo-stats', '.pinfo-stat'], { 'border-radius': '8px', padding: '7px 9px' }],
    ['un campo de Info', ['.pinfo', '.pinfo-list', '.pinfo-field', 'input'], { 'border-radius': '6px', padding: '6px 8px', 'font-size': '12px' }],
    ['las herramientas de Automatización', ['.automation', '.ebar', '.ebar-tools', '.au-tools'], { 'border-radius': '7px', padding: '2px' }],
    ['el nombre en la barra', ['.audio-editor', '.ebar', '.ebar-title'], { 'font-size': '12px' }],
  ] as [string, Path, Record<string, string>][])('%s', (_, path, expected) => {
    for (const [property, value] of Object.entries(expected)) expect(classic(path, property), property).toBe(value);
  });

  it('la hoja de Clásico no toca Suave', () => {
    const css = readText(join(__dirname, '../src/theme/clasico.css')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[\s\S]*?\n\}/g, '');
    for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) expect(selector!.trim()).toMatch(/^html\[data-style='classic'\]/);
  });

  // Un `<Button>` sin su clase de antes sale con la forma nueva también en Clásico.
  it('en estos paneles, cada pieza del kit dice cómo era', () => {
    const src = join(__dirname, '../src/editors');
    for (const dir of ['live', 'history', 'lfo', 'graph', 'automation', 'audio', 'project-info', 'prompter', 'bar'])
      for (const file of readdirSync(join(src, dir)).filter((f) => f.endsWith('.tsx')))
        for (const [tag] of readText(join(src, dir, file)).matchAll(/<(?:Button|IconButton|Segmented|PopupButton)\b[\s\S]*?\n?\s*\/?>\s*(?=\n|<|\{)/g))
          expect(tag, `${dir}/${file}`).toContain('classic=');
  });
});
