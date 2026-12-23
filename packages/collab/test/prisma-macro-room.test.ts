/** Una v3.24 en la sala gira una macro de Prisma: manda la macro sola, y las perillas que lleva se mueven aquí en todos. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createChannel, findPrismaPreset, type Command } from '@orbit/core';
import { room } from './room';

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] }));
afterEach(() => vi.useRealTimers());

const channel = { ...createChannel('prisma', 0, 'Prisma'), id: 'pr' };
const preset = findPrismaPreset(channel.prismaPreset)!;
const index = preset.macros.findIndex((m) => m.targets.some((t) => t.layer < 0));
const knob = preset.macros[index]!.targets.find((t) => t.layer < 0)!;
const macro: Command = { type: 'setChannelParam', channelId: 'pr', key: `macro${index + 1}`, value: 1 };
const byHand: Command = { type: 'setChannelParam', channelId: 'pr', key: knob.param, value: (knob.min + knob.max) / 2 };

/** Lo que apunta en la sala una v3.24: su comando, tal cual. */
const fromV324 = (r: ReturnType<typeof room>, cmd: Command) =>
  r.b.doc.getArray('commands').push([{ cmd, origin: 'local', user: 'C', client: 99, seq: 1 }]);

for (const [ca, cb] of [[1, 2], [2, 1]] as const) {
  it(`la macro sola mueve sus perillas en los dos (${ca}/${cb})`, () => {
    const r = room(ca, cb);
    r.a.store.dispatch({ type: 'addChannel', channel: structuredClone(channel) });
    r.settle();
    fromV324(r, macro);
    r.settle();
    for (const { store } of [r.a, r.b]) expect(store.project.channels['pr']!.params[knob.param]).toBe(knob.max);
    r.equal();
  });

  it(`cruzada con la perilla girada a mano, los dos acaban igual (${ca}/${cb})`, () => {
    const r = room(ca, cb);
    r.a.store.dispatch({ type: 'addChannel', channel: structuredClone(channel) });
    r.settle();
    r.a.store.dispatch(byHand);
    fromV324(r, macro);
    r.settle();
    r.equal();
  });
}
