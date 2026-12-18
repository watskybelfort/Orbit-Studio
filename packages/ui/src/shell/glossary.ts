/**
 * Glosario de la interfaz: qué palabras se quedan en inglés, cuáles se
 * traducen y qué sinónimos tiene cada acción al buscarla.
 *
 * Módulo puro. Lo leen dos sitios:
 *
 * - La paleta (`palette/search.ts`), con `synonymsOf`: quien escribe «pitch»,
 *   «tune» o «autotune» busca lo mismo que quien escribe «afinar», y quien
 *   viene de FL escribe «warp» o «stretch» para lo que aquí es «cuadrar».
 * - `test/glossary.test.ts`, con `TRANSLATED_TERMS`: recorre el texto visible de
 *   los archivos de la interfaz que ya están limpios y falla si vuelve a entrar
 *   un término de la lista de traducir. Así el glosario no se degrada en la
 *   siguiente ronda.
 *
 * La regla de nombres de las VENTANAS (Playlist, Channel Rack, Piano Roll y
 * Mixer se llaman como en FL) vive en `window-catalog.ts`. El Browser no: es
 * un panel, y en español salía como un texto sin traducir (C-14 del crítico);
 * ahora es el «Navegador», con «browser» en sus alias.
 */

/**
 * Términos de oficio que se quedan en inglés porque el usuario los busca así
 * (y así los lee en FL, en un plugin o en un tutorial).
 */
export const KEPT_TERMS: readonly string[] = [
  '808',
  'BPM',
  'Mute',
  'Solo',
  'LUFS',
  'stems',
  'MIDI',
  'Playlist',
  'Channel Rack',
  'Piano Roll',
  'Mixer',
];

/**
 * Términos que se traducen. `term` es lo que NO debe salir como texto visible;
 * `es` es lo que va en su lugar. El término original puede quedar en el
 * tooltip («Rejilla (Snap)») para quien lo busque con el nombre de FL.
 */
export const TRANSLATED_TERMS: readonly { term: string; es: string }[] = [
  { term: 'Arrangement', es: 'Versión del arreglo' },
  { term: 'Stretch', es: 'Estirar' },
  { term: 'Reverse', es: 'Invertir' },
  { term: 'Fade in', es: 'Entrada suave' },
  { term: 'Fade out', es: 'Salida suave' },
  { term: 'TAP', es: 'Marcar tempo' },
  { term: 'Snap', es: 'Rejilla' },
  { term: 'Presets', es: 'Preajustes' },
  { term: 'Layouts', es: 'Organizar' },
  { term: 'Teleprompter', es: 'Apuntador de letras' },
  { term: 'Mutear', es: 'Silenciar' },
  { term: 'Plugins JS', es: 'Mis plugins' },
];

/*
 * Notación de notas (la regla; antes colgaba de una constante NOTE_NAMING que
 * nadie leía, H18 de la auditoría 2026-12-17): en español en todo lo que se LEE en pantalla —Do, Re, Mi…,
 * «Re menor», «Do5»—, con una sola fuente en core (`KEY_ROOT_NAMES` y sus
 * funciones `keyRootName`, `spanishKeyName`, `midiNoteName`). Va también en el
 * teclado del Piano Roll: solo se rotula el Do de cada octava, y «Do5» cabe de
 * sobra en sus 64 px, así que no hace falta la letra ni por espacio.
 *
 * La letra («C5», «F#m») se queda para lo que es DATO, no lectura: la API de
 * Claude (`noteToMidi`), los tags de los packs y el texto que se guarda al
 * analizar audio en versiones antiguas. Cuando uno de esos llega a la pantalla
 * se traduce al pintarlo (`summaryKeyName`, `keyTagLabel`), sin tocar el dato.
 */

/**
 * Grupos de sinónimos para buscar. Todo en minúsculas y sin acentos (la paleta
 * normaliza la consulta igual). Un término puede llevar espacios.
 */
export const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['afinar', 'autotune', 'auto-tune', 'tune', 'pitch', 'tonalidad', 'afinacion', 'melodyne'],
  ['grabar', 'rec', 'record', 'voz', 'toma', 'vocal'],
  ['cuadrar', 'warp', 'stretch', 'tempo', 'estirar', 'time stretch'],
  ['importar', 'cargar', 'traer', 'abrir audio', 'beat', 'instrumental'],
  ['mezcla', 'mixer', 'mezclar', 'mix', 'mezclador'],
  ['arreglo', 'playlist', 'arrangement', 'cancion'],
  ['ritmos', 'channel rack', 'pasos', 'step'],
  ['notas', 'piano roll', 'melodia'],
  ['sonidos', 'browser', 'biblioteca', 'libreria', 'samples'],
  ['exportar', 'render', 'bounce'],
  ['master', 'masterizar', 'lufs', 'loudness'],
  ['enfoque', 'zen', 'compacto'],
  ['organizar', 'layout', 'layouts', 'escritorio', 'distribuir'],
  ['ayuda', 'guia', 'tutorial', 'help'],
  ['apuntador', 'teleprompter', 'prompter', 'letra', 'lyrics'],
  ['escenas', 'live', 'directo', 'session', 'pads'],
  // v3.20 (docs/AUTOTUNE.md §3): grabar con el efecto puesto («Grabar con
  // autotune», «Efectos de entrada»), la toma impresa y su voz cruda, y el modo
  // Directo del Autotune. Quien viene de Reaper lo busca como «input fx»; de
  // un estudio, como «imprimir». Ningún término empieza por «grabar», «voz» o
  // «toma»: con la búsqueda por prefijo, esas consultas tan comunes se
  // llenarían de esto.
  ['efectos de entrada', 'entrada', 'input fx', 'imprimir', 'impreso', 'print'],
  ['impresa', 'cruda', 'raw', 'printed', 'seca', 'sin efectos'],
  ['modo directo', 'baja latencia', 'low latency', 'latencia', 'tiempo real'],
];

/**
 * Los sinónimos de una consulta ya normalizada (sin ella misma).
 *
 * Casa si la consulta ES uno de los términos, o si tiene al menos tres letras y
 * es el principio de uno («afi» ya trae lo de afinar). Con menos de tres, «re»
 * casaría con «rec», «record» y «render» y la lista se llenaría de ruido.
 */
export function synonymsOf(query: string): string[] {
  const q = query.trim();
  if (q === '') return [];
  const out = new Set<string>();
  for (const group of SYNONYM_GROUPS) {
    const hit = group.some((term) => term === q || (q.length >= 3 && term.startsWith(q)));
    if (!hit) continue;
    for (const term of group) if (term !== q) out.add(term);
  }
  return [...out];
}
