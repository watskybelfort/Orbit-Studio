/**
 * Una persona con esta versión y otra con la v3.24 DE VERDAD, en la misma sala y con
 * el servidor de por medio (90 §8.2). Pase lo que pase, las dos tienen el mismo beat.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CollabSession, type CollabSessionOptions } from '@orbit/collab';
import {
  COMMANDS_VERSION, createEmptyProject, defaultEffectParams, ProjectStore, type ChainRef, type Command, type EffectKind, type EffectSlot,
} from '@orbit/core';
import * as v324 from '../../../tools/compat/v324.mjs';
import { startServer, type ServerHandle } from '../src/index';
import { hasta } from './esperar';

const ROOM = 'P7K2RD';
const TRACK: ChainRef = { chain: 'insert', trackIndex: 2 };
const OTHER: ChainRef = { chain: 'insert', trackIndex: 5 };

let dir: string;
let server: ServerHandle;
const open: { destroy(): void }[] = [];

beforeEach(async () => {
  for (const level of ['log', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'orbit-sala-v324-'));
  server = await startServer({ port: 0, host: '127.0.0.1', roomsDir: dir });
});
afterEach(async () => {
  for (const session of open.splice(0)) session.destroy();
  await server.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const slot = (id: string, kind: EffectKind = 'eq'): EffectSlot => ({ id, kind, enabled: true, mix: 1, params: defaultEffectParams(kind) });
const put = (slotIndex: number, id: string, kind?: EffectKind): Command => ({ type: 'setEffect', trackIndex: 2, slotIndex, slot: slot(id, kind) });
const move = (from: number, to: number, slotId: string, into?: ChainRef): Command =>
  ({ type: 'moveEffect', at: TRACK, from, to, slotId, ...(into ? { into } : null) });

async function enter(name: string, opts: Partial<CollabSessionOptions> = {}, old = false) {
  const store = old ? new v324.ProjectStore() : new ProjectStore(createEmptyProject('Sala'));
  const session = new (old ? v324.CollabSession : CollabSession)(store, { user: { name, color: 'red' }, ...opts });
  open.push(session);
  await session.connect(`ws://127.0.0.1:${server.port}`, ROOM);
  return { store, session, leave: () => { open.splice(open.indexOf(session), 1); session.destroy(); } };
}
const ids = ({ store }: { store: ProjectStore }, track = 2) => store.project.mixer[track]!.slots.map((s) => s?.id ?? null).filter(Boolean).join(' ');
const mixer = ({ store }: { store: ProjectStore }) => JSON.stringify(store.project.mixer);

it('quien entra con la v3.24 recibe también lo que se hizo con comandos que no conoce', async () => {
  const now = await enter('Hoy');
  expect(now.session.roomVersion).toBe(COMMANDS_VERSION);
  now.store.dispatch(put(0, 'a'));
  now.store.dispatch(put(1, 'b'));
  now.store.dispatch(move(1, 0, 'b'));
  now.store.dispatch({ type: 'setMeta', patch: { genre: 'trap' } });

  const old = await enter('Vieja', {}, true);
  expect(ids(old)).toBe('b a');
  expect(mixer(old)).toBe(mixer(now));
  await hasta('la sala baja a la versión 1', () => now.session.roomVersion === 1);
  expect(now.session.peers.find((p) => p.user.name === 'Vieja')?.outdated).toBe(true);
  expect(now.session.peers.find((p) => p.isSelf)?.outdated).toBeUndefined();
  // Y a quien ya estaba no le cuesta su Deshacer.
  expect(now.store.undo()).toBe(true);
  expect(now.store.undo()).toBe(true);
  await hasta('el Deshacer llega', () => ids(old) === 'a b');
  expect(mixer(old)).toBe(mixer(now));
});

it('con ella dentro, mover y deshacer le llega dicho a su manera, y lo suyo llega aquí', async () => {
  const now = await enter('Hoy');
  const old = await enter('Vieja', {}, true);
  await hasta('la sala baja a la versión 1', () => now.session.roomVersion === 1);
  now.store.dispatch(put(0, 'a'));
  now.store.dispatch(put(1, 'b'));
  now.store.dispatch(move(0, 0, 'a', OTHER));
  await hasta('el movimiento llega', () => ids(old, 5) === 'a');
  expect(mixer(old)).toBe(mixer(now));
  old.store.dispatch({ type: 'setEffectParam', trackIndex: 5, slotIndex: 0, key: 'midGain', value: 4 });
  await hasta('su giro llega', () => now.store.project.mixer[5]!.slots[0]!.params['midGain'] === 4);
  now.store.undo();
  await hasta('el Deshacer llega', () => ids(old) === 'a b');
  expect(mixer(old)).toBe(mixer(now));

  old.leave();
  await hasta('sin ella, la sala vuelve a la de hoy', () => now.session.roomVersion === COMMANDS_VERSION);
});

it('lo que sale justo cuando ella entra no se pierde para nadie', async () => {
  const now = await enter('Hoy');
  const old = await enter('Vieja', {}, true);
  await hasta('la sala baja a la versión 1', () => now.session.roomVersion === 1);
  now.store.dispatch(put(0, 'a'));
  now.store.dispatch(put(1, 'b'));
  await hasta('llegan los dos', () => ids(old) === 'a b');
  // El aviso de que ha entrado aún no había llegado: se manda como en una sala de hoy.
  (now.session as unknown as { commandsVersion: number }).commandsVersion = COMMANDS_VERSION;
  now.store.dispatch(move(1, 0, 'b'));
  await hasta('el movimiento llega', () => ids(old) === 'b a');
  expect(mixer(old)).toBe(mixer(now));
  // Los dos siguen trabajando sobre lo mismo, y quien movió puede deshacerlo.
  old.store.dispatch({ type: 'setTempo', tempo: 97 });
  await hasta('su tempo llega', () => now.store.project.tempo === 97);
  (now.session as unknown as { commandsVersion: number }).commandsVersion = 1;
  expect(now.store.undo()).toBe(true);
  await hasta('el Deshacer llega', () => ids(old) === 'a b');
  expect(old.store.project.tempo).toBe(97);
});

it('un efecto que ella no tiene no entra en la sala: se dice por qué, y lo demás sigue', async () => {
  const onDenied = vi.fn();
  const now = await enter('Hoy', { onDenied });
  await enter('Vieja', {}, true);
  await hasta('la sala baja a la versión 1', () => now.session.roomVersion === 1);
  now.store.dispatch(put(0, 'a'));
  now.store.dispatch(put(1, 'z', 'de-mañana' as EffectKind));
  expect(ids(now)).toBe('a');
  expect(onDenied.mock.calls[0]![0].reason).toContain('versión anterior de Orbit');
});
