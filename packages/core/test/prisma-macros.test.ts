/** Las macros de Prisma mueven sus perillas, y la perilla manda (V24-02). */

import { describe, expect, it } from 'vitest';
import {
  applyCommand, channelParamCommand, createChannel, createEmptyProject, findPrismaPreset, INSTRUMENT_PARAMS, paramRefCommand,
  parseProject, PRISMA_PRESETS, prismaMacroOf, prismaPresetParams, prismaPresetRawParams, serializeProject,
  type Channel, type PrismaPreset,
} from '../src/index';

const withPreset = (preset: PrismaPreset) => {
  const project = createEmptyProject('Prisma');
  const channel = createChannel('prisma', 0, 'Prisma');
  channel.prismaPreset = preset.id;
  channel.params = prismaPresetParams(preset);
  project.channels[channel.id] = channel;
  project.channelOrder.push(channel.id);
  return { project, channel };
};
const targets = PRISMA_PRESETS.flatMap((preset) =>
  preset.macros.flatMap((m, i) => m.targets.filter((t) => t.layer < 0).map((t) => ({ preset, key: `macro${i + 1}`, m, t }))),
);

describe('cargar un preset', () => {
  it('cada perilla que lleva una macro nace donde esa macro dice, exacta', () => {
    expect(targets.length).toBeGreaterThan(500);
    for (const { preset, m, t } of targets) {
      expect(prismaPresetRawParams(preset)[t.param], `${preset.id} ${t.param}`).toBe(t.min + (t.max - t.min) * m.value);
      expect(prismaMacroOf(preset, t.param)).toBe(m);
    }
  });

  it('ninguna macro saca a su perilla de su recorrido, y ninguna perilla la llevan dos', () => {
    for (const { preset, t } of targets) {
      const spec = INSTRUMENT_PARAMS.prisma.find((s) => s.key === t.param)!;
      for (const v of [t.min, t.max]) {
        expect(v).toBeGreaterThanOrEqual(spec.min);
        expect(v).toBeLessThanOrEqual(spec.max);
      }
      expect(preset.macros.filter((m) => m.targets.some((x) => x.layer < 0 && x.param === t.param))).toHaveLength(1);
    }
  });
});

describe('girar una macro', () => {
  const { preset, key, m, t } = targets.find((x) => x.t.param === 'cutoff')!;
  const turn = (channel: Channel, project: ReturnType<typeof withPreset>['project'], value: number) =>
    applyCommand(project, channelParamCommand(channel, key, value));

  it('mueve la macro y sus perillas en un solo paso, y Deshacer las devuelve', () => {
    const { project, channel } = withPreset(preset);
    const before = { ...channel.params };
    const inverse = turn(channel, project, 1);
    expect(channel.params[key]).toBe(1);
    expect(channel.params['cutoff']).toBe(t.max);
    applyCommand(project, inverse);
    expect(channel.params).toEqual(before);
  });

  it('por muchas vueltas que dé, la perilla acaba donde dice la macro', () => {
    const { project, channel } = withPreset(preset);
    for (let i = 0; i < 200; i++) turn(channel, project, (i * 0.37) % 1);
    turn(channel, project, m.value);
    expect(channel.params).toEqual(prismaPresetParams(preset));
  });

  it('lo girado a mano se queda: la macro lo mueve desde donde está, sin salirse', () => {
    const { project, channel } = withPreset(preset);
    channel.params['cutoff'] = 150;
    turn(channel, project, m.value + 0.01);
    expect(channel.params['cutoff']).toBeCloseTo(150 + (t.max - t.min) * 0.01, 6);
    turn(channel, project, 0);
    expect(channel.params['cutoff']).toBeGreaterThanOrEqual(20);
  });

  it('un mando MIDI hace lo mismo que la perilla del panel', () => {
    const { project, channel } = withPreset(preset);
    applyCommand(project, paramRefCommand({ kind: 'channel', channelId: channel.id, param: key }, 1, project)!);
    expect(channel.params['cutoff']).toBe(t.max);
  });

  it('las demás perillas, y las de otros instrumentos, van solas', () => {
    const { channel } = withPreset(preset);
    expect(channelParamCommand(channel, 'cutoff', 300).type).toBe('setChannelParam');
    expect(channelParamCommand(createChannel('nova', 0, 'Nova'), 'macro1', 0.3).type).toBe('setChannelParam');
  });
});

