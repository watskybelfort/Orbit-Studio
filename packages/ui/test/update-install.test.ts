import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@orbit/core';
import { downloadUpdate, megabytes, restartToUpdate, updateCard, useUpdateInstall, watchUpdate, type UpdateStage } from '../src/state/update-install';

const base = { version: '4.1.0', local: '4.0.0', mode: 'app' as const, busy: false };
const card = (stage: UpdateStage, over: Partial<typeof base | { mode: 'link' }> = {}) => updateCard(stage, { ...base, ...over });
const actions = (c: ReturnType<typeof card>) => [c.primary?.action, ...c.rest.map((b) => b.action)];

afterEach(() => {
  setLocale('es');
  vi.unstubAllGlobals();
});

describe('INS-20: qué dice la tarjeta', () => {
  it('sin clave no ofrece actualizar desde aquí: lleva a la descarga', () => {
    expect(actions(card({ at: 'offer' }))).toEqual(['download', 'page', 'later']);
    expect(actions(card({ at: 'offer' }, { mode: 'link' }))).toEqual(['page', 'later']);
  });

  it('con algo sonando, grabando o exportando no deja reiniciar', () => {
    expect(card({ at: 'ready' }, { busy: true })).toMatchObject({ body: 'Se instala cuando pares.', primary: { disabled: true } });
    expect(card({ at: 'ready' }).primary?.disabled).toBe(false);
    expect(card({ at: 'closing' }).primary?.disabled).toBe(true);
  });

  it('con la firma mal no invita ni a reintentar ni a bajarla de otro sitio', () => {
    const c = card({ at: 'failed', reason: 'signature' });
    expect(actions(c)).toEqual([undefined, 'later']);
    expect(c.body).toContain('no se ha instalado nada');
    for (const reason of ['network', 'damaged', 'space']) expect(actions(card({ at: 'failed', reason }))).toEqual(['download', 'page', 'later']);
  });

  it('el progreso va de 0 a 1 y los MB, en su idioma', () => {
    expect(card({ at: 'downloading', done: 2.1e6, total: 3.4e6 })).toMatchObject({ body: '2,1\u00a0MB de 3,4\u00a0MB' });
    expect(card({ at: 'downloading', done: 5, total: 4 }).progress).toBe(1);
    expect(card({ at: 'downloading', done: 0, total: 0 }).progress).toBe(0);
    setLocale('en');
    expect(megabytes(201.8e6)).toBe('201.8\u00a0MB');
  });
});

describe('el recorrido, con un main de mentira', () => {
  let progress: (p: { done: number; total: number }) => void;
  let stayed: () => void;
  const update = {
    mode: vi.fn(async () => 'app' as const),
    justUpdated: vi.fn(async () => false),
    download: vi.fn(async (): Promise<{ ok: boolean; reason?: string }> => ({ ok: true })),
    install: vi.fn(async () => true),
    onProgress: (cb: typeof progress) => ((progress = cb), () => undefined),
    onStayed: (cb: typeof stayed) => ((stayed = cb), () => undefined),
  };
  const at = () => useUpdateInstall.getState().stage;
  beforeEach(() => {
    vi.stubGlobal('window', { orbit: { update } });
    useUpdateInstall.setState({ stage: { at: 'offer' }, mode: 'link' });
    watchUpdate();
  });

  it('baja, queda lista, reinicia, y si la persona se queda vuelve a estar lista', async () => {
    const p = downloadUpdate('4.1.0');
    expect(at().at).toBe('downloading');
    progress({ done: 1, total: 2 });
    expect(at()).toEqual({ at: 'downloading', done: 1, total: 2 });
    await p;
    expect(at().at).toBe('ready');
    progress({ done: 2, total: 2 }); // uno que llega tarde no la devuelve a «bajando»
    expect(at().at).toBe('ready');
    await restartToUpdate('C:\\beats\\x.orbit');
    expect(update.install).toHaveBeenCalledWith('C:\\beats\\x.orbit');
    expect(at().at).toBe('closing');
    stayed();
    expect(at().at).toBe('ready');
    expect(useUpdateInstall.getState().mode).toBe('app');
  });

  it('cancelar no es un fallo; lo demás se dice', async () => {
    update.download.mockResolvedValueOnce({ ok: false, reason: 'cancelled' });
    await downloadUpdate('4.1.0');
    expect(at()).toEqual({ at: 'offer' });
    update.download.mockResolvedValueOnce({ ok: false, reason: 'signature' });
    await downloadUpdate('4.1.0');
    expect(at()).toEqual({ at: 'failed', reason: 'signature' });
    update.install.mockResolvedValueOnce(false);
    await restartToUpdate(null);
    expect(at()).toEqual({ at: 'failed', reason: 'damaged' });
  });
});

it('la tarjeta no sale grabando ni salta mientras suena', () => {
  const src = readFileSync(new URL('../src/shell/UpdateCard.tsx', import.meta.url), 'utf8');
  expect(src).toContain('if (!wanted || !seen || taking) return null;');
  expect(src).toContain('else if (!busy) setSeen(true);');
});
