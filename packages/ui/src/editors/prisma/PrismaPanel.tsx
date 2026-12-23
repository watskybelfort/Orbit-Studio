/**
 * Panel de Orbit Prisma — el instrumento grande de presets.
 *
 * Tres zonas y un teclado:
 *
 * - **Izquierda**: el filtro. Buscador (nombre, tags y pack, sin acentos),
 *   selector de pack y las 16 categorías con su cuenta. Con más de cien
 *   sonidos, lo que se necesita no es una lista: es llegar rápido a la parte
 *   de la lista que importa.
 * - **Centro**: los presets del filtro, agrupados por categoría cuando no hay
 *   una elegida. Un clic carga; con "audición al pasar" basta con recorrer la
 *   lista con el ratón o con las flechas.
 * - **Derecha**: el sonido cargado. Primero las OCHO macros con el nombre que
 *   les pone el preset, luego de qué capas está hecho, y debajo las 38
 *   perillas del canal por secciones. Se generan desde `INSTRUMENT_PARAMS`,
 *   así que un parámetro nuevo aparece aquí solo con declararlo.
 *
 * Cargar un preset es UN comando (un `batch` con el `patchChannel` que trae el
 * id, los params completos y, si procede, el nombre del canal), así que entra
 * y sale con Ctrl+Z de una pieza. Y como las perillas de Prisma son ABSOLUTAS,
 * al cargar se ven moverse todas hasta donde el sonido funciona: lo que marcan
 * es lo que suena, no un multiplicador de algo invisible.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHANNEL_SWING,
  INSTRUMENT_PARAMS,
  PRISMA_CATEGORIES,
  PRISMA_CATEGORY_LABELS,
  PRISMA_ENGINE_LABELS,
  PRISMA_MACROS,
  PRISMA_PRESETS,
  channelParamCommand,
  findPrismaPreset,
  formatPan,
  formatPercent,
  midiNoteName,
  ownSwing,
  paramKeyLabel,
  paramLabel,
  paramOptionLabel,
  paramShortLabel,
  paramTooltip,
  prismaMacroLabel,
  prismaPacks,
  prismaMacroOf,
  prismaPresetParams,
  tr,
  trCount,
  formatUnit,
  type Channel,
  type ParamSpec,
  type PrismaCategory,
  type PrismaLayer,
  type PrismaPreset,
  type Project,
} from '@orbit/core';
import { PopupButton } from '../../kit';
import { searchPresets } from '../../kit/search';
import { ensureAudioReady, store } from '../../state/app';
import { previewNote, useActiveKeys } from '../../state/active-notes';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { Knob } from '../../widgets/Knob';
import { paramKnob } from '../../widgets/param-knob';
import { MenuPortal } from '../../widgets/MenuPortal';
import { useParamMenu } from '../../widgets/use-param-menu';
import { IconChevron, IconPlay } from '../../icons';
import './prisma.css';

/** Valor del filtro de pack cuando no filtra nada. */
const ALL_PACKS = '\0todos';

/** Octavas que enseña el teclado de audición. */
const KEY_OCTAVES = 3;

/**
 * Cómo se reparten las 38 perillas del canal. El orden es el de la cabeza al
 * trabajar: de qué nota sale el sonido, por qué filtro pasa, cómo entra y sale,
 * qué lo mueve y con qué carácter termina.
 */
