import { describe, expect, it } from 'vitest';
import { fuzzyScore, normalize, searchCommands } from '../src/palette/search';
import type { PaletteCommand } from '../src/palette/registry';

function cmd(id: string, title: string, group = 'Ver', keywords?: string): PaletteCommand {
  return { id, title, group, ...(keywords ? { keywords } : null), run: () => {} };
}

const COMMANDS: PaletteCommand[] = [
  cmd('ver.playlist', 'Abrir la Playlist'),
  cmd('ver.pianoroll', 'Abrir el Piano Roll'),
  cmd('ver.mixer', 'Abrir el Mixer'),
  cmd('archivo.guardar-como', 'Guardar proyecto como…', 'Archivo'),
  cmd('archivo.guardar', 'Guardar proyecto', 'Archivo'),
  cmd('archivo.exportar', 'Exportar…', 'Archivo', 'wav mp3 stems render'),
];

const titles = (list: PaletteCommand[]) => list.map((c) => c.title);

describe('fuzzyScore', () => {
  it('casa por subsecuencia, no solo por prefijo', () => {
    expect(fuzzyScore('piano roll', 'pr')).not.toBeNull();
    expect(fuzzyScore('piano roll', 'prl')).not.toBeNull();
  });

  it('no casa si falta una letra o van en otro orden', () => {
    expect(fuzzyScore('piano roll', 'px')).toBeNull();
    expect(fuzzyScore('piano roll', 'rp')).toBeNull();
  });

  it('lo seguido puntúa más que lo repartido', () => {
    const seguido = fuzzyScore('piano', 'pia')!;
    const repartido = fuzzyScore('perdido en la mar', 'pia')!;
    expect(seguido).toBeGreaterThan(repartido);
  });

  it('caer en principio de palabra puntúa más que en medio', () => {
    const inicioDePalabra = fuzzyScore('orbit prisma', 'op')!;
    const enMedio = fuzzyScore('orbit espuma', 'op')!;
    expect(inicioDePalabra).toBeGreaterThan(enMedio);
  });

  it('la consulta vacía no descarta nada', () => {
    expect(fuzzyScore('lo que sea', '')).toBe(0);
  });
});

describe('searchCommands', () => {
  it('encuentra por iniciales de palabra', () => {
    expect(titles(searchCommands(COMMANDS, 'pr'))[0]).toBe('Abrir el Piano Roll');
  });

  it('encuentra sin acentos y sin mayúsculas', () => {
    expect(normalize('Automatización')).toBe('automatizacion');
    expect(titles(searchCommands(COMMANDS, 'EXPORT'))).toContain('Exportar…');
  });

  it('busca también en los sinónimos, pero pesan menos que el título', () => {
    const found = titles(searchCommands(COMMANDS, 'stems'));
    expect(found).toContain('Exportar…');
  });

  it('lo más específico gana: "guardar" antes que "guardar como"', () => {
    const found = titles(searchCommands(COMMANDS, 'guardar proyecto'));
    expect(found[0]).toBe('Guardar proyecto');
  });

  it('sin consulta, los últimos usados salen primero', () => {
    const found = titles(searchCommands(COMMANDS, '', { recent: ['ver.mixer', 'archivo.guardar'] }));
    expect(found.slice(0, 2)).toEqual(['Abrir el Mixer', 'Guardar proyecto']);
  });

  it('la recencia solo desempata: no adelanta a quien casa mejor', () => {
    // "mixer" no casa mejor con "pia" que el Piano Roll por mucho que se use.
    const found = titles(searchCommands(COMMANDS, 'pia', { recent: ['ver.mixer'] }));
    expect(found[0]).toBe('Abrir el Piano Roll');
  });

  it('respeta el tope de resultados', () => {
    expect(searchCommands(COMMANDS, '', { limit: 2 })).toHaveLength(2);
  });

  it('lo que no casa se queda fuera', () => {
    expect(searchCommands(COMMANDS, 'zzzz')).toEqual([]);
  });
});

