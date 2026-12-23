/** Formato .orbit: JSON versionado. Los samples van referenciados por hash. */

import { tr } from './i18n';
import type { Project } from './model/types';
import { FORMAT_VERSION } from './model/types';
import { normalizeKeymap } from './model/keymap';
import { BEND_MAX } from './model/paramref';
import { normalizeSlicePoints } from './model/slices';
import { normalizeProjectInputRoutes } from './model/input-routing';
import { normalizeProjectTranscripts } from './model/lyrics';
import { normalizeProjectVocalTune } from './model/vocal-tune';
import { normalizeProjectPrintedTakes } from './model/printed-take';
import { adoptProjectPools, nullPool } from './model/entity-id';
import { settleMovedMacros, settleProjectMacros } from './model/prisma';
import { refreshSlotRefs, withFreshSlotRefs } from './model/slot-ref';
import { findProjectProblems, keepExistingIds } from './model/project-validate';


export const ORBIT_EXTENSION = '.orbit';

/** Un cambio que necesita un proyecto guardado con una versión anterior. */
export interface Migration {
  /** Su marca, que se queda en el archivo. No se reutiliza ni se cambia nunca. */
  id: string;
  run(project: Project): void;
}

/**
 * Lo que cambia al abrir un proyecto de una versión anterior, en este orden.
 * Cada una corre UNA vez por proyecto: su `id` se apunta en
 * `project.migrations`, que viaja con el archivo. Un proyecto nuevo nace con
 * todas apuntadas (`createEmptyProject`): no tiene nada que cambiar.
 *
 * **Para añadir otra:** una línea AL FINAL con un id nuevo, y su función en el
 * módulo del modelo al que toca. Tres reglas:
 *
 * - Recibe el proyecto ya validado y saneado, y lo cambia en el sitio.
 * - Con el mismo proyecto da siempre lo mismo: ni ids al azar ni fechas. En una
 *   sala, cada cliente la corre por su cuenta sobre el mismo snapshot.
 * - La que ya salió en una versión no se toca ni se mueve de sitio. Si estaba
 *   mal, se arregla con otra detrás.
 *
 * No hace falta que aguante repetirse: de eso se encarga la marca. Las pruebas
 * de `format-migrations.test.ts` la recorren solas con los proyectos de la v3.24.
 */
export const MIGRATIONS: readonly Migration[] = [
  // Las curvas y los LFO apuntan al efecto por su id, no por su hueco (PLG-06).
  { id: 'slot-ids', run: refreshSlotRefs },
  // Las perillas de Prisma que llevaba una macro mandan de verdad (V24-02).
  { id: 'prisma-macros', run: settleProjectMacros },
];

/** Corre en orden las que le falten a `project` y las apunta. */
export function migrateProject(project: Project, migrations: readonly Migration[] = MIGRATIONS): void {
  const marks: unknown = project.migrations;
  // Las que no se conocen son de una versión más nueva: se conservan, o al
  // volver a ella se repetirían.
  const done = new Set<string>(Array.isArray(marks) ? marks.filter((id) => typeof id === 'string') : []);
  for (const { id, run } of migrations) {
    if (done.has(id)) continue;
    run(project);
    done.add(id);
  }
  project.migrations = [...done];
}

/** Tipo que el compilador espera de un campo obligatorio del esqueleto. */
type SkeletonKind = 'object' | 'array' | 'string' | 'number';

function matchesKind(value: unknown, kind: SkeletonKind): boolean {
  switch (kind) {
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
  }
}

const SKELETON_KIND_LABEL: Record<SkeletonKind, string> = {
  object: 'un objeto',
  array: 'un array',
  string: 'un string',
  number: 'un número',
};

const SKELETON_KIND_LABEL_EN: Record<SkeletonKind, string> = {
  object: 'an object',
  array: 'an array',
  string: 'a string',
  number: 'a number',
};

export function serializeProject(project: Project): string {
  return JSON.stringify(withFreshSlotRefs(project), null, 1);
}

/**
 * El mismo proyecto sin sangría, para lo que viaja por la red y no lee nadie a
 * mano: el snapshot de una sala de colaboración. La sangría de 1 inflaba el
 * JSON un 66 % (11,65 MB frente a 7,00 MB en el proyecto de la auditoría
 * 2026-12-17, 01-H3), y ese texto va entero a cada peer en cada compactación.
 * `parseProject` lee los dos igual; el `.orbit` en disco sigue con sangría.
 */
export function serializeProjectCompact(project: Project): string {
  return JSON.stringify(withFreshSlotRefs(project));
}

