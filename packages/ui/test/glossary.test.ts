/**
 * El glosario no se degrada: los términos que se traducen no vuelven a salir
 * como texto visible en los archivos de la interfaz que ya están limpios.
 *
 * Se lee la FUENTE (convención del repo: sin jsdom) y se mira solo lo que ve el
 * usuario: el texto entre etiquetas JSX y los atributos `title`, `aria-label`,
 * `label` y `placeholder`, sin comentarios. La lista de archivos crece a medida
 * que cada editor se pasa al glosario (Playlist, Editor de audio, transporte…).
 */
import { describe, expect, it } from 'vitest';
import { KEPT_TERMS, SYNONYM_GROUPS, TRANSLATED_TERMS, synonymsOf } from '../src/shell/glossary';
import { readSource } from './read-source';

const CLEAN_FILES = [
  'shell/MenuBar.tsx',
  'shell/menu-model.ts',
  'shell/menu-list.tsx',
  'shell/StudioNavigation.tsx',
  'shell/window-catalog.ts',
  'shell/shortcuts-catalog.ts',
  'shell/editor-guides.ts',
  'palette/default-commands.ts',
  // Paquete G (tanda 2): grabar en el transporte y la Playlist.
  'editors/playlist/Playlist.tsx',
  'editors/playlist/clip-actions.ts',
  'shell/Transport.tsx',
  'shell/RecordMenu.tsx',
  'shell/transport-menus.ts',
  // Paquete J (tanda 2): inicio, guía, Ajustes → Grabación y el Editor de canal.
  'shell/StudioGuide.tsx',
  'shell/StartDialog.tsx',
  'shell/WorkspaceWelcome.tsx',
  'settings/RecordingSection.tsx',
  'settings/SettingsPanel.tsx',
  'editors/channel/ChannelEditor.tsx',
  'editors/channel/ParamControl.tsx',
  'editors/channel/SoundTab.tsx',
  'editors/channel/FxTab.tsx',
  'editors/fx-chain/FxChain.tsx',
  'plugin-window/PluginWindow.tsx',
  'plugin-window/bodies/FxBody.tsx',
  'plugin-window/bodies/Sidechain.tsx',
  'editors/channel/MixTab.tsx',
  // Paquete H (tanda 2): Editor de audio y «Afinar al tema».
  'editors/audio/AudioEditor.tsx',
  'editors/audio/TunePanel.tsx',
  'editors/audio/VocalNotesView.tsx',
];

/** Comentarios fuera: ahí el término en inglés explica de dónde viene algo. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
}

/** Texto visible: cadenas de UI y texto entre etiquetas. */
function visibleText(src: string): string[] {
  const code = stripComments(src);
  const out: string[] = [];
  // Propiedades de texto que acaban en pantalla.
  for (const m of code.matchAll(/\b(?:label|title|what|name|purpose|placeholder|aria-label)\s*[:=]\s*(['"`])((?:(?!\1).)*)\1/g)) {
    out.push(m[2]!);
  }
  // Texto JSX entre etiquetas.
  for (const m of code.matchAll(/>([^<>{}]+)</g)) {
    if (m[1]!.trim()) out.push(m[1]!);
  }
  // `tr(es, en)`: la frase en español es la que tiene que respetar el glosario
  // (la inglesa usa los términos de oficio en inglés a propósito).
  for (const m of code.matchAll(/\btr\(\s*(['"`])((?:(?!\1).)*)\1/g)) {
    out.push(m[2]!);
  }
  return out;
}

describe('glosario', () => {
  it('ningún término se queda en inglés y se traduce a la vez', () => {
    const kept = KEPT_TERMS.map((t) => t.toLowerCase());
    for (const { term } of TRANSLATED_TERMS) expect(kept).not.toContain(term.toLowerCase());
  });

  for (const file of CLEAN_FILES) {
    it(`${file} no muestra términos que se traducen`, () => {
      const texts = visibleText(readSource(file));
      expect(texts.length, 'el extractor no encontró texto: revisar el patrón').toBeGreaterThan(0);
      for (const { term, es } of TRANSLATED_TERMS) {
        const re = new RegExp(`\\b${term}\\b`);
        const hit = texts.find((t) => re.test(t));
        expect(hit, `«${term}» → «${es}»`).toBeUndefined();
      }
    });
  }

  it('los sinónimos van en las dos direcciones y no se incluyen a sí mismos', () => {
    expect(synonymsOf('pitch')).toContain('afinar');
    expect(synonymsOf('afinar')).toContain('pitch');
    expect(synonymsOf('afinar')).not.toContain('afinar');
    expect(synonymsOf('rec')).toContain('grabar');
    expect(synonymsOf('warp')).toContain('cuadrar');
  });

  it('con menos de tres letras solo vale el término exacto', () => {
    expect(synonymsOf('re')).toEqual([]);
    expect(synonymsOf('afi')).toContain('autotune');
  });

  it('los grupos están normalizados (minúsculas, sin acentos), como la consulta', () => {
    for (const group of SYNONYM_GROUPS) {
      for (const term of group) expect(term).toBe(term.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
    }
  });
});
