/**
 * Browser de la librería de sonidos (sidebar izquierda).
 *
 * Carga el manifest del pack de fábrica por el puente de Electron
 * (window.orbit.library) y lo pinta como árbol: categoría (colapsable) →
 * subcategoría → entradas. Encima, filtros combinables (texto, categoría,
 * género/tag, tonalidad y rango de BPM) con el conteo de resultados y un botón
 * de limpiar; vistas de Favoritos y de colecciones; y una perilla de volumen
 * para el preview.
 *
 * - Clic en una entrada: preview por el kernel (loadSample cachea por id).
 * - Doble clic: añade un canal sampler (lógica en sound-actions.ts).
 * - Arrastre: al Channel Rack crea canal sampler; a la Playlist, clip de audio.
 * - Estrella: favorito · "+": añadir a una colección.
 *
 * Los archivos de las carpetas del usuario se indexan solos (BPM y tonalidad
 * estimados, ver analysis-queue.ts) sin bloquear la vista y sin recalcular.
 *
 * Fuera de Electron (sin window.orbit) muestra un estado vacío elegante.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatPercent, formatUnit, parseProject, tr, trCount } from '@orbit/core';
import {
  categoryLabel,
  loadManifest,
  PACK_FAMILIES,
  PACK_STYLES,
  SOUND_CATEGORIES,
  type PackFamily,
  type PackStyle,
  type SoundCategory,
  type SoundEntry,
  type SoundManifest,
} from '@orbit/sound-library';
import { PopupButton } from '../kit';
import { ensureAudioReady, store } from '../state/app';
import { useUiStore } from '../state/ui';
import { newProjectFromStoredTemplate, saveProjectAsTemplate } from '../state/project-file';
import {
  allTemplates,
  deleteUserTemplate,
  loadUserTemplates,
  templateNameProblem,
  useTemplates,
  type StoredTemplate,
} from '../state/project-templates';
import { askName } from '../shell/name-dialog';
import {
  MATCH_ON_DROP_OPTIONS,
  projectFit,
  readProjectKey,
  type FitLevel,
  type ProjectFit,
} from '../state/auto-match';
import { loadMatchPrefs, setMatchOnDrop, useMatchPrefs } from '../state/flow-match';
import { lastLocalUndo, toast, toastGrouped, toastWithUndo } from '../state/toasts';
import { windowName } from '../shell/window-catalog';
import { IconChevron, IconClose, IconSearch, IconStop } from '../icons';
import { Knob } from '../widgets/Knob';
import { MenuPortal } from '../widgets/MenuPortal';
import { addSamplerChannel, placeInPlaylist, runSoundLoadAction, setDragEntries } from './sound-actions';
import { previewEntry } from './preview-loop';
import { stopPreview, usePreview } from './preview-state';
import { createPreviewSequence, type PreviewSequence } from './preview-sequence';
import {
  dragSetFor,
  pruneSelection,
  selectOne,
  selectRange,
  toggleOne,
  EMPTY_SELECTION,
} from './selection';
import { pendingAnalysis, queueAnalysis } from './analysis-queue';
import { refreshLibraryIndex, userSoundEntry } from './library-index';
import { reasonOf } from './status';
import { generatePack, notifyPacksChanged, onPacksChanged, packEntries } from './pack-generator';
import {
  BPM_MAX,
  BPM_MIN,
  buildFacets,
  countActiveFilters,
  EMPTY_FILTERS,
  entryProbe,
  filterEntries,
  hasActiveFilters,
  isLoopEntry,
  keyBadgeLabel,
  keyTagLabel,
  normalize,
  userKeyRoot,
  type BrowserFilters,
  type MatchContext,
} from './filters';
import {
  createCollection,
  deleteCollection,
  forgetAnalysis,
  loadPrefs,
  setPreviewGain,
  toggleFavorite,
  toggleInCollection,
  togglePreviewMode,
  usePrefs,
  type PreviewMode,
} from './library-prefs';
import './browser.css';

// ── Estado de la librería ────────────────────────────────────────────────────

type LibState =
  | { status: 'cargando' }
  | { status: 'sin-electron' }
  | { status: 'sin-pack' }
  | { status: 'error'; message: string }
  | { status: 'ok'; manifest: SoundManifest };

// ── Helpers ──────────────────────────────────────────────────────────────────

/** «0,8 s» para los cortos, «12 s» para los largos. */
function formatDuration(sec: number): string {
  return formatUnit(sec, 's', sec >= 10 ? 0 : 1);
}

/** Los interruptores del pie. Un golpe suelto suena siempre tal cual. */
const PREVIEW_MODES: readonly { key: keyof PreviewMode; label: string; title: string }[] = [
  {
    key: 'tempo',
    label: tr('A tempo', 'In time'),
    title: tr(
      'Los loops se escuchan al tempo del proyecto y entran en el compás. Al soltarlos caen igual',
      'Loops preview at the project tempo and enter on the bar. They land the same way when dropped',
    ),
  },
  {
    key: 'key',
    label: tr('En tono', 'In key'),
    title: tr(
      'Los loops con melodía se escuchan en la tonalidad del proyecto. Al soltarlos caen igual',
      'Melodic loops preview in the project key. They land the same way when dropped',
    ),
  },
  {
    key: 'loop',
    label: tr('En bucle', 'Looped'),
    title: tr('Los loops se repiten hasta que haces clic otra vez', 'Loops repeat until you click again'),
  },
];