export function parseProject(json: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error(tr('El archivo no es un .orbit válido (JSON corrupto)', 'The file is not a valid .orbit (corrupt JSON)'));
  }
  if (typeof data !== 'object' || data === null) {
    throw new Error(tr('El archivo no es un .orbit válido', 'The file is not a valid .orbit'));
  }
  const p = data as Partial<Project>;
  // Tres casos distintos y tres mensajes distintos: sin versión no es un
  // .orbit; una versión MAYOR viene de una app más nueva (el usuario puede
  // actualizar); cualquier otra no se soporta. Antes los tres decían lo mismo
  // y el de «sin versión» imprimía «undefined», que no le dice nada a nadie.
  const version = p.formatVersion;
  if (typeof version !== 'number' || !Number.isFinite(version)) {
    throw new Error(tr('El archivo no es un .orbit válido: falta la versión de formato', 'The file is not a valid .orbit: the format version is missing'));
  }
  if (version > FORMAT_VERSION) {
    throw new Error(
      tr(
        `El archivo es de una versión más nueva (formato ${version}; esta app lee hasta el ${FORMAT_VERSION})`,
        `The file comes from a newer version (format ${version}; this app reads up to ${FORMAT_VERSION})`,
      ),
    );
  }
  if (version !== FORMAT_VERSION) {
    throw new Error(tr(`Versión de formato no soportada: ${version} (esperada ${FORMAT_VERSION})`, `Unsupported format version: ${version} (expected ${FORMAT_VERSION})`));
  }
  // Esqueleto obligatorio. Antes bastaba con que la clave no fuera `undefined`
  // (un `null`, un número o un string colaban) y faltaban los tres campos de
  // arrangements: sin ellos el archivo pasaba la puerta y reventaba más tarde,
  // dentro del compilador, con un TypeError que no dice nada ("Cannot convert
  // undefined or null to object") o —peor— compilaba sin error y dejaba la
  // canción MUDA. Un .orbit incompleto tiene que fallar AQUÍ y por su nombre.
  for (const [key, kind] of [
    ['id', 'string'], ['meta', 'object'], ['tempo', 'number'],
    ['timeSig', 'object'], ['channels', 'object'], ['channelOrder', 'array'],
    ['patterns', 'object'], ['arrangements', 'object'],
    ['arrangementOrder', 'array'], ['activeArrangementId', 'string'],
    ['playlistTracks', 'object'], ['clips', 'object'], ['markers', 'object'],
    ['mixer', 'array'],
  ] as const) {
    if (!matchesKind(p[key], kind)) {
      throw new Error(tr(
        `.orbit inválido: "${key}" falta o no es ${SKELETON_KIND_LABEL[kind]}`,
        `Invalid .orbit: "${key}" is missing or is not ${SKELETON_KIND_LABEL_EN[kind]}`,
      ));
    }
  }
  // Tipos y referencias PRIMERO, y antes de adoptar los pools: adoptar copia a
  // pools sin prototipo y descarta claves reservadas, así que si se hiciera
  // después un `samples: 42` se habría convertido en un pool vacío y el
  // validador ya no vería el tipo: el archivo inválido pasaría por limpio. El
  // esqueleto ya pasó, pero los campos aditivos, las entidades y los números que
  // van a la línea de tiempo llegaban sin mirar. Ver `model/project-validate.ts`.
  const problemas = findProjectProblems(p as Record<string, unknown>);
  if (problemas.length > 0) {
    const primero = problemas[0]!;
    throw new Error(
      tr(
        `.orbit inválido: "${primero.field}" ${primero.expected}` +
          (problemas.length > 1 ? ` (y ${problemas.length - 1} problema(s) más)` : ''),
        `Invalid .orbit: "${primero.field}" has an invalid value` +
          (problemas.length > 1 ? ` (and ${problemas.length - 1} more problem(s))` : ''),
      ),
    );
  }
  // Los pools pasan a ser SIN PROTOTIPO antes de la primera lectura: `JSON.parse`
  // los deja con `Object.prototype`, así que un archivo (o un log de colaboración)
  // con la clave `__proto__` haría que `arrangements[activeArrangementId]`
  // devolviera el PROTOTIPO en vez de `undefined`. Al copiar a pools nuevos además
  // se descartan los ids reservados: son claves que ningún direccionamiento
  // legítimo puede alcanzar. Ver `model/entity-id.ts`.
  adoptProjectPools(p as Record<string, unknown>);
  // El arrangement activo es el filtro con el que el compilador elige qué pistas
  // suenan en modo canción: apuntando a uno que no existe, la canción queda
  // muda sin que nada avise. Se recoloca al primero del orden que exista de
  // verdad; si no hay ninguno, el archivo no puede sonar y se dice.
  const arrangements = p.arrangements!;
  if (arrangements[p.activeArrangementId!] === undefined) {
    const fallback =
      p.arrangementOrder!.find((id) => arrangements[id] !== undefined) ??
      Object.keys(arrangements)[0];
    if (fallback === undefined) {
      throw new Error(tr('.orbit inválido: "arrangements" está vacío', 'Invalid .orbit: "arrangements" is empty'));
    }
    p.activeArrangementId = fallback;
  }
  // `swing` faltaba en la lista y NO se rellenaba: sin él, `swungStart`
  // produce NaN y corrompe el timing EN SILENCIO (peor que un throw). Se
  // rellena a 0 (recto), que es como sonaba antes de que existiera el swing.
  p.swing ??= 0;
  // `samples` es aditivo (un proyecto sin audio no lo trae); sin él,
  // `registerSample` y el diff revientan al indexar undefined.
  p.samples ??= nullPool();
  // `patternOrder` es de siempre, pero un archivo tocado a mano podría no
  // traerlo: se recupera del orden de las claves en vez de reventar más tarde
  // en removeChannel / diff / encodeMidi con un TypeError sin nombre.
  p.patternOrder ??= Object.keys(p.patterns ?? {});
  // Campos añadidos después (aditivos, sin subir formatVersion): los archivos
  // anteriores simplemente no los traen y arrancan vacíos/planos.
  p.lfos ??= nullPool();
  // Secciones del arreglo (v2.4): aditivas. Un .orbit anterior abre sin forma
  // dibujada, que es exactamente como estaba antes de que existieran.
  p.sections ??= nullPool();
  // Carpetas del rack (v1.5): aditivas, los archivos anteriores no las traen.
  p.channelGroups ??= nullPool();
  p.channelGroupOrder ??= [];
  // Bus de carpeta (v3.6): también aditivo. Una carpeta sin `busTrack` es la de
  // siempre —organización pura— así que un .orbit anterior abre y SUENA igual.
  // El número llega del disco y acaba siendo un índice de pista con el que se
  // compila un canal, así que se sanea aquí: fuera de rango, no entero o el
  // Master (que no es un bus) se borra en vez de viajar al motor. Los flags se
  // normalizan a booleano por lo mismo.
  for (const group of Object.values(p.channelGroups ?? {})) {
    const bus = group.busTrack;
    const valid =
      typeof bus === 'number' &&
      Number.isInteger(bus) &&
      bus > 0 &&
      bus < (p.mixer?.length ?? 0);
    if (valid) group.busTrack = bus;
    else delete group.busTrack;
    if (group.mute === true) group.mute = true;
    else delete group.mute;
    if (group.solo === true) group.solo = true;
    else delete group.solo;
  }
  // Enrutado de entrada (v3.5): aditivo. Un .orbit anterior abre sin rutas y
  // se resuelve a la implícita —el par 1-2— que es como grabó siempre. Y las
  // que vengan se sanean aquí: cada número de una ruta acaba siendo un índice
  // de tabla del kernel o una ganancia, y eso no puede llegar del disco sin
  // mirar. Va DESPUÉS de `playlistTracks` porque comprueba que la pista de
  // cada ruta siga existiendo.
  p.inputRoutes ??= nullPool();
  p.inputRouteOrder ??= [];
  normalizeProjectInputRoutes(p);
  // Letra de los audios y pista del teleprompter: aditivos. Un .orbit anterior
  // abre sin letra y sin teleprompter. Las que vengan se sanean aquí —una mal
  // formada o huérfana se cae ella sola, y un `prompterTrackId` a una pista que
  // no existe se quita—; va después de `samples` y `playlistTracks` porque
  // comprueba contra los dos. Ver `model/lyrics.ts`.
  p.transcripts ??= nullPool();
  normalizeProjectTranscripts(p);
  // Tonalidad del tema y afinaciones de voz (v3.19): aditivas y OPCIONALES —un
  // .orbit anterior abre sin tonalidad y sin afinaciones, y no se rellenan para
  // que guardar uno viejo lo deje igual—. Una tonalidad o afinación rota se cae
  // ella sola; una afinación cuyo clip no existe se poda. Va después de `clips`
  // y `samples` porque comprueba contra los dos. Ver `model/vocal-tune.ts`.
  normalizeProjectVocalTune(p);
  // Efectos de entrada y tomas impresas (v3.20): aditivos y OPCIONALES, con el
  // mismo trato que las afinaciones —una toma rota, o cuyo clip o cuyos samples
  // ya no existen, se cae ella sola— y los `inputSlots` de cada pista a su
  // longitud fija. Ver `model/printed-take.ts`.
  normalizeProjectPrintedTakes(p);
  // Cortes del Slicer: llegan del disco sin garantías (archivo tocado a mano,
  // versión futura) y el motor los usa tal cual, así que se sanean una vez aquí.
  for (const channel of Object.values(p.channels ?? {})) {
    const clean = normalizeSlicePoints(channel.slicePoints);
    if (clean) channel.slicePoints = clean;
    else delete channel.slicePoints;
    // Keymap del multisample: mismo trato que los cortes. Llega del disco sin
    // garantías y el motor lo usa tal cual, así que se sanea una vez aquí —
    // una zona con el rango del revés o apuntando a un sample que no existe no
    // puede llegar viva al kernel. Aditivo: los .orbit anteriores no lo traen.
    const zones = normalizeKeymap(channel.keymap);
    const known = zones?.filter((z) => p.samples?.[z.sampleId] !== undefined);
    if (known && known.length > 0) channel.keymap = known;
    else delete channel.keymap;

    // Rueda de tono (v3.4): un número que llega del disco y va DIRECTO a la
    // altura de cada nota del canal. Un NaN o un 400 aquí no es un canal raro,
    // es un canal mudo —la voz nace a una frecuencia imposible— así que se
    // acota, y el 0 se borra en vez de guardarse: sin doblar es la ausencia
    // del campo, igual que en los .orbit de antes de que existiera.
    if (channel.bend === undefined || !Number.isFinite(channel.bend) || channel.bend === 0) {
      delete channel.bend;
    } else {
      channel.bend = Math.min(BEND_MAX, Math.max(-BEND_MAX, channel.bend));
    }

    // Carpeta que ya no existe: el canal se queda suelto en vez de
    // desaparecer del rack (se pinta por carpeta, y esa no se pinta).
    if (channel.groupId !== undefined && !p.channelGroups?.[channel.groupId]) {
      delete channel.groupId;
    }
  }
  for (const [indice, track] of (p.mixer ?? []).entries()) {
    // Campos de las pistas que llegaron despues del archivo: se RELLENAN con su
    // default explicito, no se rechazan. "No hay EQ" es 0 dB, "no hay envio" es
    // una lista vacia y "no hay a donde enrutar" es null -que es lo que el master
    // ya era-, no un NaN por leer undefined donde el motor espera un numero.
    track.eqLow ??= 0;
    track.eqMid ??= 0;
    track.eqHigh ??= 0;
    // routeTo NO es lo mismo en todos: el master no desemboca en ninguna pista
    // (null) y un insert desemboca en el master (0). Poner null en un insert lo
    // deja sin ruta y el AUDIO SE PIERDE entero, que es peor que un default mal
    // puesto: por eso la migración copia la que hace `createMixerTrack`.
    track.routeTo ??= indice === 0 ? null : 0;
    track.sends ??= [];
  }
  // Referencias de las listas de orden. Una entrada que ya no existe —un patrón
  // que alguien quitó del JSON a mano— se quita, y si la lista se queda VACÍA con
  // el pool lleno se rehace desde el pool: una lista de orden vacía deja la
  // canción muda o el rack en blanco, que es peor que un archivo raro. Solo en
  // las tres que deciden qué se ve y suena; el orden de carpetas y de rutas se
  // queda como venga (vacío = sin carpetas, que es una manera válida de tener
  // un proyecto).
  const rehacerSiQuedaVacia = (orden: string[], pool: Record<string, unknown>): string[] => {
    const existentes = keepExistingIds(orden, pool);
    return existentes.length > 0 || Object.keys(pool).length === 0 ? existentes : Object.keys(pool);
  };
  p.channelOrder = rehacerSiQuedaVacia(p.channelOrder ?? [], p.channels ?? {}) as typeof p.channelOrder;
  p.patternOrder = rehacerSiQuedaVacia(p.patternOrder ?? [], p.patterns ?? {}) as typeof p.patternOrder;
  p.arrangementOrder = rehacerSiQuedaVacia(p.arrangementOrder ?? [], p.arrangements ?? {}) as typeof p.arrangementOrder;
  p.channelGroupOrder = keepExistingIds(p.channelGroupOrder ?? [], p.channelGroups ?? {}) as typeof p.channelGroupOrder;
  p.inputRouteOrder = keepExistingIds(p.inputRouteOrder ?? [], p.inputRoutes ?? {}) as typeof p.inputRouteOrder;
  // Al final, con el proyecto ya entero y sano.
  migrateProject(p as Project);
  // Y no solo una vez: un proyecto puede volver a la v3.24 y de allí otra vez aquí.
  settleMovedMacros(p as Project);
  return p as Project;
}
