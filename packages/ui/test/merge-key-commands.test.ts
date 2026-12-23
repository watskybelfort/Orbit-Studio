/**
 * Todo lo que se arrastra viaja por la sala como «poner un valor» (V24-13).
 *
 * Un despacho con `mergeKey` es un gesto: una ráfaga que vale por UN paso de
 * Deshacer. En sala, si su comando no está en la tabla de core
 * (`command-writes.ts`), manda una entrada por fotograma y, al cruzarse con lo
 * de otra persona, le borra el Deshacer. Así se quedó atrás la «Fuerza» del
 * Autotune: nadie se acordó de la sala al añadir el control.
 *
 * ¿Falla aquí tu despacho nuevo? Dale su fila en `FIELDS`. Si el comando lo arma
 * otra función, añade un ejemplo suyo en `ARMADOS`. Si no es una ráfaga sino
 * cambios sueltos que comparten deshacer, va en `SUELTOS`.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from '@babel/core';
import { describe, expect, it } from 'vitest';
import {
  PRISMA_PRESETS, channelParamCommand, channelSwingCommand, commandWrites, createChannel, createEmptyProject, createLfo, defaultEffectParams, noteEditCommands, paramRefCommand, rotate, setsValues, shiftVelocity,
  type Command, type EffectSlot, type Note, type ParamRef, type Project,
} from '@orbit/core';
import { stateCommand } from '../src/plugin-window/slot-state';
import { paramCommand, type SlotAddress } from '../src/editors/autotune/autotune-actions';
import { strengthCommand } from '../src/editors/autotune/simple-model';
import { patchSlotCommand } from '../src/editors/fx-chain/chain-address';
import { readText } from './read-source';

type Node = { type: string; [key: string]: unknown };

const SRC = join(import.meta.dirname, '../src');

const isNode = (value: unknown): value is Node => typeof (value as Node | null)?.type === 'string';
const property = (object: unknown, name: string): Node | undefined =>
  isNode(object) && object.type === 'ObjectExpression'
    ? (object['properties'] as Node[]).find((p) => (p['key'] as { name?: string } | undefined)?.name === name)
    : undefined;

function walk(node: Node, visit: (node: Node) => void): void {
  visit(node);
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child, visit);
  }
}

/** ¿Alguna rama de `node` es un objeto con `mergeKey`? `{ label, mergeKey }`, o `k ? { … } : { … }`. */
const carriesMergeKey = (node: Node): boolean =>
  node.type === 'ConditionalExpression'
    ? carriesMergeKey(node['consequent'] as Node) || carriesMergeKey(node['alternate'] as Node)
    : isNode(node) && node.type === 'ObjectExpression' && (node['properties'] as Node[]).some((p) => {
        let found = false;
        walk(p, (n) => { found ||= (n['key'] as { name?: string } | undefined)?.name === 'mergeKey'; });
        return found;
      });

/** Los tipos de comando que se leen a la vista, o null si el comando lo arma otra función. */
function commandTypes(command: Node | undefined): string[] | null {
  const type = property(command, 'type')?.['value'] as Node | undefined;
  if (typeof type?.['value'] !== 'string') return null;
  if (type['value'] !== 'batch') return [type['value']];
  const commands = property(command, 'commands')?.['value'] as Node | undefined;
  if (commands?.type !== 'ArrayExpression') return null;
  const types = (commands['elements'] as Node[]).map(commandTypes);
  return types.includes(null) ? null : types.flatMap((t) => t!);
}

const parse = (code: string, tsx: boolean): Node =>
  (parseSync(code, {
    babelrc: false, configFile: false,
    parserOpts: { sourceType: 'module', plugins: tsx ? ['typescript', 'jsx'] : ['typescript'] },
  }) as unknown as { program: Node }).program;

/** Los despachos con `mergeKey` de un archivo: sus tipos, o null si no están a la vista. */
function gestures(code: string, tsx: boolean): (string[] | null)[] {
  const found: (string[] | null)[] = [];
  walk(parse(code, tsx), (node) => {
    const callee = node['callee'] as { property?: { name?: string } } | undefined;
    if (node.type !== 'CallExpression' || callee?.property?.name !== 'dispatch') return;
    const args = node['arguments'] as Node[];
    if (args[1] && carriesMergeKey(args[1])) found.push(commandTypes(args[0]));
  });
  return found;
}

/** Los parches de `code` que mandan un objeto entero, con todo lo demás dentro: `{ params: { ...x, [key]: v } }`. */
function wholePatches(code: string, tsx: boolean): string[] {
  const found: string[] = [];
  walk(parse(code, tsx), (node) => {
    const patch = property(node, 'patch')?.['value'] as Node | undefined;
    if (patch?.type !== 'ObjectExpression') return;
    for (const field of patch['properties'] as Node[]) {
      const value = field['value'];
      if (!isNode(value) || value.type !== 'ObjectExpression') continue;
      if ((value['properties'] as Node[]).some((p) => p.type === 'SpreadElement')) found.push((field['key'] as { name: string }).name);
    }
  });
  return found;
}