const SECTIONS: { title: string; hint: string; keys: string[] }[] = [
  {
    title: tr('Afinación y voces', 'Tuning & voices'),
    hint: tr('Dónde suena el preset y cuántas voces lo engordan', 'Where the preset sits and how many voices thicken it'),
    keys: ['level', 'octave', 'semi', 'fine', 'glide', 'voiceMode', 'unison', 'uniDetune', 'uniWidth'],
  },
  {
    title: tr('Filtro', 'Filter'),
    hint: tr(
      'Filtro común a todas las capas (cada capa lo desplaza en octavas)',
      'Filter shared by every layer (each layer offsets it in octaves)',
    ),
    keys: ['filterType', 'cutoff', 'resonance', 'filterEnv', 'keytrack'],
  },
  {
    title: tr('Envolvente', 'Envelope'),
    hint: tr(
      'Amplitud: las capas la escalan con sus propios multiplicadores',
      'Amplitude: the layers scale it with their own multipliers',
    ),
    keys: ['attack', 'decay', 'sustain', 'release'],
  },
  {
    title: tr('Modulación', 'Modulation'),
    hint: tr('Segunda envolvente con destino elegible', 'Second envelope with a selectable target'),
    keys: ['modAttack', 'modDecay', 'modSustain', 'modRelease', 'modAmount', 'modTarget'],
  },
  {
    title: 'LFO',
    hint: tr(
      'LFO por voz, propio del instrumento (los del proyecto van aparte)',
      'Per-voice LFO, built into the instrument (project LFOs are separate)',
    ),
    keys: ['lfoShape', 'lfoRate', 'lfoAmount', 'lfoTarget', 'lfoDelay'],
  },
  {
    title: tr('Carácter', 'Character'),
    hint: tr('El acabado: cuerpo del motor, saturación, tono y anchura', 'The finish: engine body, saturation, tone and width'),
    keys: ['wave', 'drive', 'bass', 'treble', 'width', 'velSens'],
  },
];

/**
 * Lo que el título de la sección ya dice no se repite debajo de cada perilla:
 * «Sostenido mod.» y «Cantidad LFO» no cabían y salían cortados.
 */
const IN_SECTION: Readonly<Record<string, string>> = {
  uniWidth: tr('Anchura', 'Width'),
  modAttack: tr('Ataque', 'Attack'),
  modDecay: tr('Caída', 'Decay'),
  modSustain: tr('Sostenido', 'Sustain'),
  modRelease: tr('Relajación', 'Release'),
  modAmount: tr('Cantidad', 'Amount'),
  modTarget: tr('Destino', 'Target'),
  lfoShape: tr('Forma', 'Shape'),
  lfoRate: tr('Velocidad', 'Rate'),
  lfoAmount: tr('Cantidad', 'Amount'),
  lfoTarget: tr('Destino', 'Target'),
  lfoDelay: tr('Retardo', 'Delay'),
};

/** Perillas que se mandan al canal como número entero. */
const INTEGER_KEYS = new Set(['octave', 'semi', 'unison']);

/** Transposición de una capa (semitonos + cents) en una sola etiqueta. */
function formatLayerTune(l: PrismaLayer): string {
  const semi = l.semi === 0 ? '' : formatUnit(l.semi, 'st', 0, { signed: true });
  const fine = Math.round(l.fine) === 0 ? '' : formatUnit(l.fine, 'ct', 0, { signed: true });
  if (!semi && !fine) return tr('al unísono', 'in unison');
  return [semi, fine].filter(Boolean).join(' · ');
}

/**
 * Notas con las que se prueba un preset. Un bajo no se audiciona con un acorde
 * de teclado ni una percusión con una tríada: la audición tiene que sonar a lo
 * que el sonido va a hacer en el tema.
 */
function auditionKeys(category: PrismaCategory | undefined): number[] {
  switch (category) {
    case 'bass':
      return [36];
    case 'drums':
      return [36, 42];
    case 'leads':
    case 'plucks':
    case 'arps':
    case 'vocals':
    case 'fx':
      return [60];
    case 'pads':
    case 'atmos':
    case 'strings':
    case 'brass':
    case 'organs':
      return [48, 55, 60, 64];
    default:
      return [48, 60, 64, 67];
  }
}

/** Canal Prisma que edita el panel: el elegido, o el primero que haya. */
function pickChannel(project: Project, wanted: string | null): Channel | undefined {
  const chosen = wanted ? project.channels[wanted] : undefined;
  if (chosen?.kind === 'prisma') return chosen;
  for (const id of project.channelOrder) {
    const ch = project.channels[id];
    if (ch?.kind === 'prisma') return ch;
  }
  return undefined;
}