describe('coincidencia real, sinónimos y recientes (crítico #11)', () => {
  function recent(name: string, path: string): PaletteCommand {
    return {
      id: `archivo.reciente.${path}`,
      title: `Abrir reciente: ${name}`,
      group: 'Archivo',
      strictName: name,
      run: () => {},
    };
  }

  const FLOW: PaletteCommand[] = [
    cmd('grabar.voz', 'Grabar voz en su pista', 'Grabar', 'voz vocal toma rec record cantar rap micro'),
    cmd('audio.afinar-al-tema', 'Afinar al tema…', 'Audio', 'afinar autotune pitch tonalidad escala voz acordes'),
    cmd('audio.cuadrar-al-proyecto', 'Cuadrar al proyecto…', 'Audio', 'cuadrar warp stretch tempo bpm loop'),
    cmd('ver.audioEditor', 'Abrir Editor de audio', 'Ver', 'clip de audio recortar afinar sample editor onda'),
    cmd('ver.playlist', 'Abrir Playlist', 'Ver', 'arreglo arrangement cancion timeline'),
    cmd('archivo.importar-audio', 'Importar audio…', 'Archivo', 'beat instrumental loop wav mp3'),
    recent('besame bb.orbit', 'C:\\Users\\yo\\Music\\Proyectos\\pitch\\besame bb.orbit'),
    recent('tune up.orbit', 'C:\\beats\\tune up.orbit'),
    recent('voz final.orbit', 'D:\\voz final.orbit'),
  ];

  it('«pitch», «tune» y «autotune» llevan a Afinar, no a los recientes', () => {
    for (const q of ['pitch', 'autotune']) {
      const found = searchCommands(FLOW, q);
      expect(found[0]?.id, q).toBe('audio.afinar-al-tema');
      expect(found.some((c) => c.id.includes('besame')), q).toBe(false);
    }
    // «tune» sí casa con el reciente «tune up»: su NOMBRE lo dice. Pero Afinar
    // tiene que salir también.
    const tune = searchCommands(FLOW, 'tune').map((c) => c.id);
    expect(tune).toContain('audio.afinar-al-tema');
    expect(tune.some((id) => id.includes('besame'))).toBe(false);
  });

  it('«grabar», «rec» y «voz» llevan a Grabar voz', () => {
    for (const q of ['grabar', 'rec', 'voz']) {
      expect(searchCommands(FLOW, q)[0]?.id, q).toBe('grabar.voz');
    }
  });

  it('«warp», «stretch» y «tempo» llevan a Cuadrar al proyecto', () => {
    for (const q of ['warp', 'stretch', 'tempo']) {
      expect(searchCommands(FLOW, q)[0]?.id, q).toBe('audio.cuadrar-al-proyecto');
    }
  });

  it('«arreglo» encuentra la Playlist aunque se llame como en FL', () => {
    expect(searchCommands(FLOW, 'arreglo')[0]?.id).toBe('ver.playlist');
  });

  it('un reciente solo sale si lo escrito está en su nombre (no en su ruta)', () => {
    expect(searchCommands(FLOW, 'besame').map((c) => c.id)).toEqual([
      'archivo.reciente.C:\\Users\\yo\\Music\\Proyectos\\pitch\\besame bb.orbit',
    ]);
    // «music» está en la ruta del reciente, no en su nombre.
    expect(searchCommands(FLOW, 'music').some((c) => c.strictName !== undefined)).toBe(false);
    // Ni «reciente», que está en el título de todos pero no en ningún nombre.
    expect(searchCommands(FLOW, 'rec').some((c) => c.strictName !== undefined)).toBe(false);
    // Las iniciales no valen para un reciente: «bb» no es «besame bb» por casualidad.
    expect(searchCommands(FLOW, 'bsm')).toEqual([]);
  });

  it('las palabras clave casan por principio de palabra, no por letras sueltas', () => {
    // «tmln» está como subsecuencia en «timeline», pero nadie la escribe así.
    expect(searchCommands(FLOW, 'tmln').map((c) => c.id)).not.toContain('ver.playlist');
    expect(searchCommands(FLOW, 'timel')[0]?.id).toBe('ver.playlist');
  });

  it('la coincidencia directa gana al sinónimo', () => {
    // «audio» está en el título de Importar audio y de Editor de audio.
    const top = searchCommands(FLOW, 'audio').slice(0, 2).map((c) => c.id).sort();
    expect(top).toEqual(['archivo.importar-audio', 'ver.audioEditor']);
  });

  it('una palabra entera no casa por letras sueltas en el título si ya casa de verdad en otro', () => {
    // «Tu nueva escena» lleva t·u·n·e en orden; «tune» es un sinónimo de afinar
    // y casa de verdad con el comando que lo dice, así que la subsecuencia no
    // cuenta (crítico #11: la lista se llenaba de ruido).
    const list = [
      cmd('ruido', 'Tu nueva escena', 'Ver'),
      cmd('afinar', 'Afinar al tema…', 'Audio', 'afinar autotune pitch'),
    ];
    expect(searchCommands(list, 'tune').map((c) => c.id)).toEqual(['afinar']);
    // Con tres letras o menos, las iniciales siguen valiendo.
    expect(searchCommands(list, 'tne').map((c) => c.id)).toContain('ruido');
  });
});