/** Un proyecto con un Autotune en cada cadena, un LFO y una sección con su clip. */
function project(): Project {
  const p = createEmptyProject('Tema');
  const slot = (): EffectSlot => ({ id: 'at', kind: 'autotune', enabled: true, mix: 1, params: { ...defaultEffectParams('autotune') } });
  p.channels['voz'] = {
    id: 'voz', name: 'Voz', kind: 'synth', color: 'red', volume: 0.8, pan: 0, mute: false, solo: false, mixerTrack: 1,
    params: { cutoff: 1000 }, bend: 0, fx: [slot(), null, null, null],
  };
  p.channelOrder.push('voz');
  p.mixer[1]!.slots[0] = slot();
  p.mixer[1]!.inputSlots = [slot(), null, null, null];
  p.lfos['lfo'] = { ...createLfo({ kind: 'mixer', trackIndex: 1, param: 'volume' }), id: 'lfo' };
  p.sections['coro'] = { id: 'coro', arrangementId: p.activeArrangementId, name: 'Coro', start: 0, length: 8 };
  p.clips['clip'] = { id: 'clip', kind: 'pattern', playlistTrackId: 'x', start: 0, length: 8, muted: false };
  return p;
}

const CADENAS: SlotAddress[] = [
  { chain: 'insert', trackIndex: 1, slotIndex: 0 },
  { chain: 'input', trackIndex: 1, slotIndex: 0 },
  { chain: 'channel', channelId: 'voz', slotIndex: 0 },
];

/** Lo que puede mover un mando MIDI o la rueda: uno de cada clase de destino. */
const DESTINOS: ParamRef[] = [
  { kind: 'transport', param: 'tempo' },
  { kind: 'transport', param: 'swing' },
  { kind: 'channel', channelId: 'voz', param: 'cutoff' },
  { kind: 'channelMix', channelId: 'voz', param: 'volume' },
  { kind: 'channelMix', channelId: 'voz', param: 'bend' },
  { kind: 'channelFx', channelId: 'voz', slotIndex: 0, param: 'speed' },
  { kind: 'mixer', trackIndex: 1, param: 'volume' },
  { kind: 'effect', trackIndex: 1, slotIndex: 0, param: 'speed' },
];

const NOTAS: Note[] = [0, 1, 2].map((start) => ({ id: `n${start}`, key: 60, start, duration: 1, velocity: 0.8, pan: 0, slide: false }));

/** Los archivos que despachan un comando que arma otra función, con un ejemplo de cada uno. */
const ARMADOS: Record<string, (p: Project) => (Command | null)[]> = {
  'editors/autotune/AutotunePanel.tsx': () => CADENAS.map((a) => paramCommand(a, 'speed', 30)),
  'editors/autotune/SimpleTune.tsx': () => CADENAS.map((a) => strengthCommand(a, 40)),
  'editors/channel/MixTab.tsx': () => [channelSwingCommand('voz', 0.4)],
  // El nodo de una gráfica mueve dos perillas a la vez.
  'editors/channel/SoundGroups.tsx': () => [{
    type: 'batch', commands: [
      { type: 'setChannelParam', channelId: 'voz', key: 'cutoff', value: 900 },
      { type: 'setChannelParam', channelId: 'voz', key: 'resonance', value: 0.3 },
    ],
  }],
  'editors/fx-chain/chain-compare.ts': () => CADENAS.map((a) => ({ type: 'batch', commands: [patchSlotCommand(a, { enabled: false })] })),
  'editors/fx-chain/FxChain.tsx': () => CADENAS.map((a) => patchSlotCommand(a, { mix: 0.5 })),
  'editors/playlist/SectionLane.tsx': () => [{
    type: 'batch', commands: [
      { type: 'patchSections', patches: [{ id: 'coro', start: 4 }] },
      { type: 'patchClips', patches: [{ id: 'clip', start: 4 }] },
    ],
  }],
  // Una perilla suelta, y una macro con las que lleva.
  'editors/prisma/PrismaPanel.tsx': (p) => {
    const prisma = createChannel('prisma', 1, 'Prisma');
    prisma.prismaPreset = PRISMA_PRESETS.find((preset) => preset.macros[0]?.targets.some((t) => t.layer < 0))!.id;
    p.channels[prisma.id] = prisma;
    return [channelParamCommand(prisma, 'cutoff', 900), channelParamCommand(prisma, 'macro1', 0.9)];
  },
  // Sus perillas, su mezcla y el A/B, que manda en un lote solo lo que cambia de un lado al otro.
  'plugin-window/PluginWindow.tsx': () => CADENAS.flatMap((a) => [
    paramCommand(a, 'speed', 30),
    patchSlotCommand(a, { mix: 0.5 }),
    stateCommand(a, { params: { speed: 10 }, mix: 1 }, [], { params: { speed: 30 }, mix: 0.5 }, 'B'),
  ]),
  // Lo que se repite al dejar la tecla pulsada o girar la rueda: mover notas y su fuerza, sin altas ni bajas.
  'state/edit-notes.ts': () => [rotate(NOTAS, { by: 1, length: 4 }), shiftVelocity(NOTAS, -0.1)].flatMap((after) =>
    noteEditCommands('patron', 'voz', NOTAS, after)),
  'state/live-input.ts': (p) => [paramRefCommand({ kind: 'channelMix', channelId: 'voz', param: 'bend' }, 0.7, p)],
  'state/midi-learn.ts': (p) => DESTINOS.map((ref) => paramRefCommand(ref, 0.7, p)),
};