export function PrismaPanel() {
  const project = useProject();
  const prismaChannelId = useUiStore((s) => s.prismaChannelId);
  const pianoRollChannelId = useUiStore((s) => s.pianoRollChannelId);

  const [category, setCategory] = useState<PrismaCategory | 'all'>('all');
  const [pack, setPack] = useState<string>(ALL_PACKS);
  const [query, setQuery] = useState('');
  const [hoverAudition, setHoverAudition] = useState(false);
  const [packMenu, setPackMenu] = useState<{ x: number; y: number; anchor: Element | null } | null>(
    null,
  );
  const [baseKey, setBaseKey] = useState(48);

  const listRef = useRef<HTMLDivElement | null>(null);
  const sounding = useRef<{ index: number; key: number }[]>([]);
  const timers = useRef<number[]>([]);
  const hoverTimer = useRef<number | null>(null);

  const channel = pickChannel(project, prismaChannelId);
  const preset = findPrismaPreset(channel?.prismaPreset);
  const channelIndex = channel ? project.channelOrder.indexOf(channel.id) : -1;

  const packs = useMemo(() => prismaPacks(), []);

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of PRISMA_PRESETS) {
      if (pack !== ALL_PACKS && p.pack !== pack) continue;
      map.set(p.category, (map.get(p.category) ?? 0) + 1);
    }
    return map;
  }, [pack]);

  const list = useMemo(() => {
    const shown = PRISMA_PRESETS.filter((p) => (category === 'all' || p.category === category) && (pack === ALL_PACKS || p.pack === pack));
    return searchPresets(shown, query);
  }, [category, pack, query]);

  /** La lista se agrupa por categoría mientras no haya una elegida; al buscar, la del mejor va arriba. */
  const groups = useMemo(() => {
    if (category !== 'all') return [{ cat: category, items: list }];
    const out: { cat: PrismaCategory; items: PrismaPreset[] }[] = [];
    const order = query.trim() === '' ? PRISMA_CATEGORIES : new Set(list.map((p) => p.category));
    for (const cat of order) {
      const items = list.filter((p) => p.category === cat);
      if (items.length > 0) out.push({ cat, items });
    }
    return out;
  }, [category, list, query]);

  const stopAudition = useCallback(() => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
    for (const n of sounding.current) previewNote(n.index, n.key, false);
    sounding.current = [];
  }, []);

  /** Toca el sonido cargado con las notas que le pegan a su categoría. */
  const audition = useCallback(
    (index: number, cat: PrismaCategory | undefined) => {
      if (index < 0) return;
      stopAudition();
      ensureAudioReady();
      const keys = auditionKeys(cat);
      keys.forEach((key, i) => {
        timers.current.push(
          window.setTimeout(() => {
            previewNote(index, key, true);
            sounding.current.push({ index, key });
          }, i * 45),
        );
      });
      timers.current.push(window.setTimeout(stopAudition, 950 + keys.length * 45));
    },
    [stopAudition],
  );

  // Ninguna nota se queda sonando si se cierra el panel a mitad de audición.
  useEffect(
    () => () => {
      if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
      stopAudition();
    },
    [stopAudition],
  );

  if (!channel) {
    return (
      <div className="prisma">
        <p className="prisma-empty">
          {tr(
            'No hay ningún canal de Orbit Prisma. Añádelo desde el Channel Rack',
            'There is no Orbit Prisma channel. Add one from the Channel Rack',
          )}{' '}
          (<b>{tr('+ Canal → Orbit Prisma', '+ Channel → Orbit Prisma')}</b>){' '}
          {tr(
            `y aquí tendrás sus ${PRISMA_PRESETS.length} sonidos — teclas, bajos, leads, pads, plucks, campanas, órganos, cuerdas, vientos, guitarras, voces, arpegios, atmósferas, efectos, percusión y sonidos del mundo — con sus ocho macros y sus 38 perillas.`,
            `and here you get its ${PRISMA_PRESETS.length} sounds — keys, basses, leads, pads, plucks, bells, organs, strings, brass, guitars, vocals, arps, atmospheres, effects, percussion and world sounds — with its eight macros and 38 knobs.`,
          )}
        </p>
      </div>
    );
  }

  const specs = INSTRUMENT_PARAMS['prisma'];
  const macroSpecs = specs.filter((s) => s.key.startsWith('macro'));
  const placed = new Set(SECTIONS.flatMap((s) => s.keys));
  const sections = SECTIONS.map((s) => ({
    ...s,
    specs: s.keys
      .map((k) => specs.find((sp) => sp.key === k))
      .filter((sp): sp is ParamSpec => sp !== undefined),
  }));
  // Un parámetro nuevo en el registro no puede desaparecer del panel por no
  // estar en SECTIONS: cae aquí hasta que alguien le busque su sitio.
  const orphans = specs.filter((s) => !placed.has(s.key) && !s.key.startsWith('macro'));
  if (orphans.length > 0) {
    sections.push({
      title: tr('Otros', 'Other'),
      hint: tr('Sin sección asignada', 'No section assigned'),
      keys: [],
      specs: orphans,
    });
  }

  /**
   * Carga un preset: id + params completos + (si el nombre seguía siendo el
   * del preset anterior) nombre del canal, todo en un solo paso de undo.
   * `merge` agrupa las cargas seguidas de la audición al pasar para no llenar
   * el historial de sonidos por los que solo se pasó de largo.
   */
  const load = (next: PrismaPreset, merge = false) => {
    const patch: Partial<Omit<Channel, 'id'>> = {
      prismaPreset: next.id,
      params: { ...prismaPresetParams(next), ...(ownSwing(channel) === null ? null : { [CHANNEL_SWING]: ownSwing(channel)! }) },
    };
    if (!preset || channel.name === preset.name || channel.name === 'Orbit Prisma') {
      patch.name = next.name;
    }
    store.dispatch(
      {
        type: 'batch',
        label: `Prisma: ${next.name}`,
        commands: [{ type: 'patchChannel', channelId: channel.id, patch }],
      },
      {
        label: `Prisma: ${next.name}`,
        mergeKey: merge ? `prisma:${channel.id}:preset` : undefined,
      },
    );
    audition(channelIndex, next.category);
  };

  /** El nombre que se ve en la perilla: las macros los pone el preset. */
  const labelOf = (key: string): string =>
    prismaMacroLabel(preset, macroSpecs.findIndex((s) => s.key === key)) || paramKeyLabel(INSTRUMENT_PARAMS, key);

  const setParam = (key: string, value: number) => {
    const v = INTEGER_KEYS.has(key) ? Math.round(value) : value;
    if (channel.params[key] === v) return;
    store.dispatch(
      channelParamCommand(channel, key, v),
      { label: `Prisma: ${labelOf(key)}`, mergeKey: `prisma:${channel.id}:${key}` },
    );
  };

  const renameChannel = () => {
    if (!preset || channel.name === preset.name) return;
    store.dispatch(
      { type: 'patchChannel', channelId: channel.id, patch: { name: preset.name } },
      { label: tr(`Renombrar canal: ${preset.name}`, `Rename channel: ${preset.name}`) },
    );
  };

  /** Salta al preset anterior/siguiente DEL FILTRO actual. */
  const step = (delta: number) => {
    if (list.length === 0) return;
    const at = list.findIndex((p) => p.id === channel.prismaPreset);
    const next = at < 0 ? list[0] : list[(at + delta + list.length) % list.length];
    if (next) load(next);
  };

  const onItemEnter = (p: PrismaPreset) => {
    if (!hoverAudition || p.id === channel.prismaPreset) return;
    if (hoverTimer.current !== null) clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => load(p, true), 220);
  };

  const onItemLeave = () => {
    if (hoverTimer.current === null) return;
    clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };

  /** Flechas para recorrer la lista sin soltar el teclado; Enter carga. */
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const root = listRef.current;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLButtonElement>('.prisma-item')];
    if (items.length === 0) return;
    const at = items.indexOf(root.ownerDocument.activeElement as HTMLButtonElement);
    const next = items[Math.min(items.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  };

  const packLabel = pack === ALL_PACKS ? tr('Todos los packs', 'All packs') : pack;
  const liveHere = pianoRollChannelId === channel.id;

  return (
    <div className="prisma">
      <header className="prisma-head">
        <span className="prisma-channel" title={tr('Canal que edita este panel', 'Channel this panel edits')}>
          {channel.name}
        </span>
        <span className="prisma-title" title={preset ? `${preset.pack} · ${preset.id}` : ''}>
          {preset ? (
            <>
              <b>{preset.name}</b>
              <em>
                {PRISMA_CATEGORY_LABELS[preset.category]} · {preset.pack} ·{' '}
                {trCount(preset.layers.length, 'capa', 'capas', 'layer', 'layers')}
              </em>
            </>
          ) : (
            <em>{tr('Sin preset cargado', 'No preset loaded')}</em>
          )}
        </span>
        <div className="prisma-head-actions">
          <button
            className="prisma-btn"
            title={tr('Preset anterior del filtro', 'Previous preset in the filter')}
            onClick={() => step(-1)}
            disabled={list.length === 0}
          >
            <IconChevron className="glyph left" size={12} />
          </button>
          <button
            className="prisma-btn"
            title={tr('Preset siguiente del filtro', 'Next preset in the filter')}
            onClick={() => step(1)}
            disabled={list.length === 0}
          >
            <IconChevron className="glyph" size={12} />
          </button>
          <button
            className="prisma-btn"
            title={tr('Poner al canal el nombre del preset', 'Name the channel after the preset')}
            onClick={renameChannel}
            disabled={!preset || channel.name === preset.name}
          >
            {tr('Renombrar canal', 'Rename channel')}
          </button>
          <button
            className="prisma-btn accent"
            title={tr('Escuchar el sonido cargado', 'Preview the loaded sound')}
            onClick={() => audition(channelIndex, preset?.category)}
          >
            <IconPlay className="glyph" size={12} fill="currentColor" /> {tr('Escuchar', 'Preview')}
          </button>
        </div>
      </header>

      <div className="prisma-main">
        {/* ── Filtro ── */}
        <aside className="prisma-rail">
          <input
            className="prisma-search"
            placeholder={tr('Buscar sonido o tag', 'Search sound or tag')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown') return;
              const first = listRef.current?.querySelector<HTMLButtonElement>('.prisma-item');
              if (first) {
                e.preventDefault();
                first.focus();
              }
            }}
          />
          <button
            className="prisma-pack"
            title={tr('Filtrar por pack de sonidos', 'Filter by sound pack')}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setPackMenu({ x: r.left, y: r.bottom + 2, anchor: e.currentTarget });
            }}
          >
            <span>{packLabel}</span>
            <span className="prisma-caret"><IconChevron className="glyph down" size={12} /></span>
          </button>
          <div className="prisma-cats">
            <button
              className={`prisma-cat${category === 'all' ? ' on' : ''}`}
              onClick={() => setCategory('all')}
            >
              {tr('Todas', 'All')} <span className="prisma-count">{list.length}</span>
            </button>
            {PRISMA_CATEGORIES.map((c) => (
              <button
                key={c}
                className={`prisma-cat${category === c ? ' on' : ''}`}
                onClick={() => setCategory(c)}
                disabled={(counts.get(c) ?? 0) === 0}
              >
                {PRISMA_CATEGORY_LABELS[c]} <span className="prisma-count">{counts.get(c) ?? 0}</span>
              </button>
            ))}
          </div>
          <label
            className="prisma-toggle"
            title={tr('Al pasar el ratón por un sonido, cargarlo y tocarlo', 'Load and play a sound when hovering over it')}
          >
            <input
              type="checkbox"
              checked={hoverAudition}
              onChange={(e) => setHoverAudition(e.target.checked)}
            />
            {tr('Audición al pasar', 'Audition on hover')}
          </label>
        </aside>

        {/* ── Lista de presets ── */}
        <div className="prisma-list" ref={listRef} onKeyDown={onListKeyDown}>
          {list.length === 0 && (
            <div className="prisma-none">
              {tr('Ningún sonido con ese filtro. Prueba otra categoría.', 'No sound matches that filter. Try another category.')}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.cat} className="prisma-group">
              <h4 className="prisma-group-title">
                {PRISMA_CATEGORY_LABELS[g.cat]}
                <span className="prisma-count">{g.items.length}</span>
              </h4>
              <div className="prisma-grid">
                {g.items.map((p) => (
                  <button
                    key={p.id}
                    className={`prisma-item${p.id === channel.prismaPreset ? ' on' : ''}`}
                    onClick={() => load(p)}
                    onPointerEnter={() => onItemEnter(p)}
                    onPointerLeave={onItemLeave}
                    title={`${p.name} — ${p.pack}\n${p.layers
                      .map((l) => PRISMA_ENGINE_LABELS[l.engine])
                      .join(' + ')}\n${p.tags.join(', ')}`}
                  >
                    <span className="prisma-item-name">{p.name}</span>
                    <span className="prisma-item-tags">{p.tags.slice(0, 3).join(' · ')}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* ── El sonido cargado ── */}
        <div className="prisma-edit">
          <section className="prisma-block">
            <h4 className="prisma-block-title">
              Macros
              <span className="prisma-block-hint">
                {tr('Las pone el preset; mueven varias cosas a la vez', 'Set by the preset; each one moves several things at once')}
              </span>
            </h4>
            {/* La `key` con el id del preset rearranca el destello: al cargar
                se VE que las ocho macros y las 38 perillas se han movido. */}
            <div className="prisma-macros flash" key={preset?.id ?? 'none'}>
              {macroSpecs.map((spec, i) => {
                const label = prismaMacroLabel(preset, i);
                const free = label === '';
                return (
                  <div key={spec.key} className={`prisma-macro${free ? ' free' : ''}`}>
                    <Knob
                      value={channel.params[spec.key] ?? spec.default}
                      min={spec.min}
                      max={spec.max}
                      defaultValue={spec.default}
                      size={40}
                      label={free ? tr(`Libre ${i + 1}`, `Free ${i + 1}`) : label}
                      format={free ? () => '—' : formatPercent}
                      showValue
                      onChange={(v) => setParam(spec.key, v)}
                      paramRef={{ kind: 'channel', channelId: channel.id, param: spec.key }}
                    />
                  </div>
                );
              })}
              {macroSpecs.length < PRISMA_MACROS && (
                <span className="prisma-warn">
                  {tr('Faltan macros en el registro de parámetros.', 'Macros are missing from the parameter registry.')}
                </span>
              )}
            </div>
          </section>

          <section className="prisma-block">
            <h4 className="prisma-block-title">
              {tr('Capas', 'Layers')}
              <span className="prisma-block-hint">{tr('De qué está hecho el sonido', 'What the sound is made of')}</span>
            </h4>
            {preset ? (
              <div className="prisma-layers">
                {preset.layers.map((l, i) => (
                  <LayerRow key={i} index={i} layer={l} />
                ))}
              </div>
            ) : (
              <p className="prisma-warn">
                {tr('Elige un sonido de la lista para ver sus capas.', 'Pick a sound from the list to see its layers.')}
              </p>
            )}
          </section>

          {sections.map((s) => (
            <section className="prisma-block" key={s.title}>
              <h4 className="prisma-block-title">
                {s.title}
                <span className="prisma-block-hint" title={s.hint}>{s.hint}</span>
              </h4>
              <div className="prisma-knobs flash" key={`${s.title}-${preset?.id ?? 'none'}`}>
                {s.specs.map((spec) => (
                  <ParamCell
                    key={spec.key}
                    spec={spec}
                    value={channel.params[spec.key] ?? spec.default}
                    macro={prismaMacroOf(preset, spec.key)?.label}
                    channelId={channel.id}
                    onChange={(v) => setParam(spec.key, v)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>

      <PrismaKeys
        channelIndex={channelIndex}
        baseKey={baseKey}
        onShift={(d) => setBaseKey((k) => Math.min(84, Math.max(12, k + d)))}
        live={liveHere}
        onLive={() => useUiStore.setState({ pianoRollChannelId: channel.id })}
      />

      {packMenu && (
        <MenuPortal
          anchor={packMenu.anchor}
          x={packMenu.x}
          y={packMenu.y}
          onClose={() => setPackMenu(null)}
        >
          <button
            className={`prisma-menu-item${pack === ALL_PACKS ? ' on' : ''}`}
            role="menuitemradio"
            aria-checked={pack === ALL_PACKS}
            onClick={() => {
              setPack(ALL_PACKS);
              setPackMenu(null);
            }}
          >
            {tr('Todos los packs', 'All packs')} <span className="prisma-count">{PRISMA_PRESETS.length}</span>
          </button>
          {packs.map((name) => (
            <button
              key={name}
              className={`prisma-menu-item${pack === name ? ' on' : ''}`}
              role="menuitemradio"
              aria-checked={pack === name}
              onClick={() => {
                setPack(name);
                setPackMenu(null);
              }}
            >
              {name}
              <span className="prisma-count">
                {PRISMA_PRESETS.filter((p) => p.pack === name).length}
              </span>
            </button>
          ))}
        </MenuPortal>
      )}
    </div>
  );
}

// ── Piezas ───────────────────────────────────────────────────────────────────

/**
 * Una perilla del canal con su valor debajo. Los parámetros con `options` son
 * una lista, no una rampa: pintarlos como perilla obliga a adivinar dónde acaba
 * "LP" y empieza "HP".
 */
function ParamCell({
  spec,
  value,
  macro,
  channelId,
  onChange,
}: {
  spec: ParamSpec;
  value: number;
  /** El nombre de la macro que también mueve esta perilla, si hay alguna. */
  macro?: string;
  channelId: string;
  onChange: (v: number) => void;
}) {
  const label = IN_SECTION[spec.key] ?? paramShortLabel(spec.label);
  const { onContextMenu, menu } = useParamMenu({ kind: 'channel', channelId, param: spec.key }, () => onChange(spec.default));
  if (spec.options) {
    const index = Math.min(spec.options.length - 1, Math.max(0, Math.round(value)));
    return (
      <>
        <label className="prisma-param wide" title={paramTooltip(spec.label) ?? paramLabel(spec.label)} onContextMenu={onContextMenu}>
          <PopupButton
            label={paramLabel(spec.label)}
            size="sm"
            classic="prisma-select"
            value={index}
            options={spec.options.map((opt, i) => ({ value: i, label: paramOptionLabel(opt) }))}
            onChange={onChange}
          />
          <span className="knob-label">{label}</span>
        </label>
        {menu}
      </>
    );
  }
  const knob = paramKnob(spec, label);
  return (
    <div className="prisma-param">
      <Knob
        {...knob}
        tip={macro ? tr(`${knob.tip ?? paramLabel(spec.label)} · también la mueve la macro «${macro}»`, `${knob.tip ?? paramLabel(spec.label)} · the “${macro}” macro moves it too`) : knob.tip}
        value={value}
        size={34}
        showValue
        onChange={onChange}
        paramRef={{ kind: 'channel', channelId, param: spec.key }}
      />
    </div>
  );
}

/** Ficha de solo lectura de una capa del preset. */
function LayerRow({ index, layer }: { index: number; layer: PrismaLayer }) {
  const full = layer.keyLo <= 0 && layer.keyHi >= 127;
  return (
    <div
      className="prisma-layer"
      title={tr(
        `Capa ${index + 1} · ${PRISMA_ENGINE_LABELS[layer.engine]}\nCarácter ${formatPercent(layer.wave)} · corte ${formatUnit(layer.cutoffOct, 'oct', 1, { signed: true, trim: true })}`,
        `Layer ${index + 1} · ${PRISMA_ENGINE_LABELS[layer.engine]}\nCharacter ${formatPercent(layer.wave)} · cutoff ${formatUnit(layer.cutoffOct, 'oct', 1, { signed: true, trim: true })}`,
      )}
    >
      <span className="prisma-layer-n">{index + 1}</span>
      <span className="prisma-layer-engine">{PRISMA_ENGINE_LABELS[layer.engine]}</span>
      <span className="prisma-layer-bar" aria-hidden="true">
        <span style={{ width: `${Math.round(Math.min(1, layer.level) * 100)}%` }} />
      </span>
      <span className="prisma-layer-num">{formatPercent(layer.level)}</span>
      <span className="prisma-layer-num">{formatPan(layer.pan)}</span>
      <span className="prisma-layer-tune">{formatLayerTune(layer)}</span>
      {!full && (
        <span className="prisma-layer-range">
          {midiNoteName(layer.keyLo)}–{midiNoteName(layer.keyHi)}
        </span>
      )}
    </div>
  );
}

/**
 * Teclado de audición: tres octavas para probar el sonido sin dibujar notas.
 * Arrastrando se hace glissando; el botón "Teclado del PC" manda la fila Z/Q a
 * este canal (es la entrada en vivo del proyecto, que toca el canal elegido).
 */
function PrismaKeys({
  channelIndex,
  baseKey,
  onShift,
  live,
  onLive,
}: {
  channelIndex: number;
  baseKey: number;
  onShift: (delta: number) => void;
  live: boolean;
  onLive: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const held = useRef<number | null>(null);
  /** Teclas de este canal que están sonando (se iluminan mientras suenan). */
  const activeKeys = useActiveKeys(channelIndex);

  const release = useCallback(() => {
    if (held.current === null) return;
    previewNote(channelIndex, held.current, false);
    held.current = null;
  }, [channelIndex]);

  const press = useCallback(
    (key: number) => {
      if (channelIndex < 0 || held.current === key) return;
      release();
      ensureAudioReady();
      previewNote(channelIndex, key, true);
      held.current = key;
    },
    [channelIndex, release],
  );

  // Soltar fuera del teclado también apaga la nota (si no, se queda sonando).
  useEffect(() => {
    const view = ref.current?.ownerDocument.defaultView;
    if (!view) return;
    const up = () => release();
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    return () => {
      view.removeEventListener('pointerup', up);
      view.removeEventListener('pointercancel', up);
      release();
    };
  }, [release]);

  const whites: number[] = [];
  const blacks: { key: number; left: number }[] = [];
  const whiteW = 100 / (KEY_OCTAVES * 7);
  // Cuántas teclas blancas quedan por debajo de cada negra dentro de su octava.
  const whitesBefore: Record<number, number> = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 };
  for (let o = 0; o < KEY_OCTAVES; o++) {
    for (let s = 0; s < 12; s++) {
      const key = baseKey + o * 12 + s;
      const before = whitesBefore[s];
      if (before === undefined) whites.push(key);
      else blacks.push({ key, left: (o * 7 + before) * whiteW });
    }
  }

  return (
    <footer className="prisma-keys" ref={ref}>
      <div className="prisma-keys-side">
        <button className="prisma-btn" title={tr('Bajar una octava', 'Octave down')} onClick={() => onShift(-12)}>
          −
        </button>
        <span className="prisma-keys-range">
          {midiNoteName(baseKey)}–{midiNoteName(baseKey + KEY_OCTAVES * 12 - 1)}
        </span>
        <button className="prisma-btn" title={tr('Subir una octava', 'Octave up')} onClick={() => onShift(12)}>
          +
        </button>
        <button
          className={`prisma-btn${live ? ' accent' : ''}`}
          title={tr('Mandar la fila Z/Q del teclado del PC a este canal', 'Send the PC keyboard’s Z/Q rows to this channel')}
          onClick={onLive}
        >
          {tr('Teclado del PC', 'PC keyboard')}
        </button>
      </div>
      <div className="prisma-piano" onPointerLeave={release}>
        {whites.map((key, i) => (
          <div
            key={key}
            className={`prisma-key${activeKeys.has(key) ? ' active' : ''}`}
            style={{ left: `${i * whiteW}%`, width: `${whiteW}%` }}
            onPointerDown={() => press(key)}
            onPointerEnter={(e) => {
              if ((e.buttons & 1) !== 0) press(key);
            }}
          >
            {key % 12 === 0 && <span className="prisma-key-label">{midiNoteName(key)}</span>}
          </div>
        ))}
        {blacks.map((b) => (
          <div
            key={b.key}
            className={`prisma-key black${activeKeys.has(b.key) ? ' active' : ''}`}
            style={{ left: `calc(${b.left}% - ${whiteW * 0.3}%)`, width: `${whiteW * 0.6}%` }}
            onPointerDown={() => press(b.key)}
            onPointerEnter={(e) => {
              if ((e.buttons & 1) !== 0) press(b.key);
            }}
          />
        ))}
      </div>
    </footer>
  );
}
