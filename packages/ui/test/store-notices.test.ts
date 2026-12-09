/**
 * Los avisos que nacen como campo de texto en su store (recuperación de la
 * grabación de pista, error y recuperación del grabador, recuperación del
 * Editor de audio) salen por la cola de avisos: fijos, con «Entendido», cada
 * uno con su clave, y se retiran cuando su fuente los vacía.
 *
 * Stores de zustand de verdad y la cola real (`state/toasts.ts`), sin DOM.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { create } from 'zustand';
import { NOTICE_ACK_LABEL, bridgeStoreNotice, noticeFromStore } from '../src/state/store-notices';
import { runToastAction, useToasts } from '../src/state/toasts';

function source(key: string, kind: 'warning' | 'error' = 'warning') {
  const store = create<{ notice: string | null }>(() => ({ notice: null }));
  const dismiss = () => store.setState({ notice: null });
  return { store, bridge: noticeFromStore(store, (s) => s.notice, key, kind, dismiss) };
}

const byKey = (key: string) => useToasts.getState().toasts.find((t) => t.dedupeKey === key);

afterEach(() => useToasts.setState({ toasts: [] }));

describe('avisos de un store en la cola de avisos', () => {
  it('el texto del store sale como aviso fijo con «Entendido», que vacía el store', () => {
    const { store, bridge } = source('a');
    const off = bridgeStoreNotice(bridge);
    expect(byKey('a')).toBeUndefined();
    store.setState({ notice: 'La toma se conservó en disco.' });
    const t = byKey('a')!;
    expect(t).toMatchObject({ text: 'La toma se conservó en disco.', kind: 'warning', sticky: true });
    expect(t.actions.map((x) => x.label)).toEqual([NOTICE_ACK_LABEL]);
    runToastAction(t.id);
    expect(store.getState().notice).toBeNull();
    expect(byKey('a')).toBeUndefined();
    off();
  });

  it('si la fuente lo vacía por su cuenta, el aviso se retira; uno nuevo actualiza el mismo hueco', () => {
    const { store, bridge } = source('b', 'error');
    const off = bridgeStoreNotice(bridge);
    store.setState({ notice: 'No se pudo abrir el micro' });
    expect(byKey('b')!.kind).toBe('error');
    store.setState({ notice: 'Otro error' });
    expect(useToasts.getState().toasts.filter((t) => t.dedupeKey === 'b').map((t) => t.text)).toEqual(['Otro error']);
    store.setState({ notice: null });
    expect(byKey('b')).toBeUndefined();
    off();
  });

  it('dos fuentes conviven en la cola en vez de taparse', () => {
    const one = source('uno');
    const two = source('dos');
    const offs = [bridgeStoreNotice(one.bridge), bridgeStoreNotice(two.bridge)];
    one.store.setState({ notice: 'Toma de pista' });
    two.store.setState({ notice: 'Toma de micro' });
    expect(useToasts.getState().toasts.map((t) => t.text).sort()).toEqual(['Toma de micro', 'Toma de pista']);
    runToastAction(byKey('dos')!.id);
    expect(one.store.getState().notice).toBe('Toma de pista');
    expect(byKey('uno')).toBeDefined();
    offs.forEach((off) => off());
  });

  it('un aviso que ya estaba al montar se publica; tras la baja, los cambios no llegan', () => {
    const { store, bridge } = source('c');
    store.setState({ notice: 'Ya estaba' });
    const off = bridgeStoreNotice(bridge);
    expect(byKey('c')!.text).toBe('Ya estaba');
    off();
    store.setState({ notice: 'Después de la baja' });
    expect(byKey('c')!.text).toBe('Ya estaba');
  });
});