/**
 * Cambios sueltos que comparten deshacer. Mandan una entrada cada uno, no una por
 * fotograma: en la sala pesan lo que cualquier otro cambio. Probar sonidos en un
 * canal carga una grabación por pulsación. Un redoble cambia a cada clic de rueda,
 * al soltar la barra o al pasar a otro número de golpes: la v3.24 no admite el campo
 * en un parche (`note-repeat.ts`), así que quita y pone la nota.
 */
const SUELTOS = ['browser/sound-actions.ts', 'editors/pianoroll/PianoRoll.tsx', 'editors/rack/ChannelRack.tsx', 'editors/rack/VelocityGraph.tsx'];

/** Editar una lista (añadir notas) está en la tabla, pero no se agrupa: nada la tapa. */
const LISTAS = ['addNotes', 'removeNotes', 'restoreNotes'];

const SOURCES = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replace(/\\/g, '/'))
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => ({ file, code: readText(join(SRC, file)) }));
const FILES = SOURCES.filter(({ code }) => code.includes('mergeKey') && code.includes('dispatch('));

describe('lo que se arrastra se agrupa y conmuta en la sala', () => {
  // Leer con Babel la treintena de archivos que despachan gestos: unos 3 s con el PC cargado.
  it('cada despacho con mergeKey usa un comando de la tabla', { timeout: 30_000 }, () => {
    const uncovered: string[] = [];
    const built = new Set<string>();
    let seen = 0;
    for (const { file, code } of FILES) {
      for (const types of gestures(code, file.endsWith('x'))) {
        seen++;
        if (types === null) {
          if (!SUELTOS.includes(file)) built.add(file);
        } else if (SUELTOS[0] === file) continue;
        else for (const type of types) if (!setsValues(type) || LISTAS.includes(type)) uncovered.push(`${file}: ${type}`);
      }
    }
    expect(uncovered).toEqual([]);
    expect([...built].sort()).toEqual(Object.keys(ARMADOS).sort());
    // Si esto baja de golpe es que el lector dejó de encontrarlos, no que la app se quedara sin controles.
    expect(seen).toBeGreaterThan(40);
  });

  // V24-12: en Prisma y Nova, mover el Cutoff mandaba las 38 perillas, y la que otra
  // persona estuviera moviendo en ese canal volvía a donde estaba.
  it('una perilla manda su valor, y no los de todas', { timeout: 30_000 }, () => {
    const whole = SOURCES.filter(({ code }) => /patch: \{[^}]*\{\s*\.\.\./.test(code))
      .flatMap(({ file, code }) => wholePatches(code, file.endsWith('x')).map((field) => `${file}: ${field}`));
    expect(whole).toEqual([]);
  });

  for (const [file, build] of Object.entries(ARMADOS)) {
    it(`${file}: lo que arma, también`, () => {
      const p = project();
      const commands = build(p);
      expect(commands.length).toBeGreaterThan(0);
      for (const command of commands) {
        const writes = command && commandWrites(p, command);
        expect(writes?.map((w) => w.kind), JSON.stringify(command)).toEqual(writes?.map(() => 'set'));
        expect(writes?.length, JSON.stringify(command)).toBeGreaterThan(0);
      }
    });
  }

  it('el lector ve lo que no está cubierto', () => {
    const read = (code: string) => gestures(code, false);
    expect(read("store.dispatch({ type: 'addClips', clips }, { mergeKey: 'k' })")).toEqual([['addClips']]);
    expect(read("store.dispatch({ type: 'batch', commands: [{ type: 'setTempo', tempo }, { type: 'setRoute' }] }, { mergeKey })")).toEqual([['setTempo', 'setRoute']]);
    expect(read('store.dispatch(build(), key ? { label, mergeKey: key } : { label })')).toEqual([null]);
    expect(read("store.dispatch({ type: 'addClips', clips }, { label })")).toEqual([]);
    expect(wholePatches("store.dispatch({ type: 'patchChannel', patch: { params: { ...channel.params, [key]: v } } })", false)).toEqual(['params']);
    expect(wholePatches("store.dispatch({ type: 'patchChannel', patch: { name, params: { cutoff: 1 } } })", false)).toEqual([]);
  });
});