describe('abrir un proyecto de la v3.24', () => {
  const old = (cutoff: number) => {
    const { preset } = targets.find((x) => x.t.param === 'cutoff')!;
    const { project, channel } = withPreset(preset);
    channel.params['cutoff'] = cutoff;
    delete project.migrations;
    return { text: serializeProject(project), id: channel.id, preset };
  };

  it('la perilla pisada pasa a marcar lo que sonaba, una sola vez', () => {
    const { text, id, preset } = old(20000);
    const opened = parseProject(text);
    expect(opened.channels[id]!.params).toEqual(prismaPresetParams(findPrismaPreset(preset.id)!));
    // Desde ahí manda la perilla: guardar y volver a abrir no la devuelve.
    opened.channels[id]!.params['cutoff'] = 150;
    expect(parseProject(serializeProject(opened)).channels[id]!.params['cutoff']).toBe(150);
  });
});

// La v3.24 abre y guarda lo de aquí, y allí la macro manda siempre: suena lo que dice ella, esté la perilla donde esté.
describe('una macro girada en la v3.24', () => {
  const { preset, key } = targets.find((x) => x.t.param === 'cutoff')!;
  const knobs = targets.filter((x) => x.preset === preset && x.key === key).map((x) => x.t);
  const raw = (channel: Channel, value: number) => ({ type: 'setChannelParam', channelId: channel.id, key, value }) as const;
  /** Lo que hace la v3.24 con el archivo: cambia ese número y deja lo demás. */
  const turnedInV324 = (json: string, channelId: string, value: number): string => {
    const file = JSON.parse(json) as ReturnType<typeof parseProject>;
    file.channels[channelId]!.params[key] = value;
    return JSON.stringify(file);
  };

  it('al volver, sus perillas están donde dice; abrir dos veces da lo mismo que una', () => {
    const { project, channel } = withPreset(preset);
    const back = parseProject(turnedInV324(serializeProject(project), channel.id, 1));
    for (const t of knobs) expect(back.channels[channel.id]!.params[t.param], t.param).toBe(t.max);
    const once = serializeProject(back);
    expect(serializeProject(parseProject(once))).toBe(once);
  });

  it('sin tocar la macro, la perilla movida a mano aquí se queda', () => {
    const { project, channel } = withPreset(preset);
    channel.params['cutoff'] = 777;
    const other = Object.keys(channel.params).find((k) => /^macro\d$/.test(k) && k !== key)!;
    const file = JSON.parse(serializeProject(project)) as typeof project;
    file.channels[channel.id]!.params[other] = 0.123;
    expect(parseProject(JSON.stringify(file)).channels[channel.id]!.params['cutoff']).toBe(777);
  });

  it('en una sala llega la macro sola: se lleva sus perillas, y Deshacer las devuelve', () => {
    const { project, channel } = withPreset(preset);
    channel.params['cutoff'] = 777;
    const before = serializeProject(project);
    const inverse = applyCommand(project, raw(channel, 1));
    for (const t of knobs) expect(channel.params[t.param], t.param).toBe(t.max);
    const after = serializeProject(project);
    const redo = applyCommand(project, inverse);
    expect(serializeProject(project)).toBe(before);
    applyCommand(project, redo);
    expect(serializeProject(project)).toBe(after);
  });

  it('un lote que falla a medias deja la perilla movida a mano donde estaba', () => {
    const { project, channel } = withPreset(preset);
    channel.params['cutoff'] = 777;
    const before = serializeProject(project);
    expect(() => applyCommand(project, {
      type: 'batch', commands: [channelParamCommand(channel, key, 1), { type: 'setSwing', swing: 9 }],
    })).toThrow();
    expect(serializeProject(project)).toBe(before);
  });

  it('un preset cargado allí, que no trae apuntado nada, suena aquí como allí', () => {
    const { project, channel } = withPreset(preset);
    const params = Object.fromEntries(Object.entries(prismaPresetParams(preset)).filter(([k]) => !k.endsWith('At')));
    params['cutoff'] = Math.round(params['cutoff']!) + 3;
    applyCommand(project, { type: 'patchChannel', channelId: channel.id, patch: { prismaPreset: preset.id, params } });
    expect(project.channels[channel.id]!.params).toEqual(prismaPresetParams(preset));
  });
});
