/** Lo que enseña una lista con buscador: lo último usado, los grupos y el orden al escribir. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECENT_SHOWN, RECENT_TITLE, searchPresets, searchRows, type SearchRow } from '../src/kit/search';
import { channelMenu } from '../src/editors/rack/instrument-menu';
import { effectMenu } from '../src/editors/mixer/effect-groups';

const ROWS: SearchRow[] = [
  { id: 'a', label: 'Sala corta', group: 'Reverb' },
  { id: 'b', label: 'Sala larga', group: 'Reverb' },
  { id: 'c', label: 'De-esser suave', group: 'Voz', detail: 'Quita las eses' },
  { id: 'd', label: 'Pegada', group: 'Batería' },
  { id: 'e', label: 'Sala secreta', group: 'Sonidos', onlyFound: true },
];
const ids = (query: string, rules = {}) => searchRows(ROWS, query, rules).flatMap((g) => g.rows.map((r) => r.item.id));

describe('sin nada escrito', () => {
  it('por grupos, como venían, y sin lo que solo sale buscando', () => {
    expect(searchRows(ROWS, ' ').map((g) => [g.group, g.rows.length])).toEqual([['Reverb', 2], ['Voz', 1], ['Batería', 1]]);
  });

  it('lo último usado va arriba, en su orden, y no se repite debajo', () => {
    const groups = searchRows(ROWS, '', { recent: ['d', 'ya-no-existe', 'e', 'b'] });
    expect(groups[0]).toMatchObject({ group: RECENT_TITLE });
    expect(groups[0]!.rows.map((r) => r.item.id)).toEqual(['d', 'b']);
    expect(groups.flatMap((g) => g.rows.map((r) => r.item.id))).toEqual(['d', 'b', 'a', 'c']);
    // Los puestos siguen lo que se ve: por ahí van las flechas.
    expect(groups.flatMap((g) => g.rows.map((r) => r.at))).toEqual([0, 1, 2, 3]);
  });

  it('suben pocos: el resto sigue en su sitio', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: String(i), label: `Fila ${i}`, group: 'G' }));
    expect(searchRows(many, '', { recent: many.map((r) => r.id).reverse() })[0]!.rows).toHaveLength(RECENT_SHOWN);
  });
});

describe('al escribir', () => {
  it('una sola lista; haberlo usado solo desempata', () => {
    expect(searchRows(ROWS, 'sala')).toHaveLength(1);
    expect(ids('sala')).toEqual(['a', 'b', 'e']);
    expect(ids('sala', { recent: ['b'] })).toEqual(['b', 'a', 'e']);
    expect(ids('peg', { recent: ['a', 'b'] })).toEqual(['d']);
  });

  it('con guion, sin él y por lo que dice la segunda línea', () => {
    for (const typed of ['de-esser', 'eses']) expect(ids(typed), typed).toEqual(['c']);
    expect(ids('pe-gada')).toEqual(['d']);
  });

  it('por letras sueltas solo si nada casa', () => {
    expect(ids('pgd')).toEqual(['d']);
    expect(ids('zzz')).toEqual([]);
  });
});

describe('las listas de la app', () => {
  it('un efecto recién puesto sale arriba, también en una pista de voz', () => {
    for (const voice of [false, true]) {
      const [first] = effectMenu({ voice, recent: ['vinyl'] });
      expect(first!.rows.map((r) => r.item.id)).toEqual(['vinyl']);
    }
  });

  it.each([
    ['808', 'sub808'], ['bajo', 'sub808'], ['bateria', 'drums'], ['hihat', 'drums'], ['wav', 'sampler'],
    ['saw', 'supersaw'], ['chop', 'slicer'], ['voz', 'vox'], ['rhodes', 'prisma'], ['prisma', 'prisma'],
  ])('«%s» en «+ Añadir canal» da %s', (typed, kind) => {
    expect(channelMenu({ query: typed })[0]!.rows[0]!.item.kind).toBe(kind);
  });
});

describe('los sonidos de Nova y Prisma', () => {
  const sound = (id: string, name: string, ...tags: string[]) => ({ id, name, tags, pack: 'Orbit' });
  it('el que se llama así, antes que el que lo lleva de etiqueta; sin nada, todos y en su orden', () => {
    const list = [sound('1', 'Neón', 'pad oscuro'), sound('2', 'Pad de cristal'), sound('3', 'Campana')];
    expect(searchPresets(list, 'pad').map((p) => p.id)).toEqual(['2', '1']);
    expect(searchPresets(list, '')).toEqual(list);
  });
});

describe('la memoria', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('se guarda por lista y trae la de la paleta de antes', async () => {
    vi.resetModules();
    const saved: Record<string, unknown>[] = [];
    vi.stubGlobal('window', {
      orbit: {
        settings: {
          get: async () => ({ paletteRecent: ['ver.mixer', 7], recentPicks: { effects: ['eq'], roto: 'no' } }),
          set: async (patch: Record<string, unknown>) => void saved.push(patch),
        },
      },
    });
    const { loadRecentPicks, recentPicks, rememberPick } = await import('../src/kit/recent-picks');
    await loadRecentPicks();
    expect(recentPicks('commands')).toEqual(['ver.mixer']);
    rememberPick('effects', 'delay');
    rememberPick('effects', 'eq');
    expect(recentPicks('effects')).toEqual(['eq', 'delay']);
    expect(recentPicks('commands')).toEqual(['ver.mixer']);
    expect(saved.at(-1)).toEqual({ recentPicks: { commands: ['ver.mixer'], effects: ['eq', 'delay'], roto: [] } });
  });
});