/** "trap" → "Trap" (etiqueta de subcategoría). */
function subLabel(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Campo de BPM del filtro: vacío o basura → el valor por defecto del extremo. */
function clampBpm(raw: string, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(BPM_MIN, Math.min(BPM_MAX, Math.round(n)));
}

interface SubGroup {
  /** '' = entradas sueltas de la categoría (van primero). */
  name: string;
  entries: SoundEntry[];
}

interface CatGroup {
  category: SoundCategory;
  total: number;
  groups: SubGroup[];
}

/** Agrupa las entradas ya filtradas: categoría (orden fijo) → subcategoría. */
function buildTree(entries: readonly SoundEntry[]): CatGroup[] {
  const out: CatGroup[] = [];
  for (const category of SOUND_CATEGORIES) {
    const list = entries.filter((e) => e.category === category);
    if (list.length === 0) continue;
    const bySub = new Map<string, SoundEntry[]>();
    for (const e of list) {
      const key = e.subcategory ?? '';
      const group = bySub.get(key);
      if (group) group.push(e);
      else bySub.set(key, [e]);
    }
    const groups: SubGroup[] = [...bySub.entries()]
      .map(([name, items]) => ({ name, entries: items }))
      .sort((a, b) => (a.name === '' ? -1 : b.name === '' ? 1 : a.name.localeCompare(b.name)));
    out.push({ category, total: list.length, groups });
  }
  return out;
}


/** El nombre visible de una carpeta: su último tramo, sin la ruta de delante. */
function folderLabel(dir: string): string {
  const cut = Math.max(dir.lastIndexOf('/'), dir.lastIndexOf('\\'));
  return dir.slice(cut + 1) || dir;
}

/** Nombres visibles del generador de packs. */
const PACK_FAMILY_LABELS: Record<PackFamily, string> = {
  kicks: 'Kicks',
  snares: 'Snares',
  claps: 'Claps',
  hats: 'Hats',
  openhats: 'Open hats',
  percs: tr('Percusión', 'Percussion'),
  '808s': '808s',
  impacts: tr('Impactos', 'Impacts'),
  risers: 'Risers',
  downlifters: 'Downlifters',
  'melodic-loops': tr('Loops melódicos', 'Melodic loops'),
  'drum-loops': 'Breaks',
  'bass-loops': tr('Líneas de 808', '808 lines'),
  beats: tr('Beats con estructura', 'Structured beats'),
};

const PACK_STYLE_LABELS: Record<PackStyle, string> = {
  trap: 'Trap',
  drill: 'Drill',
  boombap: 'Boom bap',
  latin: tr('Latino', 'Latin'),
  house: 'House',
  techno: 'Techno',
  lofi: 'Lo-fi',
};

// ── ¿Cuadra con el proyecto? ─────────────────────────────────────────────────

/**
 * Lo único del proyecto que mira el distintivo «Cuadra»: tempo y tonalidad.
 * Como texto, para que `useSyncExternalStore` solo redibuje el Navegador
 * cuando cambie eso y no en cada nota que se mueve.
 */
function fitBasis(): string {
  const key = readProjectKey(store.project);
  return `${store.project.tempo}|${key ? `${key.root}:${key.mode}` : '-'}`;
}

const FIT_TITLES: Record<Exclude<FitLevel, 'sin-datos'>, string> = {
  cuadra: tr('Cuadra con el proyecto: tempo y tonalidad compatibles', 'Fits the project: compatible tempo and key'),
  cerca: tr(
    'Casi: el tempo o la tonalidad cuadran; al soltarlo se cuadra el resto',
    'Close: tempo or key fits; the rest gets matched when you drop it',
  ),
  lejos: tr('Lejos del proyecto: se estiraría o transpondría bastante', "Far from the project: it'd be stretched or transposed a lot"),
};

function fitTitle(fit: ProjectFit): string {
  if (fit.level === 'sin-datos') return '';
  return fit.label ? `${FIT_TITLES[fit.level]} (${fit.label})` : FIT_TITLES[fit.level];
}

// ── Componente ───────────────────────────────────────────────────────────────

export function Browser() {
  const [lib, setLib] = useState<LibState>({ status: 'cargando' });
  const [filters, setFilters] = useState<BrowserFilters>(EMPTY_FILTERS);
  const [panelOpen, setPanelOpen] = useState(false);
  const [closed, setClosed] = useState<ReadonlySet<SoundCategory>>(new Set());
  /** Id de la entrada sonando (indicador visual del preview). */
  const playingId = usePreview((s) => s.playingId);
  const looping = usePreview((s) => s.looping);
  /** Sonidos marcados: se arrastran juntos (Ctrl/Cmd y Mayús, ver selection.ts). */
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  /** Texto de estado discreto en el pie ("Cargando…" / error). */
  const [status, setStatus] = useState<string | null>(null);
  /** Entrada cuyo menú de colecciones está abierto. */
  const [collectionMenu, setCollectionMenu] = useState<{ entry: SoundEntry; button: Element } | null>(null);
  /** Archivos de usuario aún en la cola de análisis (redibuja el aviso). */
  const [analizando, setAnalizando] = useState(0);
  /** Packs generados en la app (userData/packs), con su manifest. */
  const [packs, setPacks] = useState<{ slug: string; manifest: SoundManifest }[]>([]);
  /** Encargo del generador y su progreso ("3 / 12 · Hat drill 03"). */
  const [packForm, setPackForm] = useState<{ family: PackFamily; style: PackStyle; count: number }>({
    family: 'hats',
    style: 'trap',
    count: 8,
  });
  const [packBusy, setPackBusy] = useState<string | null>(null);
  /** Plantilla cuya ficha (descripción, qué trae) está desplegada. */
  const [templateDetail, setTemplateDetail] = useState<string | null>(null);
  const previewTimer = useRef<number | null>(null);
  /** Token de la carga de preview más nueva (descarta las que llegan tarde). */
  const previewSeq = useRef<PreviewSequence | null>(null);
  if (previewSeq.current === null) previewSeq.current = createPreviewSequence();

  const { favorites, collections, previewGain, previewMode, analysis } = usePrefs();
  const matchOnDrop = useMatchPrefs((s) => s.onDrop);
  /** Tempo y tonalidad del proyecto, para el distintivo «Cuadra». */
  const basis = useSyncExternalStore(store.subscribe, fitBasis);
  /** Suscripción a las plantillas del usuario (las de fábrica no cambian en toda la sesión). */
  const userTemplates = useTemplates((s) => s.userTemplates);

  // Carga del manifest y de las preferencias al montar.
  useEffect(() => {
    void loadPrefs();
    void loadMatchPrefs();
    void loadUserTemplates();
    let cancelled = false;
    const api = window.orbit;
    if (!api) {
      setLib({ status: 'sin-electron' });
      return;
    }
    api.library
      .manifest()
      .then((json) => {
        if (cancelled) return;
        if (json === null) setLib({ status: 'sin-pack' });
        else setLib({ status: 'ok', manifest: loadManifest(json) });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLib({
          status: 'error',
          message: err instanceof Error ? err.message : tr('Error leyendo el manifest', 'Error reading the manifest'),
        });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // La baja del consumidor invalida también cargas y errores pendientes.
  useEffect(() => {
    const sequence = previewSeq.current!;
    const invalidate = () => {
      sequence.invalidate();
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
      previewTimer.current = null;
    };
    const unsubscribe = store.subscribeBeforeReplace(() => {
      invalidate();
      stopPreview();
      setStatus(null);
    });
    // Parar el tema calla también la escucha: es lo que se espera de la barra espaciadora.
    const offTransport = useUiStore.subscribe((s, before) => {
      if (before.playing && !s.playing) stopPreview();
    });
    return () => {
      invalidate();
      unsubscribe();
      offTransport();
      stopPreview();
    };
  }, []);

  // ── Carpetas del usuario (packs propios, persistidas en settings) ──────────

  const [folders, setFolders] = useState<string[]>([]);
  const [folderFiles, setFolderFiles] = useState<Record<string, { file: string; name: string }[]>>(
    {},
  );

  useEffect(() => {
    const api = window.orbit;
    if (!api) return;
    void api.settings.get().catch((err: unknown) => {
      toast({
        text: tr(
          `No se pudieron leer tus carpetas de sonidos${reasonOf(err)}`,
          `Couldn't read your sound folders${reasonOf(err)}`,
        ),
        kind: 'error',
        dedupeKey: 'browser-folders',
      });
      return {} as Record<string, unknown>;
    }).then((s) => {
      const raw = s['userFolders'];
      const list = Array.isArray(raw) ? raw.filter((f): f is string => typeof f === 'string') : [];
      setFolders(list);
      for (const dir of list) {
        void api.folder
          .scan(dir)
          .then((files) => setFolderFiles((p) => ({ ...p, [dir]: files })))
          .catch((err: unknown) =>
            setStatus(tr(`No se pudo leer ${dir}${reasonOf(err)}`, `Couldn't read ${dir}${reasonOf(err)}`)),
          );
      }
    });
  }, []);

  const addFolder = async () => {
    const api = window.orbit;
    if (!api) return;
    const dir = await api.folder.pick();
    if (!dir || folders.includes(dir)) return;
    // Registrar ANTES de escanear: el main valida contra su lista blanca, y esa
    // lista solo la escribe él, con carpetas salidas de su propio diálogo.
    const next = await api.folder.register(dir);
    setFolders(next);
    try {
      const files = await api.folder.scan(dir);
      setFolderFiles((p) => ({ ...p, [dir]: files }));
    } catch (err) {
      setStatus(tr(`No se pudo escanear ${dir}${reasonOf(err)}`, `Couldn't scan ${dir}${reasonOf(err)}`));
    }
  };

  // ── Packs generados (userData/packs) ──────────────────────────────────────
  // Mismo formato que el pack de fábrica, así que el árbol no cambia: solo
  // hay que traerlos y prefijar sus ids/rutas con el pack al que pertenecen.

  const refreshPacks = async (): Promise<{ slug: string; manifest: SoundManifest }[]> => {
    const api = window.orbit;
    if (!api) return [];
    try {
      const raw = await api.pack.list();
      const parsed = raw.flatMap((p) => {
        try {
          return [{ slug: p.slug, manifest: loadManifest(p.manifest) }];
        } catch (err) {
          // Manifest a medias: mejor no enseñarlo que romper el browser, pero
          // diciéndolo — un pack que desaparece sin más parece borrado.
          toast({
            text: tr(
              `El pack «${p.slug}» tiene el índice roto y no se muestra${reasonOf(err)}`,
              `The pack “${p.slug}” has a broken index and isn't shown${reasonOf(err)}`,
            ),
            kind: 'warning',
            dedupeKey: `pack-broken:${p.slug}`,
          });
          return [];
        }
      });
      setPacks(parsed);
      return parsed;
    } catch (err) {
      toast({
        text: tr(
          `No se pudieron leer los packs generados${reasonOf(err)}`,
          `Couldn't read the generated packs${reasonOf(err)}`,
        ),
        kind: 'error',
        dedupeKey: 'browser-packs',
      });
      return [];
    }
  };

  useEffect(() => {
    void refreshPacks();
    // Un pack puede nacer sin pasar por este panel (lo pide Claude por su
    // tool): sin esto la lista se quedaba vieja hasta reabrir la app.
    return onPacksChanged(() => void refreshPacks());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Genera un pack con el motor y lo deja listo en el browser. */
  const runGenerate = async () => {
    if (packBusy !== null) return;
    setStatus(null);
    setPackBusy(tr('Preparando…', 'Preparing…'));
    try {
      const pack = await generatePack(packForm, {
        taken: packs.map((p) => p.slug),
        onProgress: (done, total, name) => setPackBusy(`${done} / ${total} · ${name}`),
      });
      await refreshPacks();
      setStatus(`Pack "${pack.name}": ${trCount(pack.count, 'sonido', 'sonidos', 'sound', 'sounds')}`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : tr('No se pudo generar el pack', "Couldn't generate the pack"));
    } finally {
      setPackBusy(null);
    }
  };

  const removePack = async (slug: string, name: string) => {
    try {
      await window.orbit?.pack.remove(slug);
      // A todos los que leen packs (este Browser incluido, que se refresca
      // con su `onPacksChanged`): el compositor y Claude dejan de ofrecerlo.
      notifyPacksChanged();
      setStatus(tr(`Pack "${name}" borrado`, `Pack "${name}" deleted`));
    } catch (err) {
      setStatus(err instanceof Error ? err.message : tr('No se pudo borrar el pack', "Couldn't delete the pack"));
    }
  };

  const removeFolder = (dir: string) => {
    setFolders(folders.filter((f) => f !== dir));
    void window.orbit?.folder.forget(dir).then(refreshLibraryIndex).catch((err: unknown) =>
      toast({
        text: tr(
          `No se pudo quitar ${dir} de la lista guardada${reasonOf(err)}`,
          `Couldn't remove ${dir} from the saved list${reasonOf(err)}`,
        ),
        kind: 'warning',
      }),
    );
    forgetAnalysis(dir);
  };

  /**
   * Entrada de un archivo del usuario, con el BPM y la tonalidad que haya
   * estimado el indexador (el manifest de fábrica siempre manda sobre esto,
   * pero aquí no hay manifest: son archivos sueltos).
   */
  const userEntry = useMemo(
    () =>
      (f: { file: string; name: string }): SoundEntry => {
        const entry = userSoundEntry(f.file, f.name);
        const a = analysis[f.file];
        if (a?.bpm !== undefined) entry.bpm = a.bpm;
        // Con su modo («Fm», no «F»): del nombre del archivo si nombra la misma
        // tónica, si no del análisis. La insignia dice entonces «Fam».
        if (a?.keyRoot !== undefined) entry.keyRoot = userKeyRoot(a.keyRoot, a.mode, f.name);
        // Con la duración real, soltar el archivo en la playlist crea un clip
        // de la longitud correcta (el escaneo de carpeta no la trae).
        if (a?.durationSec !== undefined) entry.durationSec = a.durationSec;
        if (a?.gain !== undefined) entry.gainSuggestion = a.gain;
        return entry;
      },
    [analysis],
  );

  const userEntriesByDir = useMemo(() => {
    const out: Record<string, SoundEntry[]> = {};
    for (const dir of folders) out[dir] = (folderFiles[dir] ?? []).map(userEntry);
    return out;
  }, [folders, folderFiles, userEntry]);

  // ── Filtros ───────────────────────────────────────────────────────────────

  const factoryEntries = useMemo(
    () => (lib.status === 'ok' ? lib.manifest.entries : []),
    [lib],
  );

  /**
   * Entradas de los packs generados. El manifest de cada pack trae rutas
   * relativas a SU carpeta: aquí se les antepone el pack (y el esquema
   * `pack:` al id) para que loadIntoEngine sepa por dónde leerlas.
   */
  const packEntriesBySlug = useMemo(() => {
    const out: Record<string, SoundEntry[]> = {};
    for (const pack of packs) out[pack.slug] = packEntries(pack.slug, pack.manifest);
    return out;
  }, [packs]);

  const facets = useMemo(
    () =>
      buildFacets([
        ...factoryEntries,
        ...Object.values(packEntriesBySlug).flat(),
        ...Object.values(userEntriesByDir).flat(),
      ]),
    [factoryEntries, packEntriesBySlug, userEntriesByDir],
  );

  /**
   * ¿Cuadra cada sonido con el proyecto? Misma aritmética que el cuadre al
   * soltar (`projectFit`): lo que promete el distintivo es lo que pasa luego.
   * El BPM y la tonalidad del manifest valen como análisis; en los archivos
   * del usuario, el modo sale del análisis del indexador.
   */
  const fitOf = useMemo(() => {
    void basis; // se recalcula cuando cambian tempo o tonalidad del proyecto
    const project = store.project;
    const fallback = readProjectKey(project)?.mode ?? 'minor';
    const cache = new Map<string, ProjectFit>();
    return (entry: SoundEntry): ProjectFit => {
      let fit = cache.get(entry.id);
      if (!fit) {
        const mode = entry.id.startsWith('user:') ? analysis[entry.file]?.mode : undefined;
        fit = projectFit(project, entryProbe(entry, mode, fallback));
        cache.set(entry.id, fit);
      }
      return fit;
    };
  }, [basis, analysis]);

  const ctx: MatchContext = useMemo(() => {
    const ids = filters.collection !== null ? collections[filters.collection] : undefined;
    return { favorites, collectionIds: ids ? new Set(ids) : null, fit: (e) => fitOf(e).level };
  }, [favorites, collections, filters.collection, fitOf]);

  const filteredFactory = useMemo(
    () => filterEntries(factoryEntries, filters, ctx),
    [factoryEntries, filters, ctx],
  );

  const filteredUser = useMemo(() => {
    const out: Record<string, SoundEntry[]> = {};
    for (const [dir, list] of Object.entries(userEntriesByDir)) {
      out[dir] = filterEntries(list, filters, ctx);
    }
    return out;
  }, [userEntriesByDir, filters, ctx]);

  const filteredPacks = useMemo(() => {
    const out: Record<string, SoundEntry[]> = {};
    for (const [slug, list] of Object.entries(packEntriesBySlug)) {
      out[slug] = filterEntries(list, filters, ctx);
    }
    return out;
  }, [packEntriesBySlug, filters, ctx]);

  const packVisible = useMemo(() => Object.values(filteredPacks).flat(), [filteredPacks]);
  const userVisible = useMemo(() => Object.values(filteredUser).flat(), [filteredUser]);
  const resultCount = filteredFactory.length + packVisible.length + userVisible.length;
  const activeCount = countActiveFilters(filters);
  const filtering = hasActiveFilters(filters);
  /** Vista plana: en favoritos y colecciones el árbol por categorías estorba. */
  const flatView = filters.onlyFavorites || filters.collection !== null;

  const tree = useMemo(() => buildTree(filteredFactory), [filteredFactory]);

  /**
   * Los sonidos que se están viendo, EN EL ORDEN EN QUE SE VEN.
   *
   * De aquí salen las dos cosas que necesita la selección: el tramo de un
   * Mayús+clic y el orden en que sale un grupo arrastrado. Tiene que seguir al
   * pie de la letra lo que pinta el cuerpo de abajo —categorías cerradas
   * incluidas—, porque una entrada que no se ve no se puede seleccionar con el
   * ratón y tampoco debería colarse en un tramo.
   */
  const visibleEntries = useMemo(() => {
    const out: SoundEntry[] = [];
    if (flatView) {
      out.push(...filteredFactory, ...packVisible, ...userVisible);
      return out;
    }
    for (const cat of tree) {
      if (!filtering && closed.has(cat.category)) continue;
      for (const group of cat.groups) out.push(...group.entries);
    }
    for (const pack of packs) out.push(...(filteredPacks[pack.slug] ?? []));
    for (const dir of folders) out.push(...(filteredUser[dir] ?? []).slice(0, 200));
    return out;
  }, [
    flatView,
    filteredFactory,
    packVisible,
    userVisible,
    tree,
    filtering,
    closed,
    packs,
    filteredPacks,
    folders,
    filteredUser,
  ]);

  const visibleIds = useMemo(() => visibleEntries.map((e) => e.id), [visibleEntries]);
  const entryById = useMemo(
    () => new Map(visibleEntries.map((e) => [e.id, e] as const)),
    [visibleEntries],
  );

  // Filtrar, plegar una categoría o quitar una carpeta esconde sonidos: los
  // que se vayan salen de la selección. Si no, el contador diría diez con dos
  // en pantalla, y el arrastre se llevaría los diez.
  const pruned = pruneSelection(selection, visibleIds);
  if (pruned !== selection) setSelection(pruned);

  /** Los sonidos que se lleva un arrastre que empieza en `entry`. */
  const dragEntriesFor = (entry: SoundEntry): SoundEntry[] => {
    const ids = dragSetFor(pruned, visibleIds, entry.id);
    const found = ids.map((id) => entryById.get(id)).filter((e): e is SoundEntry => e !== undefined);
    return found.length > 0 ? found : [entry];
  };

  /**
   * Convierte una cabecera —una categoría, una subcarpeta, una carpeta tuya—
   * en el tirador de todo su grupo.
   *
   * Es la otra mitad de "muestras al keymap en bloque": marcar treinta a mano
   * con Ctrl tampoco lo hace nadie. Si el grupo es la carpeta del piano, se
   * agarra de su nombre y ya está.
   */
  const groupDrag = (entries: readonly SoundEntry[], what: string) => {
    if (entries.length === 0) return {};
    return {
      draggable: true,
      onDragStart: (e: React.DragEvent) => {
        e.stopPropagation();
        setDragEntries(e.dataTransfer, entries);
      },
      title: tr(
        `Arrastra ${what} (${entries.length}) al keymap, al rack o a la playlist`,
        `Drag ${what} (${entries.length}) to the keymap, the rack or the playlist`,
      ),
    };
  };

  // Indexado perezoso de lo que se ve (solo archivos sin metadatos aún).
  useEffect(() => {
    const files = userVisible.slice(0, 200).map((e) => e.file);
    if (files.length === 0) return;
    const pendientes = queueAnalysis(files);
    setAnalizando(pendientes);
    if (pendientes === 0) return;
    const id = window.setInterval(() => {
      const left = pendingAnalysis();
      setAnalizando(left);
      if (left === 0) window.clearInterval(id);
    }, 600);
    return () => window.clearInterval(id);
  }, [userVisible]);

  const patchFilters = (patch: Partial<BrowserFilters>) =>
    setFilters((prev) => ({ ...prev, ...patch }));

  /** Marca/desmarca un valor dentro de un filtro de conjunto (tags, tonos…). */
  const toggleIn = <T extends string>(set: ReadonlySet<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPanelOpen(false);
  };

  const toggleCategory = (category: SoundCategory) => {
    setClosed((prev) => toggleIn(prev, category));
  };

  // ── Acciones sobre un sonido ──────────────────────────────────────────────

  // Clic: preview del sample por el kernel, al volumen de la perilla. Sobre un
  // loop que ya suena, lo calla: en bucle no se acaba solo.
  const preview = async (entry: SoundEntry, mode: PreviewMode = previewMode) => {
    setStatus(null);
    const seq = previewSeq.current!.begin();
    const isCurrent = () => previewSeq.current!.isCurrent(seq);
    if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
    previewTimer.current = null;
    const before = usePreview.getState();
    const wasLooping = before.looping && before.playingId === entry.id;
    stopPreview();
    if (wasLooping) return;
    try {
      const played = await previewEntry(entry, mode, previewGain, isCurrent);
      if (!played || !isCurrent()) return;
      if (previewTimer.current !== null) window.clearTimeout(previewTimer.current);
      usePreview.setState({ playingId: entry.id, looping: played.looping });
      if (played.looping) return;
      previewTimer.current = window.setTimeout(
        () => { if (isCurrent()) usePreview.setState({ playingId: null }); },
        Math.max(200, Math.ceil(played.seconds * 1000)),
      );
    } catch (err) {
      // Un error viejo tampoco puede tapar el estado de la carga nueva.
      if (!isCurrent()) return;
      setStatus(err instanceof Error ? err.message : tr(`No se pudo leer "${entry.name}"`, `Couldn't read "${entry.name}"`));
    }
  };

  /** ↑ y ↓: el foco, la marca y la escucha pasan al vecino que se ve. */
  const stepPreview = (row: HTMLElement, entry: SoundEntry, delta: number) => {
    const next = visibleEntries[visibleIds.indexOf(entry.id) + delta];
    if (!next) return;
    row.closest('.browser-body')?.querySelector<HTMLElement>(`[data-sound="${CSS.escape(next.id)}"]`)?.focus();
    setSelection(selectOne(next.id));
    void preview(next);
  };

  /** Cambiar cómo se escucha se oye al momento en el loop que suena. */
  const changePreviewMode = (key: keyof PreviewMode) => {
    togglePreviewMode(key);
    const sounding = playingId !== null ? entryById.get(playingId) : undefined;
    if (!sounding || !isLoopEntry(sounding)) return;
    stopPreview();
    void preview(sounding, usePrefs.getState().previewMode);
  };

  /**
   * Doble clic (o Intro). Un LOOP va a la Playlist en el cursor y se cuadra
   * igual que al arrastrarlo (`placeInPlaylist`); meterlo como sampler en el
   * Channel Rack lo dejaba mudo y sin cuadrar, y parecía que no había pasado
   * nada. Un one-shot sí va al Channel Rack (lógica compartida con su drop),
   * y lo dice, con la salida a la Playlist a mano.
   */
  const addToProject = async (entry: SoundEntry) => {
    setStatus(null);
    const toPlaylist = (): Promise<void> =>
      runSoundLoadAction(async (check) => {
        await ensureAudioReady();
        check();
        await placeInPlaylist(entry);
      }, setStatus);
    if (isLoopEntry(entry)) {
      await toPlaylist();
      return;
    }
    await runSoundLoadAction(async (check) => {
      await ensureAudioReady();
      check();
      await addSamplerChannel(entry);
      check();
      const added = lastLocalUndo(store);
      // C-20: varios dobles clics seguidos son UN aviso («4 sonidos añadidos
      // al Channel Rack · Deshacer», y ese Deshacer quita los cuatro).
      toastGrouped({
        groupKey: 'rack-add',
        text: tr(
          `«${entry.name}»: añadido al ${windowName('channelRack')}.`,
          `“${entry.name}”: added to the ${windowName('channelRack')}.`,
        ),
        groupText: (count) =>
          tr(
            `${count} sonidos añadidos al ${windowName('channelRack')}.`,
            `${count} sounds added to the ${windowName('channelRack')}.`,
          ),
        undo: added,
        more: [
          {
            label: tr(`Llevar a la ${windowName('playlist')}`, `Move to the ${windowName('playlist')}`),
            // Llevar, no copiar: si el canal recién creado sigue siendo lo
            // último, se deshace antes de colocarlo como clip.
            run: () => {
              if (added?.canUndo()) added.undo();
              void toPlaylist();
            },
          },
        ],
      });
    }, setStatus);
  };

  /** Fila de un sonido: preview, arrastre, favorito y menú de colecciones. */
  const renderEntry = (entry: SoundEntry, opts: { showDuration?: boolean } = {}) => {
    const playing = playingId === entry.id;
    const fav = favorites.has(entry.id);
    const picked = pruned.ids.has(entry.id);
    return (
      <div
        key={entry.id}
        data-sound={entry.id}
        className={`browser-entry${playing ? ' playing' : ''}${picked ? ' picked' : ''}`}
        role="button"
        tabIndex={0}
        aria-selected={picked}
        draggable
        onDragStart={(e) => {
          // Tirar de una que no estaba marcada la marca a ella sola: arrastrar
          // una cosa mientras otras cinco siguen pintadas de seleccionadas es
          // un gesto que no dice lo que va a pasar.
          if (!picked) setSelection(selectOne(entry.id));
          setDragEntries(e.dataTransfer, picked ? dragEntriesFor(entry) : [entry]);
        }}
        onClick={(e) => {
          // Mayús y Ctrl SOLO seleccionan: escuchar veinte sonidos a la vez
          // mientras montas la selección no lo quiere nadie.
          if (e.shiftKey) {
            setSelection(selectRange(pruned, visibleIds, entry.id));
            return;
          }
          if (e.ctrlKey || e.metaKey) {
            setSelection(toggleOne(pruned, entry.id));
            return;
          }
          setSelection(selectOne(entry.id));
          void preview(entry);
        }}
        onDoubleClick={() => void addToProject(entry)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void addToProject(entry);
          else if (e.key === ' ') {
            e.preventDefault();
            void preview(entry);
          } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            stepPreview(e.currentTarget, entry, e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'Escape' && playing) {
            e.stopPropagation();
            stopPreview();
          }
        }}
        title={tr(
          `${entry.name} — clic o ↑/↓: escuchar · doble clic: añadir · Ctrl/Mayús: marcar varias · arrastra al rack, a la playlist o al keymap`,
          `${entry.name} — click or ↑/↓: listen · double-click: add · Ctrl/Shift: select several · drag to the rack, the playlist or the keymap`,
        )}
      >
        <span className="browser-entry-dot" aria-hidden="true" />
        <span className="browser-entry-name">{entry.name}</span>
        {entry.samples !== undefined && entry.samples.length > 1 && (
          <span
            className="browser-badge multi"
            title={(() => {
              const n = entry.samples.length;
              const layered = entry.samples.some((s) => s.velHigh !== undefined && s.velHigh < 1);
              return tr(
                `Instrumento con ${n} grabaciones: entra ya repartido por el teclado${layered ? ' y por la fuerza' : ''}, no estirado`,
                `Instrument with ${n} recordings: comes already spread across the keyboard${layered ? ' and by velocity' : ''}, not stretched`,
              );
            })()}
          >
            ×{entry.samples.length}
          </span>
        )}
        {(() => {
          const fit = fitOf(entry);
          if (fit.level === 'sin-datos') return null;
          return (
            <span className={`browser-badge fit ${fit.level}`} title={fitTitle(fit)}>
              {fit.level === 'cuadra' ? (fit.label || tr('Cuadra', 'Fits')) : fit.label || '≈'}
            </span>
          );
        })()}
        {entry.keyRoot !== undefined && (
          <span className="browser-badge" title={tr(`Tonalidad: ${keyTagLabel(entry.keyRoot)}`, `Key: ${keyTagLabel(entry.keyRoot)}`)}>
            {keyBadgeLabel(entry.keyRoot)}
          </span>
        )}
        {entry.bpm !== undefined && (
          <span className="browser-badge" title={`${entry.bpm} BPM`}>
            {entry.bpm}
          </span>
        )}
        {/* La duración cede el sitio al BPM: en un loop manda el tempo. */}
        {opts.showDuration !== false && entry.bpm === undefined && entry.durationSec > 0 && (
          <span className="browser-entry-dur">{formatDuration(entry.durationSec)}</span>
        )}
        <button
          type="button"
          className={fav ? 'browser-star on' : 'browser-star'}
          title={fav ? tr('Quitar de favoritos', 'Remove from favorites') : tr('Marcar como favorito', 'Mark as favorite')}
          aria-pressed={fav}
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(entry.id);
          }}
          // El dblclick es un evento APARTE: parar el click no lo para. Marcar
          // y desmarcar rápido (dos clics seguidos en la estrella, un gesto de
          // lo más normal) llegaba al onDoubleClick de la fila y te añadía un
          // canal al rack sin haberlo pedido.
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {fav ? '★' : '☆'}
        </button>
        <button
          type="button"
          className="browser-collect"
          title={tr('Añadir a una colección', 'Add to a collection')}
          onClick={(e) => {
            e.stopPropagation();
            setCollectionMenu({ entry, button: e.currentTarget });
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          ＋
        </button>
      </div>
    );
  };

  // ── Estados vacíos y cuerpo ───────────────────────────────────────────────

  let body: ReactNode;
  if (lib.status === 'cargando') {
    body = <div className="browser-empty">{tr('Cargando librería…', 'Loading library…')}</div>;
  } else if (lib.status === 'sin-electron') {
    body = (
      <div className="browser-empty">
        <div className="browser-empty-title">{tr('Librería no disponible', 'Library unavailable')}</div>
        <div>{tr('Abre Orbit Studio en Electron para explorar los sonidos de fábrica.', 'Open Orbit Studio in Electron to explore the factory sounds.')}</div>
      </div>
    );
  } else if (lib.status === 'sin-pack') {
    body = (
      <div className="browser-empty">
        <div className="browser-empty-title">{tr('Pack de fábrica no generado', 'Factory pack not generated')}</div>
        <div>{tr('Genera el pack Orbit Essentials para llenar el browser.', 'Generate the Orbit Essentials pack to fill the browser.')}</div>
      </div>
    );
  } else if (lib.status === 'error') {
    body = <div className="browser-empty">{lib.message}</div>;
  } else if (resultCount === 0) {
    body = (
      <div className="browser-empty">
        <div className="browser-empty-title">{tr('Sin resultados', 'No results')}</div>
        <div>
          {filters.onlyFavorites
            ? tr(
                'Aún no has marcado ningún favorito: pulsa la estrella de un sonido.',
                "You haven't marked any favorites yet: click a sound's star.",
              )
            : filters.collection !== null
              ? tr(
                  `La colección «${filters.collection}» está vacía.`,
                  `The collection “${filters.collection}” is empty.`,
                )
              : tr('Ningún sonido cumple los filtros activos.', 'No sound matches the active filters.')}
        </div>
      </div>
    );
  } else if (flatView) {
    body = <div className="browser-sub">{filteredFactory.map((e) => renderEntry(e))}</div>;
  } else {
    body = tree.map(({ category, total, groups }) => {
      const isClosed = !filtering && closed.has(category);
      const all = groups.flatMap((g) => g.entries);
      return (
        <section key={category} className="browser-cat">
          <button
            type="button"
            className="browser-cat-head"
            onClick={() => toggleCategory(category)}
            aria-expanded={!isClosed}
            /* 06-20: la categoría en el idioma de la interfaz, y sin artículo
                pegado («the Instrumentos», «los Percusión latina»). */
            {...groupDrag(all, tr(`todo «${categoryLabel(category)}»`, `all of “${categoryLabel(category)}”`))}
          >
            <span className="browser-caret"><IconChevron className={`glyph${isClosed ? '' : ' down'}`} size={12} /></span>
            <span className="browser-cat-name">{categoryLabel(category)}</span>
            <span className="browser-cat-count">{total}</span>
          </button>
          {!isClosed &&
            groups.map((group) => (
              <div key={group.name || '·'} className="browser-sub">
                {group.name !== '' && (
                  <div className="browser-sub-name" {...groupDrag(group.entries, subLabel(group.name))}>
                    {subLabel(group.name)}
                  </div>
                )}
                {group.entries.map((entry) => renderEntry(entry))}
              </div>
            ))}
        </section>
      );
    });
  }

  // ── Sección de packs generados ────────────────────────────────────────────

  const packSection = lib.status !== 'sin-electron' && !flatView && (
    <section className="browser-cat">
      <div className="browser-cat-head user-head">
        <span className="browser-cat-name">{tr('Packs generados', 'Generated packs')}</span>
        <span className="browser-cat-count">{packVisible.length}</span>
      </div>

      <div className="pack-gen">
        <PopupButton
          label={tr('Familia de sonidos', 'Sound family')}
          size="sm"
          wide
          classic="pack-gen-sel"
          value={packForm.family}
          title={tr('Qué familia de sonidos', 'Which sound family')}
          options={PACK_FAMILIES.map((family) => ({ value: family, label: PACK_FAMILY_LABELS[family] }))}
          onChange={(family) => setPackForm((f) => ({ ...f, family }))}
        />
        <PopupButton
          label={tr('Carácter', 'Character')}
          size="sm"
          wide
          classic="pack-gen-sel"
          value={packForm.style}
          title={tr('Con qué carácter', 'Which character')}
          options={PACK_STYLES.map((style) => ({ value: style, label: PACK_STYLE_LABELS[style] }))}
          onChange={(style) => setPackForm((f) => ({ ...f, style }))}
        />
        <input
          type="number"
          className="pack-gen-count"
          min={1}
          max={32}
          value={packForm.count}
          onChange={(e) =>
            setPackForm((f) => ({
              ...f,
              count: Math.max(1, Math.min(32, Math.round(Number(e.target.value) || 1))),
            }))
          }
          title={tr('Cuántos sonidos', 'How many sounds')}
        />
        <button
          className="pack-gen-go"
          disabled={packBusy !== null}
          onClick={() => void runGenerate()}
          title={tr(
            'Renderiza el pack con el motor de la app (Claude puede pedirlo también por su tool)',
            "Renders the pack with the app's engine (Claude can also request it through its tool)",
          )}
        >
          {packBusy === null ? tr('Generar', 'Generate') : '…'}
        </button>
      </div>
      {packBusy !== null && <div className="browser-sub-name">{packBusy}</div>}
      {packs.length === 0 && packBusy === null && (
        <div className="browser-sub-name">
          {tr('Aún no hay ninguno. Elige familia y estilo, o pídeselo a Claude.', 'None yet. Pick a family and style, or ask Claude.')}
        </div>
      )}

      {packs.map((pack) => {
        const files = filteredPacks[pack.slug] ?? [];
        return (
          <div key={pack.slug} className="browser-sub">
            <div className="browser-sub-name user-folder" {...groupDrag(files, pack.manifest.pack)}>
              <span className="user-folder-name" title={pack.manifest.generatedWith}>
                {pack.manifest.pack}
              </span>
              <span className="user-folder-count">{files.length}</span>
              <button
                className="user-folder-del"
                title={tr('Abrir su carpeta', 'Open its folder')}
                onClick={() => void window.orbit?.pack.reveal(pack.slug)}
              >
                ⁝
              </button>
              <button
                className="user-folder-del"
                title={tr('Borrar este pack del disco', 'Delete this pack from disk')}
                onClick={() => void removePack(pack.slug, pack.manifest.pack)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
            {files.map((entry) => renderEntry(entry))}
          </div>
        );
      })}
    </section>
  );

  /** En vista plana los sonidos generados van con el resto. */
  const packFlat = flatView && packVisible.length > 0 && (
    <div className="browser-sub">{packVisible.map((e) => renderEntry(e))}</div>
  );

  // ── Sección de carpetas del usuario ───────────────────────────────────────

  const userSection = lib.status !== 'sin-electron' && !flatView && (
    <section className="browser-cat">
      <div className="browser-cat-head user-head">
        <span className="browser-cat-name">{tr('Tus carpetas', 'Your folders')}</span>
        <span className="browser-cat-count">{userVisible.length}</span>
        <button
          className="user-folder-add"
          title={tr('Añadir una carpeta con tus sonidos', 'Add a folder with your sounds')}
          onClick={() => void addFolder()}
        >
          +
        </button>
      </div>
      {folders.length === 0 && (
        <div className="browser-sub-name">
          {tr('Añade carpetas con tus packs (se indexan igual).', 'Add folders with your packs (they get indexed the same way).')}
        </div>
      )}
      {folders.map((dir) => {
        const files = filteredUser[dir] ?? [];
        const shown = files.slice(0, 200);
        return (
          <div key={dir} className="browser-sub">
            <div
              className="browser-sub-name user-folder"
              {...groupDrag(shown, folderLabel(dir))}
            >
              <span className="user-folder-name" title={dir}>
                {dir.split(/[\\/]/).pop()}
              </span>
              <span className="user-folder-count">{files.length}</span>
              <button
                className="user-folder-del"
                title={tr('Quitar esta carpeta del browser', 'Remove this folder from the browser')}
                onClick={() => removeFolder(dir)}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
            {shown.map((entry) => renderEntry(entry, { showDuration: false }))}
          </div>
        );
      })}
    </section>
  );

  /** En vista plana los archivos del usuario van con el resto, sin carpetas. */
  const userFlat = flatView && userVisible.length > 0 && (
    <div className="browser-sub">{userVisible.map((e) => renderEntry(e, { showDuration: false }))}</div>
  );

  // ── Sección de plantillas de proyecto ─────────────────────────────────────
  //
  // No son "sonidos": arrancan un proyecto ENTERO (rack montado, mixer
  // enrutado, tempo del género), no un canal. Por eso van aparte de la
  // librería y no por `filterEntries` — pero SÍ comparten el cuadro de
  // búsqueda de arriba, que es donde "con búsqueda y preview" pide que estén.
  // Van siempre visibles (no dependen de que el pack de fábrica esté
  // generado: las de fábrica son síntesis pura, sin ni un sample).

  const templateQuery = normalize(filters.query.trim());
  const filteredTemplates = useMemo(() => {
    const all = allTemplates();
    if (templateQuery === '') return all;
    return all.filter(
      (t) => normalize(t.name).includes(templateQuery) || normalize(t.description).includes(templateQuery),
    );
    // `userTemplates` no se lee dentro (allTemplates() ya vuelve a leer el
    // store), pero SÍ tiene que estar en las deps: es la señal de que hay que
    // recalcular tras guardar o borrar una plantilla propia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateQuery, userTemplates]);

  /** Nombres de los canales que trae, para la ficha (nunca se guarda, se lee al abrir). */
  const templateChannels = (t: StoredTemplate): string[] => {
    try {
      const project = parseProject(t.json);
      return project.channelOrder
        .map((id) => project.channels[id]?.name)
        .filter((n): n is string => n !== undefined);
    } catch {
      return [];
    }
  };

  const saveCurrentAsTemplate = () => {
    const suggested = store.project.meta.title || tr('Mi plantilla', 'My template');
    // El diálogo ya no deja confirmar vacío, así que la guarda de nombre
    // vacío que había aquí (con su mensaje en la barra del Browser) la hace
    // él: pedir el nombre no puede morir en un `prompt()` inexistente.
    void askName({
      title: tr('Guardar como plantilla', 'Save as template'),
      label: tr('Nombre de la plantilla', 'Template name'),
      initial: suggested,
      confirmLabel: tr('Guardar plantilla', 'Save template'),
      // Dos plantillas con el mismo nombre se veían idénticas en la lista.
      validate: templateNameProblem,
    }).then((name) => {
      if (name === null) return; // cancelado
      saveProjectAsTemplate(name);
    });
  };

  const renderTemplate = (t: StoredTemplate) => {
    const open = templateDetail === t.id;
    const channels = open ? templateChannels(t) : [];
    return (
      <div key={t.id} className="browser-sub">
        <div
          className={`browser-entry${open ? ' picked' : ''}`}
          role="button"
          tabIndex={0}
          aria-expanded={open}
          onClick={() => setTemplateDetail(open ? null : t.id)}
          onDoubleClick={() => void newProjectFromStoredTemplate(t.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void newProjectFromStoredTemplate(t.id);
            else if (e.key === ' ') {
              e.preventDefault();
              setTemplateDetail(open ? null : t.id);
            }
          }}
          title={tr(
            `${t.name} — clic: qué trae · doble clic: nuevo proyecto desde esta plantilla`,
            `${t.name} — click: what's inside · double-click: new project from this template`,
          )}
        >
          <span className="browser-entry-dot" aria-hidden="true" />
          <span className="browser-entry-name">{t.name}</span>
          {t.factory && (
            <span className="browser-badge" title={tr('Viene con Orbit, no se puede borrar', "Comes with Orbit, can't be deleted")}>
              {tr('fábrica', 'factory')}
            </span>
          )}
          <span className="browser-badge" title={tr(`Tempo de la plantilla: ${t.tempo} BPM`, `Template tempo: ${t.tempo} BPM`)}>
            {t.tempo}
          </span>
          {!t.factory && (
            <button
              type="button"
              className="user-folder-del"
              title={tr('Borrar esta plantilla', 'Delete this template')}
              onClick={(e) => {
                e.stopPropagation();
                deleteUserTemplate(t.id);
                if (open) setTemplateDetail(null);
              }}
            >
              <IconClose className="glyph" size={12} />
            </button>
          )}
        </div>
        {open && (
          <div className="browser-status">
            <div>{t.description || tr('Sin descripción.', 'No description.')}</div>
            {channels.length > 0 && <div className="browser-sub-name">{tr('Trae:', 'Includes:')} {channels.join(', ')}</div>}
            <button
              type="button"
              className="pack-gen-go"
              onClick={() => void newProjectFromStoredTemplate(t.id)}
            >
              {tr('Usar esta plantilla', 'Use this template')}
            </button>
          </div>
        )}
      </div>
    );
  };

  // De fábrica (PROJECT_TEMPLATES de core, no se pueden borrar) y propias
  // (guardadas por el usuario, se pueden borrar) van en dos grupos con su
  // propia cabecera — la distinción visual que pide poder borrar solo unas.
  const factoryTemplatesVisible = filteredTemplates.filter((t) => t.factory);
  const userTemplatesVisible = filteredTemplates.filter((t) => !t.factory);

  const templatesSection = (
    <section className="browser-cat">
      <div className="browser-cat-head user-head">
        <span className="browser-cat-name">{tr('Plantillas', 'Templates')}</span>
        <span className="browser-cat-count">{filteredTemplates.length}</span>
        <button
          type="button"
          className="user-folder-add"
          title={tr('Guardar el proyecto actual como plantilla', 'Save the current project as a template')}
          onClick={saveCurrentAsTemplate}
        >
          +
        </button>
      </div>
      {filteredTemplates.length === 0 ? (
        <div className="browser-sub-name">{tr('Ninguna plantilla coincide con la búsqueda.', 'No template matches the search.')}</div>
      ) : (
        <>
          {factoryTemplatesVisible.length > 0 && (
            <div className="browser-sub">
              <div className="browser-sub-name">{tr('De fábrica', 'Factory')}</div>
              {factoryTemplatesVisible.map(renderTemplate)}
            </div>
          )}
          {(userTemplatesVisible.length > 0 || templateQuery === '') && (
            <div className="browser-sub">
              <div className="browser-sub-name">{tr('Tuyas', 'Yours')}</div>
              {userTemplatesVisible.length > 0 ? (
                userTemplatesVisible.map(renderTemplate)
              ) : (
                <div className="browser-status">
                  {tr('Guarda el proyecto actual con el botón + de arriba.', 'Save the current project with the + button above.')}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );

  // ── Cabecera ──────────────────────────────────────────────────────────────

  const viewValue = filters.onlyFavorites
    ? '@fav'
    : filters.collection !== null
      ? `#${filters.collection}`
      : '';

  const onViewChange = (value: string) => {
    if (value === '@fav') patchFilters({ onlyFavorites: true, collection: null });
    else if (value.startsWith('#')) patchFilters({ onlyFavorites: false, collection: value.slice(1) });
    else patchFilters({ onlyFavorites: false, collection: null });
  };

  return (
    <div className="browser">
      <div className="browser-head">
        <div className="browser-title">
          {tr('Librería', 'Library')}
          {lib.status === 'ok' && (
            <span className="browser-pack">
              {lib.manifest.pack} · {lib.manifest.entries.length}
            </span>
          )}
        </div>

        <div className="browser-search-row">
          <div className="browser-search-box">
            <IconSearch size={13} />
            <input
              type="search"
              className="browser-search"
              aria-label={tr('Buscar sonidos por nombre, tag, grupo o pack', 'Search sounds by name, tag, group or pack')}
              placeholder={tr('Buscar sonido o tag', 'Search sound or tag')}
              value={filters.query}
              onChange={(e) => patchFilters({ query: e.target.value })}
              spellCheck={false}
            />
          </div>
          <Knob
            value={previewGain}
            min={0}
            max={1.5}
            defaultValue={1}
            magnet={1}
            size={26}
            onChange={setPreviewGain}
            name={tr('Volumen de la escucha', 'Preview volume')}
            format={formatPercent}
          />
        </div>

        <div className="browser-filter-row">
          <button
            type="button"
            className={panelOpen ? 'browser-fbtn open' : 'browser-fbtn'}
            onClick={() => setPanelOpen((o) => !o)}
            aria-expanded={panelOpen}
            title={tr('Filtros por categoría, género, tonalidad y BPM', 'Filters by category, genre, key and BPM')}
          >
            {tr('Filtros', 'Filters')}
            {activeCount > 0 && <span className="browser-fbadge">{activeCount}</span>}
          </button>

          <PopupButton
            label={tr('Vista', 'View')}
            search={tr('Buscar colección', 'Search collections')}
            size="sm"
            classic="browser-view"
            value={viewValue}
            title={tr('Vista: toda la librería, favoritos o una colección', 'View: whole library, favorites or a collection')}
            options={[
              { value: '', label: tr('Todo', 'All') },
              { value: '@fav', label: `★ ${tr('Favoritos', 'Favorites')} (${favorites.size})` },
              ...Object.keys(collections)
                .sort((a, b) => a.localeCompare(b))
                .map((name) => ({ value: `#${name}`, label: `${name} (${collections[name]?.length ?? 0})` })),
            ]}
            onChange={onViewChange}
          />

          <button
            type="button"
            className={filters.fitsProject ? 'browser-fbtn open' : 'browser-fbtn'}
            aria-pressed={filters.fitsProject}
            aria-label={tr('Cuadra con el proyecto', 'Fits the project')}
            onClick={() => patchFilters({ fitsProject: !filters.fitsProject })}
            title={tr(
              'Cuadra con el proyecto: solo los sonidos con BPM y tonalidad compatibles con el proyecto',
              'Fits the project: only sounds with BPM and key compatible with the project',
            )}
          >
            {/* Rótulo corto: «Cuadra con el proyecto» se partía en tres líneas
                y descuadraba la fila (N-08). La frase entera va en el
                aria-label y en el title. */}
            {tr('Cuadra', 'Fits')}
          </button>

          <span className="browser-count">{resultCount}</span>

          {filtering && (
            <button type="button" className="browser-clear" onClick={clearFilters} title={tr('Quitar todos los filtros', 'Clear all filters')}>
              {tr('Limpiar', 'Clear')}
            </button>
          )}
        </div>

        <div className="browser-filter-row browser-drop-row">
          <label className="browser-flabel" htmlFor="browser-match-on-drop">
            {tr('Al soltar audio', 'On audio drop')}
          </label>
          <PopupButton
            id="browser-match-on-drop"
            label={tr('Al soltar audio', 'On audio drop')}
            size="sm"
            classic="browser-view"
            value={matchOnDrop}
            title={MATCH_ON_DROP_OPTIONS.find((o) => o.id === matchOnDrop)?.title}
            options={MATCH_ON_DROP_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
            onChange={setMatchOnDrop}
          />
        </div>

        {panelOpen && (
          <div className="browser-filters">
            <FilterChips
              label={tr('Categoría', 'Category')}
              values={facets.categories}
              selected={filters.categories}
              labelOf={categoryLabel}
              onToggle={(c) => patchFilters({ categories: toggleIn(filters.categories, c) })}
            />
            <FilterChips
              label={tr('Género / tag', 'Genre / tag')}
              values={facets.tags.slice(0, 40)}
              selected={filters.tags}
              onToggle={(t) => patchFilters({ tags: toggleIn(filters.tags, t) })}
            />
            {facets.keys.length > 0 && (
              <FilterChips
                label={tr('Tonalidad', 'Key')}
                values={facets.keys}
                selected={filters.keys}
                labelOf={keyTagLabel}
                onToggle={(k) => patchFilters({ keys: toggleIn(filters.keys, k) })}
              />
            )}
            <div className="browser-frow">
              <label className="browser-flabel">
                <input
                  type="checkbox"
                  checked={filters.bpm !== null}
                  onChange={(e) =>
                    patchFilters({
                      bpm: e.target.checked
                        ? (facets.bpmRange ?? { min: BPM_MIN, max: BPM_MAX })
                        : null,
                    })
                  }
                />
                BPM
              </label>
              <input
                type="number"
                className="browser-bpm"
                min={BPM_MIN}
                max={BPM_MAX}
                disabled={filters.bpm === null}
                value={filters.bpm?.min ?? BPM_MIN}
                onChange={(e) =>
                  patchFilters({
                    bpm: {
                      min: clampBpm(e.target.value, BPM_MIN),
                      max: filters.bpm?.max ?? BPM_MAX,
                    },
                  })
                }
              />
              <span className="browser-fdash">–</span>
              <input
                type="number"
                className="browser-bpm"
                min={BPM_MIN}
                max={BPM_MAX}
                disabled={filters.bpm === null}
                value={filters.bpm?.max ?? BPM_MAX}
                onChange={(e) =>
                  patchFilters({
                    bpm: {
                      min: filters.bpm?.min ?? BPM_MIN,
                      max: clampBpm(e.target.value, BPM_MAX),
                    },
                  })
                }
              />
            </div>
          </div>
        )}
      </div>

      <div className="browser-body">
        {templatesSection}
        {body}
        {packSection}
        {packFlat}
        {userSection}
        {userFlat}
      </div>

      {filters.collection !== null && (
        <div className="browser-status browser-collection-bar">
          <span>{tr(`Colección «${filters.collection}»`, `Collection “${filters.collection}”`)}</span>
          <button
            type="button"
            className="user-folder-del"
            title={tr('Borrar esta colección', 'Delete this collection')}
            onClick={() => {
              deleteCollection(filters.collection!);
              patchFilters({ collection: null });
            }}
          >
            <IconClose className="glyph" size={12} />
          </button>
        </div>
      )}

      {pruned.ids.size > 1 && (
        <div className="browser-status browser-collection-bar">
          <span>
            {tr(
              `${pruned.ids.size} marcados — arrástralos juntos al keymap, al rack o a la playlist`,
              `${pruned.ids.size} selected — drag them together to the keymap, the rack or the playlist`,
            )}
          </span>
          <button
            type="button"
            className="user-folder-del"
            title={tr('Quitar la marca', 'Clear selection')}
            onClick={() => setSelection(EMPTY_SELECTION)}
          >
            <IconClose className="glyph" size={12} />
          </button>
        </div>
      )}

      {analizando > 0 && (
        <div className="browser-status">
          {tr(
            `Analizando ${analizando} archivo(s): BPM y tonalidad…`,
            `Analyzing ${analizando} file(s): BPM and key…`,
          )}
        </div>
      )}
      {status !== null && <div className="browser-status">{status}</div>}

      <div className="browser-listen" role="group" aria-label={tr('Cómo se escuchan los loops', 'How loops are previewed')}>
        <span className="browser-flabel">{tr('Los loops se escuchan', 'Loops preview')}</span>
        <button
          type="button"
          className="browser-hush"
          disabled={!looping}
          title={tr('Callar el loop (Esc)', 'Stop the loop (Esc)')}
          aria-label={tr('Callar el loop', 'Stop the loop')}
          onClick={stopPreview}
        >
          <IconStop size={13} />
        </button>
        {PREVIEW_MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            className="browser-fbtn"
            aria-pressed={previewMode[m.key]}
            title={m.title}
            onClick={() => changePreviewMode(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>

      {collectionMenu && (
        <CollectionMenu {...collectionMenu} onClose={() => setCollectionMenu(null)} />
      )}
    </div>
  );
}

// ── Subcomponentes ───────────────────────────────────────────────────────────

interface FilterChipsProps<T extends string> {
  label: string;
  values: readonly T[];
  selected: ReadonlySet<T>;
  labelOf?: (v: T) => string;
  onToggle: (v: T) => void;
}

/** Fila de chips marcables (se combinan en O dentro del grupo). */
function FilterChips<T extends string>({
  label,
  values,
  selected,
  labelOf,
  onToggle,
}: FilterChipsProps<T>) {
  if (values.length === 0) return null;
  return (
    <div className="browser-frow stack">
      <span className="browser-flabel">{label}</span>
      <div className="browser-chips">
        {values.map((v) => (
          <button
            key={v}
            type="button"
            className={selected.has(v) ? 'browser-chip on' : 'browser-chip'}
            aria-pressed={selected.has(v)}
            onClick={() => onToggle(v)}
          >
            {labelOf ? labelOf(v) : v}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Menú de colecciones de un sonido: marcar/desmarcar y crear una nueva. */
function CollectionMenu({ entry, button, onClose }: { entry: SoundEntry; button: Element; onClose: () => void }) {
  const collections = usePrefs((s) => s.collections);
  const [nombre, setNombre] = useState('');
  const names = Object.keys(collections).sort((a, b) => a.localeCompare(b));

  const crear = () => {
    const clean = nombre.trim();
    if (clean === '') return;
    createCollection(clean);
    toggleInCollection(clean, entry.id);
    onClose();
  };

  const { left, bottom } = button.getBoundingClientRect();
  return (
    <MenuPortal anchor={button} x={left} y={bottom} onClose={onClose} className="browser-menu">
      <div className="browser-menu-title">{tr(`Colecciones de «${entry.name}»`, `Collections for “${entry.name}”`)}</div>
      {names.length === 0 && <div className="browser-menu-empty">{tr('Aún no tienes colecciones.', "You don't have any collections yet.")}</div>}
      {names.map((name) => {
        const dentro = (collections[name] ?? []).includes(entry.id);
        return (
          <button
            key={name}
            type="button"
            aria-pressed={dentro}
            className={dentro ? 'browser-menu-item on' : 'browser-menu-item'}
            onClick={() => toggleInCollection(name, entry.id)}
          >
            <span className="browser-menu-check">{dentro ? '✓' : ''}</span>
            {name}
          </button>
        );
      })}
      <div className="browser-menu-new">
        <input
          className="browser-search"
          autoFocus
          placeholder={tr('Nueva colección…', 'New collection…')}
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') crear();
          }}
        />
        <button type="button" className="browser-fbtn" onClick={crear}>
          {tr('Crear', 'Create')}
        </button>
      </div>
    </MenuPortal>
  );
}
