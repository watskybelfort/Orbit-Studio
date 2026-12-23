/**
 * ProjectStore: el proyecto vivo + bus de comandos + undo/redo.
 *
 * - `dispatch` es la ÚNICA puerta de mutación (UI, collab, Claude).
 * - `version` incrementa en cada cambio → la UI re-renderiza con
 *   useSyncExternalStore y componentes memoizados.
 * - `mergeKey` fusiona ráfagas (arrastre de una perilla) en un solo undo, que
 *   hace y deshace lo de todos sus tics.
 * - `subscribeCommands` alimenta colaboración y el feed de actividad.
 * - `historyView` + `jumpTo` dan el historial navegable del panel: la lista
 *   completa (pasado + futuro) y el salto a cualquier punto.
 * - `historyTree` + `switchToBranch` son la parte en ÁRBOL: divergir ya no
 *   borra lo deshecho, lo archiva como rama a la que se puede volver
 *   (ver `history-tree.ts` y `docs/HISTORY.md`).
 */

import { foldCommands } from './command-writes';
import { applyCommand, type Command } from './commands';
import { changesNothing, doesNothing, slotRefCommands, touchesSlots, withSlotIds } from './effect-chain';
import {
  branchChain,
  buildTreeView,
  isBranchableOrigin,
  type HistoryBranch,
  type HistoryTreeView,
} from './history-tree';
import { phraseOf } from './history-phrase';
import { tr } from './i18n';
import { newId } from './ids';
import { createEmptyProject } from './model/defaults';
import { paramKeyLabel } from './model/param-text';
import { withMacroKnobs } from './model/prisma';
import { EFFECT_PARAMS, INSTRUMENT_PARAMS } from './model/params';
import type { Project } from './model/types';
import { touchedBy } from './touched';

export interface DispatchOptions {
  /** Etiqueta legible para el historial ("Mover 3 notas"). */
  label?: string;
  /** Quién origina el cambio: 'local' | 'remote:<user>' | 'claude'. */
  origin?: string;
  /** Fusiona con el último entry si comparte mergeKey (perillas). */
  mergeKey?: string;
  /**
   * Hasta cuándo se funde con el anterior de su `mergeKey`, en ms (800 por
   * defecto). Una perilla se mueve seguido; entre dos sonidos que se prueban en
   * un canal se escucha, y siguen siendo la misma prueba.
   */
  mergeWindowMs?: number;
}

export interface HistoryEntry {
  /**
   * Identidad estable de la entrada. Sobrevive a undo/redo (la entrada viaja
   * entre stacks conservando su id), así el panel puede pedir "salta AQUÍ" sin
   * depender de índices que se mueven con cada Ctrl+Z.
   */
  id: string;
  label: string;
  command: Command;
  inverse: Command;
  origin: string;
  mergeKey?: string;
  at: number;
}

/** Una entrada tal como la ve el panel de historial (sin comandos crudos). */
export interface HistoryItem {
  id: string;
  label: string;
  /** 'local' | 'remote:<user>' | 'claude'. */
  origin: string;
  at: number;
  /** true = su cambio está aplicado ahora; false = está en el futuro (rehacible). */
  done: boolean;
  /** Qué clase de cambio es, para su icono. Un lote de lo mismo es eso; uno de todo un poco, `batch`. */
  type: Command['type'];
}

/** El historial completo con el presente marcado. */
export interface HistoryView {
  /**
   * Pasado en orden de aplicación seguido del futuro en el orden en que se
   * rehará. Es el orden de los stacks, no el del reloj: con varios orígenes
   * mezclados el `at` puede ir a saltos, pero así cada fila corresponde 1:1
   * con el punto al que salta.
   */
  entries: HistoryItem[];
  /** Cuántas entradas están aplicadas: el presente va justo antes de `entries[present]`. */
  present: number;
}

export type StoreListener = () => void;
/**
 * `mergeKey` es el del `dispatch` que lo originó (undefined en undo/redo): la
 * colaboración lo lleva en la entrada del log para que el receptor funda la
 * ráfaga igual que el emisor (auditoría 2026-12-17, 01-H2). `inverse` es lo que
 * deshace ESTE comando, no la ráfaga: dice qué había antes.
 */
export type CommandListener = (
  cmd: Command, origin: string, label: string, mergeKey: string | undefined, inverse: Command,
) => void;

const MAX_HISTORY = 500;
const MERGE_WINDOW_MS = 800;
/** Cuántas entradas ajenas se saltan buscando con cuál fundir una ráfaga. */
const MERGE_LOOKBACK = 64;
/**
 * Tope de ramas archivadas. Alto a propósito: una rama son punteros a
 * comandos que ya existían (no copias del proyecto), y perder una rama es
 * justo el fallo que este historial viene a arreglar.
 */
const MAX_BRANCHES = 200;

/**
 * Copia profunda de un comando para el historial. Lo que aplica `applyCommand`
 * pasa a ser parte del proyecto (y lo mutan los comandos siguientes); lo que
 * se anota en el historial no puede moverse con él.
 */
function cloneCommand(cmd: Command): Command {
  return structuredClone(cmd);
}

export class ProjectStore {
  project: Project;
  version = 0;

  /**
   * Sube cada vez que el historial se tira ENTERO: cargar un archivo, unirse a
   * una sala o re-derivar el proyecto tras un merge cruzado. La UI lo mira para
   * poder decir "el historial se reinició" en vez de enseñar una lista vacía
   * sin explicación — que es lo que pasaba hasta ahora en colaboración.
   */
  historyEpoch = 0;

  private listeners = new Set<StoreListener>();
  private commandListeners = new Set<CommandListener>();
  /** Cuántas veces se tocó cada parte (`touched.ts`), y cuántas pudo ser cualquiera. */
  private touches = new Map<string, number>();
  private touchedAll = 0;
  private beforeReplaceListeners = new Set<() => void>();
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  /**
   * Entradas cuyo inverso ya falló desde el último cambio del mundo. No se
   * borran: se saltan en el siguiente intento para que un paso que ya no aplica
   * no deje muerto todo el undo de su origen. Cualquier `dispatch` limpia los
   * dos conjuntos (el mundo cambió; el paso puede volver a aplicar).
   */
  private undoBlocked = new Set<string>();
  private redoBlocked = new Set<string>();
  /** Ramas abandonadas, colgadas del punto del tronco donde se bifurcaron. */
  private branches: HistoryBranch[] = [];
  /**
   * Gestos abiertos por origen (`beginGesture`): para cada `mergeKey`, la
   * entrada del historial que está acumulando ESTE gesto. Mientras el gesto
   * está abierto, la ráfaga se funde sin mirar el reloj.
   */
  private gestures = new Map<string, Map<string, HistoryEntry>>();
  /** Entradas cerradas: ningún `dispatch` posterior se funde con ellas. */
  private sealed = new WeakSet<HistoryEntry>();
  /** Mientras se avisa de un comando que se fundió: cómo era su paso antes, por si la sala no lo deja pasar. */
  private folded: { cmd: Command; inverse: Command; entry: HistoryEntry; before: HistoryEntry } | null = null;

  constructor(project?: Project) {
    this.project = project ?? createEmptyProject();
  }

  // ── Suscripción (React: useSyncExternalStore) ─────────────────────────────

  subscribe = (listener: StoreListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  /**
   * Un número que solo cambia si se tocó alguna de esas partes (`touched.ts`): con él,
   * quien lee dos cosas del proyecto no se repinta por las demás.
   */
  versionOf(parts: readonly string[]): number {
    return parts.reduce((sum, part) => sum + (this.touches.get(part) ?? 0), this.touchedAll);
  }

  /** Escucha cada comando aplicado (collab, feed de Claude, autosave...). */
  subscribeCommands(listener: CommandListener): () => void {
    this.commandListeners.add(listener);
    return () => this.commandListeners.delete(listener);
  }

  /**
   * Escucha «el proyecto va a ser sustituido», ANTES de mutar: el proyecto y el
   * historial actuales siguen en pie cuando corre.
   *
   * Es para quien tiene que decidir sobre el mundo que se va —el barrido de
   * archivos de grabación de `ui/state/sample-gc.ts`, cuya respuesta cambia por
   * completo si se calcula contra el historial NUEVO (vacío: todo se vería
   * abandonado y se tiraría audio que un undo, un redo o un `.orbit` guardado
   * sigue nombrando)—. Quien se suscriba debe capturar su DECISIÓN en el tramo
   * síncrono de su listener: lo que deje para un `await` ya no verá el mundo
   * viejo. Las excepciones se aíslan para que ningún listener pueda cancelar
   * la sustitución ni impedir que se avise a los demás.
   */
  subscribeBeforeReplace(listener: () => void): () => void {
    this.beforeReplaceListeners.add(listener);
    return () => this.beforeReplaceListeners.delete(listener);
  }

  private emit(cmd: Command, inverse: Command, origin: string, label: string, mergeKey?: string) {
    // Un intento que puede terminar en «no ha pasado nada» (el salto de
    // `restoreBranch`) no emite nada AÚN: guarda los eventos en un buffer. Si el
    // intento prospera se sueltan todos (si no, la sala no converge: el otro cliente
    // se queda sin el salto); si se rechaza, se tiran, porque no pasó nada que contar.
    if (this.silencioso !== null) {
      this.silencioso.push({ cmd, inverse, origin, label, mergeKey });
      return;
    }
    this.version++;
    const touched = touchedBy(this.project, cmd);
    if (touched === 'all') this.touchedAll++;
    else for (const part of touched) this.touches.set(part, (this.touches.get(part) ?? 0) + 1);
    // Un listener roto no puede dejar el comando a medias: `dispatch` ya mutó
    // el proyecto y apiló la entrada antes de llegar aquí. Si lanzara, el
    // llamante vería una excepción de un cambio que SÍ se aplicó y SÍ tiene
    // undo, y los demás listeners no se enterarían. Mismo criterio que
    // `replaceProject`.
    for (const l of this.listeners) {
      try {
        l();
      } catch (err) {
        console.warn('[orbit] listener de proyecto roto:', err);
      }
    }
    for (const l of this.commandListeners) {
      try {
        l(cmd, origin, label, mergeKey, inverse);
      } catch (err) {
        console.warn('[orbit] listener de comandos roto:', err);
      }
    }
  }

  // ── Dispatch / undo / redo ────────────────────────────────────────────────

  /**
   * Aplica un comando, lo apunta en el historial, se lo cuenta a quien escuche y
   * devuelve su inverso. null = no cambió nada: a quien iba ya no está (otro lo quitó
   * mientras lo arrastrabas), o pone lo que ya había. Entonces no es un paso —Ctrl+Z tiene que deshacer
   * algo— ni hay nada que contar.
   */
  dispatch(cmd: Command, opts: DispatchOptions = {}): Command | null {
    const origin = opts.origin ?? 'local';
    const label = opts.label ?? describeCommand(cmd, this.project);
    // El historial guarda una FOTO del comando, tomada antes de aplicarlo.
    // `applyCommand` mete en el proyecto los objetos del comando tal cual (el
    // `pattern` de un `addPattern`, el canal de un `addChannel`), así que sin la
    // foto el comando del historial quedaba enlazado con el proyecto vivo: el
    // `addNotes` siguiente del mismo lote llenaba también el `addPattern` ya
    // anotado, y volver a despachar el historial desde el principio (el
    // traspaso del cambio de idioma, crítico ronda 2 N-02) chocaba con «Ya
    // existe: nota». Lo mismo, abajo, con el inverso que aplican undo y redo.
    const { snapshot, inverse } = this.applyFollowingSlots(cmd, origin);
    // Lo de la sala se apunta aunque ya estuviera así: allí es una entrada más del log.
    if (origin.startsWith('remote:') ? doesNothing(inverse) : changesNothing(snapshot, inverse)) return null;
    // El mundo cambió: un paso que ayer no podía aplicarse puede aplicar hoy
    // (Claude repuso la entidad) y uno bloqueado no puede quedarse bloqueado
    // por una decisión vieja.
    this.undoBlocked.clear();
    this.redoBlocked.clear();
    const now = Date.now();

    const top = this.undoStack[this.undoStack.length - 1];
    // Punto de bifurcación: el presente ANTES de anotar este cambio. Es de ahí
    // de donde colgará la rama que estamos a punto de abandonar.
    const forkAt = top?.id ?? null;

    const target = this.mergeTarget(opts.mergeKey, origin, now, opts.mergeWindowMs);
    const folded = target && { cmd: snapshot, inverse, entry: target, before: { ...target } };
    if (target) {
      // Ráfaga: el paso hace y deshace lo de todos sus tics. Quedarse con lo que
      // deshace el primero dejaba restos en cuanto otro tocaba algo más.
      target.inverse = foldCommands(this.project, inverse, target.inverse);
      target.command = foldCommands(this.project, target.command, snapshot);
      // «Tempo → 140 BPM»: la que escribe el propio comando dice dónde quedó.
      if (opts.label === undefined) target.label = label;
      target.at = now;
    } else {
      const entry: HistoryEntry = {
        id: newId(),
        label,
        command: snapshot,
        inverse,
        origin,
        mergeKey: opts.mergeKey,
        at: now,
      };
      this.undoStack.push(entry);
      if (opts.mergeKey) this.gestures.get(origin)?.set(opts.mergeKey, entry);
      if (this.undoStack.length > MAX_HISTORY) this.evictOne();
    }
    // Un comando nuevo saca del futuro SOLO lo de su propio origen: el redo de
    // un colaborador (o de Claude) sobrevive a que yo edite, y el mío sobrevive
    // a que edite otro. Vaciarlo entero borraba en silencio el Ctrl+Y del
    // usuario en cuanto llegaba cualquier cambio ajeno.
    //
    // Y lo que sale del futuro ya no se TIRA: se archiva como rama colgada de
    // `forkAt`. Eso es todo el árbol — divergir deja de ser destructivo.
    this.stashRedo(origin, forkAt);
    // La foto, no `cmd`: aplicado, ya no es lo que se pidió. En un lote que crea un
    // patrón y le pone notas, el `addPattern` las lleva dentro, y quien lo reciba
    // por la sala rechazaría el lote entero («Ya existe: nota»).
    this.folded = folded ?? null;
    this.emit(snapshot, inverse, origin, label, opts.mergeKey);
    this.folded = null;
    return inverse;
  }

  /**
   * Aplica un comando y devuelve la foto de lo aplicado y su inverso (PLG-06).
   *
   * Lo que cambia algo de un efecto sale diciendo de cuál, por su id. Y si lo que
   * cambia es su sitio, las curvas y los LFO lo siguen en el MISMO paso: antes se
   * les pone el id a los que solo llevan número —si no, se quedarían en el hueco—
   * y después, el número de ahora. Lo que llega de la sala se aplica tal cual: ya
   * lo trae hecho, y añadirle algo separaría las dos copias.
   */
  private applyFollowingSlots(given: Command, origin: string): { snapshot: Command; inverse: Command } {
    const remote = origin.startsWith('remote:');
    const cmd = remote ? given : withSlotIds(withMacroKnobs(this.project, given), this.project);
    const touches = remote ? null : touchesSlots(cmd);
    const batch = (commands: Command[]) => ({
      type: 'batch' as const,
      ...(cmd.type === 'batch' && cmd.label !== undefined ? { label: cmd.label } : null),
      commands,
    });
    const before = touches === 'moves' ? slotRefCommands(this.project) : [];
    const own = cmd.type === 'batch' ? cmd.commands : [cmd];
    const first = before.length > 0 ? batch([...before, ...own]) : cmd;
    const snapshot = cloneCommand(first);
    const inverse = applyCommand(this.project, first);

    const after = touches === null ? [] : slotRefCommands(this.project);
    if (after.length === 0) return { snapshot, inverse };
    const parts = snapshot.type === 'batch' ? snapshot.commands : [snapshot];
    const complete = batch([...parts, ...after.map(cloneCommand)]);
    return { snapshot: complete, inverse: batch([applyCommand(this.project, batch(after)), inverse]) };
  }

  /**
   * ¿Con qué entrada se funde este `dispatch`? (o undefined: entrada nueva).
   *
   * - Con un gesto abierto en este origen, con la entrada que ESTE gesto creó
   *   para ese `mergeKey`, sin mirar el reloj: un arrastre que se para a pensar
   *   sigue siendo un solo paso de undo (auditoría 2026-12-17, 03-H3).
   * - Sin gesto, la regla de siempre: la última entrada de este origen, mismo
   *   `mergeKey`, dentro de la ventana de 800 ms, y que no esté sellada. Lo de
   *   OTRO origen que haya caído encima se salta: con alguien editando a la vez,
   *   cada tick suyo partía tu arrastre y lo dejaba en decenas de pasos. Salvo
   *   que toque lo mismo (misma clave): ahí el orden importa y no se funde.
   */
  private mergeTarget(
    mergeKey: string | undefined,
    origin: string,
    now: number,
    windowMs = MERGE_WINDOW_MS,
  ): HistoryEntry | undefined {
    if (!mergeKey) return undefined;
    const gesture = this.gestures.get(origin);
    if (gesture) {
      const entry = gesture.get(mergeKey);
      // Si un undo se la llevó al futuro ya no está en el pasado: entrada nueva.
      return entry && this.undoStack.includes(entry) ? entry : undefined;
    }
    const oldest = Math.max(0, this.undoStack.length - MERGE_LOOKBACK);
    for (let i = this.undoStack.length - 1; i >= oldest; i--) {
      const entry = this.undoStack[i]!;
      if (entry.origin !== origin) {
        if (entry.mergeKey === mergeKey) return undefined;
        continue;
      }
      return entry.mergeKey === mergeKey && !this.sealed.has(entry) && now - entry.at < windowMs
        ? entry
        : undefined;
    }
    return undefined;
  }

  /**
   * El historial pasó del tope: sale UNA entrada. Primero la más vieja de un
   * colaborador (`remote:*`), y solo si no hay ninguna, la más vieja de todas.
   * Con un tope común, la perilla de otro expulsaba todos tus pasos de deshacer
   * (auditoría 2026-12-17, 01-H2: 500 `remote:` y 0 locales). Las remotas no se
   * deshacen desde aquí —cada cual deshace lo suyo en su cliente—, así que son
   * las que menos se pierden.
   */
  private evictOne(): void {
    let index = this.undoStack.findIndex((e) => e.origin.startsWith('remote:'));
    if (index < 0) index = 0;
    const [dropped] = this.undoStack.splice(index, 1);
    if (dropped) this.forgetEntry(dropped.id);
  }

  // ── Gestos (un arrastre = un paso de deshacer) ────────────────────────────

  /**
   * Abre un gesto de `origin` (pointerdown de una perilla, empezar a arrastrar
   * un clip). Mientras esté abierto, cada `dispatch` de ese origen con
   * `mergeKey` se funde en la entrada que el gesto abrió para esa clave, por
   * mucho que el usuario se pare entre medias; y nada del gesto se funde con
   * lo de ANTES de abrirlo (dos arrastres seguidos son dos pasos).
   *
   * **Un gesto, una clave**, toque lo que toque en cada tic: crear la copia y
   * arrastrarla, la frecuencia y la ganancia de un nodo. El paso hace y deshace
   * lo de todos (`foldCommands`). Con dos claves son dos Deshacer.
   * Sin `mergeKey` no se funde nada.
   * Abrir un gesto con otro abierto en el mismo origen cierra el anterior.
   */
  beginGesture(origin = 'local'): void {
    this.endGesture(origin);
    this.sealLatest(origin);
    this.gestures.set(origin, new Map());
  }

  /**
   * Cierra el gesto de `origin` (pointerup / pointercancel / onCommit). Sus
   * entradas quedan selladas: el siguiente `dispatch`, aunque llegue en menos
   * de 800 ms con la misma clave, abre un paso nuevo. Sin gesto abierto es
   * inocuo. Devuelve si había un gesto abierto.
   */
  endGesture(origin = 'local'): boolean {
    const gesture = this.gestures.get(origin);
    if (!gesture) return false;
    for (const entry of gesture.values()) this.sealed.add(entry);
    this.gestures.delete(origin);
    return true;
  }

  /** ¿Hay un gesto abierto en este origen? */
  isGestureOpen(origin = 'local'): boolean {
    return this.gestures.has(origin);
  }

  /**
   * Cierra la ráfaga en curso de `origin` sin abrir gesto: el siguiente
   * `dispatch` con el mismo `mergeKey` ya no se funde con lo anterior. Es lo
   * mínimo que necesita un `onCommit` que no abre gesto al empezar.
   */
  sealMerge(origin = 'local'): void {
    this.endGesture(origin);
    this.sealLatest(origin);
  }

  private sealLatest(origin: string): void {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const entry = this.undoStack[i]!;
      if (entry.origin !== origin) continue;
      this.sealed.add(entry);
      return;
    }
  }

  /**
   * Deshace el último cambio de `origin` (undo por usuario).
   *
   * Si el inverso no aplica —su entidad la borró otro origen, o un `setRoute`
   * que ahora cerraría ciclo— la entrada se QUEDA exactamente donde estaba: no
   * se emite nada y se devuelve false. Antes se sacaba del stack ANTES de
   * aplicar y la excepción se llevaba por delante el paso de undo (y subía a la
   * UI, que no la captura). Como `applyCommand` no deja el proyecto a medias
   * cuando lanza (el batch revierte), el estado previo queda intacto.
   */
  undo(origin = 'local'): boolean {
    return this.undoStep(origin, true);
  }

  /**
   * `skipEmpty`: lo que ya no tiene a quién tocar —un giro de un efecto que otro
   * quitó— se pasa de largo, y Ctrl+Z deshace lo anterior en vez de no hacer nada.
   * Se queda en su sitio por si lo reponen. Un salto por el historial va paso a
   * paso y cuenta: ahí es un paso que no se pudo dar.
   */
  private undoStep(origin: string, skipEmpty: boolean): boolean {
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      if (this.undoStack[i]!.origin !== origin) continue;
      const entry = this.undoStack[i]!;
      // Ya se intentó y falló desde el último cambio del mundo: se salta para
      // que un paso muerto no bloquee los de debajo. La entrada NO se borra.
      if (this.undoBlocked.has(entry.id)) continue;
      let redoInverse: Command;
      try {
        redoInverse = applyCommand(this.project, cloneCommand(entry.inverse));
        if (doesNothing(redoInverse)) {
          if (skipEmpty) continue;
          throw new Error('nada que deshacer');
        }
      } catch {
        this.undoBlocked.add(entry.id);
        return false;
      }
      this.undoStack.splice(i, 1);
      this.redoStack.push({ ...entry, command: entry.inverse, inverse: redoInverse });
      // El mundo cambió: los bloqueos de la otra dirección ya no valen.
      this.redoBlocked.clear();
      this.undoBlocked.clear();
      this.emit(entry.inverse, redoInverse, origin, `${tr('Deshacer', 'Undo')}: ${entry.label}`);
      return true;
    }
    return false;
  }

  /** Rehace el último cambio de `origin`; misma protección que `undo()`. */
  redo(origin = 'local'): boolean {
    return this.redoStep(origin, true);
  }

  private redoStep(origin: string, skipEmpty: boolean): boolean {
    for (let i = this.redoStack.length - 1; i >= 0; i--) {
      if (this.redoStack[i]!.origin !== origin) continue;
      const entry = this.redoStack[i]!;
      if (this.redoBlocked.has(entry.id)) continue;
      let undoInverse: Command;
      try {
        undoInverse = applyCommand(this.project, cloneCommand(entry.inverse));
        if (doesNothing(undoInverse)) {
          if (skipEmpty) continue;
          throw new Error('nada que rehacer');
        }
      } catch {
        this.redoBlocked.add(entry.id);
        return false;
      }
      this.redoStack.splice(i, 1);
      const redone: HistoryEntry = { ...entry, command: entry.inverse, inverse: undoInverse };
      // Un paso rehecho es un paso cerrado: el siguiente arrastre no se funde en él.
      this.sealed.add(redone);
      this.undoStack.push(redone);
      this.redoBlocked.clear();
      this.undoBlocked.clear();
      this.emit(entry.inverse, undoInverse, origin, `${tr('Rehacer', 'Redo')}: ${entry.label}`);
      return true;
    }
    return false;
  }

  /**
   * Quita `cmd`, del que se está avisando ahora mismo: la sala no lo deja pasar. Solo
   * él: si se fundió en un paso con otros que sí valían, esos se quedan, aquí y en el
   * historial. Si salió de un Deshacer, lo contrario es rehacer: otro Deshacer se
   * llevaría por delante el paso anterior.
   */
  takeBack(cmd: Command, origin = 'local'): boolean {
    const folded = this.folded;
    if (folded?.cmd !== cmd) return this.isLastUndone(cmd, origin) ? this.redo(origin) : this.undo(origin);
    this.folded = null;
    let back: Command;
    try {
      back = applyCommand(this.project, cloneCommand(folded.inverse));
    } catch {
      return false;
    }
    Object.assign(folded.entry, folded.before);
    this.emit(folded.inverse, back, origin, `${tr('Deshacer', 'Undo')}: ${describeCommand(cmd, this.project)}`);
    return true;
  }

  /** ¿Es `cmd` lo que hizo el último Deshacer de `origin`? Entonces se quita con `redo`. */
  private isLastUndone(cmd: Command, origin: string): boolean {
    return this.redoStack.filter((entry) => entry.origin === origin).at(-1)?.command === cmd;
  }

  get history(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  /**
   * De esta lista de ids, ¿cuáles ya NO aparecen en ningún comando del
   * historial —pasado, futuro o archivado en una rama— ni en su inverso?
   *
   * Es la pregunta que hace falta para soltar de verdad un sample huérfano
   * (o cualquier otro id que un comando lleve embebido) sin romper undo: uno
   * que el usuario borró hace un momento sigue vivo en el `inverse` de esa
   * misma entrada (`restoreChannel` guarda el canal entero, `sampleId`
   * incluido), así que sigue siendo recuperable y esto NO lo devuelve. Uno
   * cuya entrada ya cayó del historial (tope de 500, o su rama se podó) deja
   * de aparecer en cualquier lado y esto sí lo devuelve — ahí es cuando
   * "deshacer" ya no puede resucitarlo, así que es seguro dejar de contarlo
   * como registrado.
   *
   * Genérico a propósito: no sabe qué es un "sample" ni ningún otro concepto
   * del modelo, solo busca el texto exacto (entre comillas, para que un id
   * no cuente como encontrado por ser prefijo de otro). Un id que aparece de
   * casualidad en OTRO campo del mismo comando solo alarga su vida — nunca lo
   * pierde antes de tiempo — así que el único error posible cae del lado
   * seguro.
   */
  unreachableIds(ids: Iterable<string>): string[] {
    const candidates = new Set(ids);
    if (candidates.size === 0) return [];
    const strike = (cmd: Command) => {
      if (candidates.size === 0) return;
      const text = JSON.stringify(cmd);
      for (const id of candidates) {
        if (text.includes(JSON.stringify(id))) candidates.delete(id);
      }
    };
    for (const e of this.undoStack) {
      strike(e.command);
      strike(e.inverse);
    }
    for (const e of this.redoStack) {
      strike(e.command);
      strike(e.inverse);
    }
    for (const b of this.branches) {
      for (const e of b.entries) {
        strike(e.command);
        strike(e.inverse);
      }
    }
    return [...candidates];
  }

  // ── Historial navegable (panel de historial) ──────────────────────────────

  /**
   * El historial entero para pintarlo: lo hecho (undoStack, del más viejo al
   * más nuevo) seguido de lo rehacible (redoStack al revés, que es el orden en
   * que `redo()` lo irá recuperando). `present` marca la frontera.
   */
  historyView(): HistoryView {
    const entries: HistoryItem[] = [];
    for (const e of this.undoStack) entries.push(toItem(e, true));
    for (let i = this.redoStack.length - 1; i >= 0; i--) {
      entries.push(toItem(this.redoStack[i]!, false));
    }
    return { entries, present: this.undoStack.length };
  }

  /**
   * Salta al estado justo DESPUÉS de la entrada `id` (`null` = antes de todo).
   *
   * Semántica por origen, igual que `undo()`: solo mueve las entradas de
   * `origin`; lo de los demás se queda donde está (clicar un cambio remoto
   * lleva TUS cambios hasta ese punto de la lista, sin tocar los suyos).
   *
   * La coherencia sale gratis porque el salto no manipula los stacks a mano:
   * cuenta cuántos pasos de este origen hay entre el presente y el destino y
   * encadena `undo()`/`redo()`, que ya mueven cada entrada de un stack al otro
   * invirtiendo command/inverse. Al terminar, un Ctrl+Z posterior sigue siendo
   * un undo normal desde el punto nuevo.
   *
   * Devuelve cuántos pasos se aplicaron (0 = ya estábamos ahí, o `id` no está).
   */
  jumpTo(id: string | null, origin = 'local'): number {
    const boundary = this.boundaryOf(id);
    if (boundary === null) return 0;
    return this.saltarHasta(boundary, origin).applied;
  }

  /**
   * El salto de verdad, con el dato que `jumpTo` no enseña: cuántos pasos HABÍA que
   * dar y cuántos se dieron.
   *
   * `applied < esperado` quiere decir que el ancla no se alcanzó: alguien deshizo (o
   * alguien más lo hizo) una entrada de este origen por el camino, y el bucle se paró
   * antes de tiempo. Quien tenga que confiar en haber llegado de verdad —`switchToBranch`
   * — necesita saberlo, porque si no da por bueno un salto a medias y aplica la rama
   * sobre un estado que no es el suyo.
   */
  private saltarHasta(boundary: number, origin: string): { applied: number; esperado: number } {
    const present = this.undoStack.length;
    let steps = 0;

    if (boundary < present) {
      // Atrás: deshacer las entradas de este origen que queden por encima del
      // destino. El conteo se hace ANTES porque undo() encoge el stack.
      const esperado = this.cuantosAtras(boundary, origin);
      let pending = esperado;
      while (pending > 0 && this.undoStep(origin, false)) {
        pending--;
        steps++;
      }
      return { applied: steps, esperado };
    }
    if (boundary > present) {
      // Adelante: rehacer hasta el destino. El futuro en orden es el redoStack
      // al revés, así que las `boundary - present` primeras posiciones desde el
      // tope son justo el tramo que hay que recuperar.
      const esperado = this.cuantosAdelante(boundary, origin);
      let pending = esperado;
      while (pending > 0 && this.redoStep(origin, false)) {
        pending--;
        steps++;
      }
      return { applied: steps, esperado };
    }
    return { applied: 0, esperado: 0 };
  }

  /**
   * Cuántas entradas de este origen habría que DESHACER para llegar a `boundary`
   * (que está por detrás del presente), sin tocar nada.
   */
  private cuantosAtras(boundary: number, origin: string): number {
    let pending = 0;
    for (let i = boundary; i < this.undoStack.length; i++) {
      if (this.undoStack[i]!.origin === origin) pending++;
    }
    return pending;
  }

  /**
   * Eventos encolados mientras hay un intento que puede rechazarse (ver `emit`).
   * `null` = fuera de un intento.
   */
  private silencioso: { cmd: Command; inverse: Command; origin: string; label: string; mergeKey?: string }[] | null = null;

  /**
   * Cuántas entradas de este origen habría que REHACER para llegar a `boundary`
   * (que está por delante del presente), sin tocar nada.
   */
  private cuantosAdelante(boundary: number, origin: string): number {
    let pending = 0;
    for (let i = 0; i < boundary - this.undoStack.length; i++) {
      if (this.redoStack[this.redoStack.length - 1 - i]!.origin === origin) pending++;
    }
    return pending;
  }

  /**
   * Cuántas entradas quedan aplicadas si el presente se pone justo tras `id`
   * (0 para `null` = proyecto virgen). null si ese id ya no existe.
   */
  private boundaryOf(id: string | null): number | null {
    if (id === null) return 0;
    for (let i = 0; i < this.undoStack.length; i++) {
      if (this.undoStack[i]!.id === id) return i + 1;
    }
    for (let i = this.redoStack.length - 1, pos = this.undoStack.length; i >= 0; i--, pos++) {
      if (this.redoStack[i]!.id === id) return pos + 1;
    }
    return null;
  }

  // ── Historial en árbol (ramas abandonadas) ────────────────────────────────

  /** El tronco de `historyView()` más las ramas guardadas, listo para pintar. */
  historyTree(): HistoryTreeView {
    return buildTreeView(this.historyView(), this.branches);
  }

  /** Cuántas ramas hay archivadas ahora mismo. */
  get branchCount(): number {
    return this.branches.length;
  }

  /**
   * Vuelve a una rama abandonada. Devuelve cuántos cambios se re-aplicaron
   * (0 = no se llegó: la rama no existe o su ancla se perdió).
   *
   * No es "restaurar una copia", es CAMBIAR DE CAMINO: el tramo del tronco que
   * dejas atrás se archiva a su vez como rama, así que la operación es
   * simétrica y no pierde nada — se puede ir y volver todas las veces que haga
   * falta. Si la rama cuelga de una entrada que hoy vive dentro de OTRA rama,
   * se sacan las dos en orden (`branchChain`).
   */
  switchToBranch(branchId: string): number {
    const chain = branchChain(this.branches, branchId, this.inTrunk);
    if (!chain) return 0;
    let steps = 0;
    for (const branch of chain) steps += this.restoreBranch(branch);
    return steps;
  }

  /** Tira una rama a la basura (el usuario ya no la quiere ver). */
  dropBranch(branchId: string): boolean {
    const before = this.branches.length;
    // Se van también las que colgaban de ella: sin su tronco no se alcanzan.
    this.branches = this.branches.filter((b) => b.id !== branchId);
    if (this.branches.length === before) return false;
    this.pruneUnreachableBranches();
    this.version++;
    this.notifyListeners();
    return true;
  }

  /**
   * Avisa a los listeners de proyecto aislando cada uno: un listener roto no
   * puede dejar sin aviso a los siguientes ni subir la excepción a quien
   * sustituyó el proyecto (auditoría 2026-12-17, 01-H9: `CommandLogBinding`
   * ya no llamaba a `notifyProjectReplaced` y el kernel se quedaba sin samples).
   */
  private notifyListeners(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch (err) {
        console.warn('[orbit] listener de proyecto roto:', err);
      }
    }
  }

  /** ¿Esta entrada sigue en el camino sacado (pasado o futuro)? */
  private inTrunk = (entryId: string): boolean =>
    this.undoStack.some((e) => e.id === entryId) ||
    this.redoStack.some((e) => e.id === entryId);

  /** Los ids del tronco de una vez, para preguntar muchas veces seguidas. */
  private trunkIds(): Set<string> {
    const ids = new Set<string>();
    for (const e of this.undoStack) ids.add(e.id);
    for (const e of this.redoStack) ids.add(e.id);
    return ids;
  }

  /**
   * Saca del futuro todo lo de `origin` y lo archiva como rama colgada de
   * `anchorId`. Devuelve la rama creada, o null si no había nada que guardar.
   *
   * Las de `remote:*` se descartan como siempre: ver `isBranchableOrigin`.
   */
  private stashRedo(origin: string, anchorId: string | null): HistoryBranch | null {
    const kept: HistoryEntry[] = [];
    const taken: HistoryEntry[] = [];
    for (const e of this.redoStack) (e.origin === origin ? taken : kept).push(e);
    if (taken.length === 0) return null;
    this.redoStack = kept;
    if (!isBranchableOrigin(origin)) return null;

    // El redoStack guarda el futuro al revés (el tope es lo siguiente a
    // rehacer): darle la vuelta lo deja en orden de aplicación, que es como se
    // lee una rama.
    taken.reverse();
    const branch: HistoryBranch = {
      id: newId(),
      anchorId,
      origin,
      at: Date.now(),
      entries: taken,
    };
    this.branches.push(branch);
    if (this.branches.length > MAX_BRANCHES) {
      this.branches.shift();
      this.pruneUnreachableBranches();
    }
    return branch;
  }

  /**
   * Saca UNA rama al tronco. El orden importa:
   *
   * 1. Ponerse en el punto de bifurcación (`jumpTo`, que solo mueve lo de este
   *    origen — lo de Claude y lo de la sala se queda donde está).
   * 2. Archivar lo que quede en el futuro de este origen: es el camino que
   *    abandonamos, y si no sale de ahí se mezclaría con el que entra.
   * 3. Meter las entradas de la rama en el futuro y rehacerlas una a una.
   *
   * Los `inverse` de la rama se capturaron con el proyecto en el estado del
   * ancla, así que valen exactamente porque el paso 1 nos devuelve ahí. Es la
   * misma suposición que ya hace el undo por origen; si aun así un comando no
   * aplica, se para donde pueda y se devuelve lo que sí entró.
   */
  private restoreBranch(branch: HistoryBranch): number {
    if (branch.anchorId !== null) {
      const present = this.undoStack.some((e) => e.id === branch.anchorId);
      const future = this.redoStack.find((e) => e.id === branch.anchorId);
      // Un ancla que se fue al FUTURO por un undo ajeno no se puede alcanzar:
      // saltar solo los pasos de este origen no la trae de vuelta (BUG 006). Si
      // está en el futuro pero es de este mismo origen, el salto sí puede
      // rehacerla y se deja pasar.
      if (!present && !(future && future.origin === branch.origin)) return 0;
    }
    const { origin } = branch;

    // ¿Se puede siquiera intentar? La respuesta es SIN MOVER NADA: si el ancla no está
    // en el tronco, o si no hay pasos de este origen hasta ella, el presente no se va a
    // poder dejar encima y el intento solo desharía lo de arriba de camino
    // (medido: el ancla estaba al otro lado del presente, `pasos` era 0 y el rechazo
    // llegaba DESPUÉS de haber deshecho, dejando `timeSig` en 4/4 y la versión subida).
    const destino = this.boundaryOf(branch.anchorId)!;
    // La dirección del salto, para poder deshacerlo si se queda a medias: lo que se
    // deshizo se vuelve a rehacer, y al revés. Ojo con acertar: `undo` a destajo
    // deshacía el ANCLA y dejaba el proyecto en otro sitio distinto.
    const haciaAtras = destino < this.undoStack.length;
    // El intento se hace EN SILENCIO y con COPIA de los dos stacks: si al final se rechaza,
    // el proyecto, el historial (incluso sus ids y fechas), y la versión tienen que quedar
    // como estaban, porque no pasó nada que contar (medido: el rechazo dejaba la versión
    // 5→6, y restoring solo el proyecto no bastaba porque undo/redo crean entradas
    // nuevas). Las entradas no se mutan —undo/redo las copian—, así que restaurar los
    // arrays devuelve el historial EXACTO.
    const undoCopia = [...this.undoStack];
    const redoCopia = [...this.redoStack];
    this.silencioso = [];
    const salto = this.saltarHasta(destino, origin);
    /*
     * `applied === esperado` es la garantía que importa: se dieron TODOS los
     * pasos de ESTE origen que había que dar. Antes además se exigía que la
     * última entrada del undoStack fuera el ancla, y eso convertía en
     * irrecuperable cualquier rama que tuviera una entrada de otro origen
     * (Claude, un peer) por encima: el salto por origen la dejaba ahí y el
     * ancla —más abajo— nunca era `at(-1)`. El panel la pintaba alcanzable y
     * «Volver aquí» no hacía nada.
     */
    const ok = salto.applied === salto.esperado;
    if (!ok) {
      // Se deshace lo aplicado y, con ello, se restituye el historial entero.
      for (let i = 0; i < salto.applied; i++) {
        const devuelto = haciaAtras ? this.redoStep(origin, false) : this.undoStep(origin, false);
        if (!devuelto) break;
      }
      this.undoStack = undoCopia;
      this.redoStack = redoCopia;
    }
    // Se sueltan los eventos del salto si el intento prospera; si no, al cubo: ni la
    // versión ni la sala se enteran de un intento que no fue.
    const eventos = this.silencioso;
    this.silencioso = null;
    if (!ok) return 0;
    for (const e of eventos ?? []) this.emit(e.cmd, e.inverse, e.origin, e.label, e.mergeKey);

    this.stashRedo(origin, branch.anchorId);
    this.branches = this.branches.filter((b) => b.id !== branch.id);

    for (let i = branch.entries.length - 1; i >= 0; i--) {
      this.redoStack.push(branch.entries[i]!);
    }
    let steps = 0;
    try {
      while (steps < branch.entries.length && this.redoStep(origin, false)) steps++;
    } catch (err) {
      console.warn('[historial] la rama no se pudo rehacer entera:', err);
    }
    return steps;
  }

  /** Una entrada se cayó del historial (tope de 500): sus ramas no se recolocan. */
  private forgetEntry(entryId: string): void {
    const before = this.branches.length;
    this.branches = this.branches.filter((b) => b.anchorId !== entryId);
    // Si no colgaba ninguna rama de la entrada caída, no hay nada nuevo
    // inalcanzable: las cadenas que llegaban al tronco siguen llegando. Podar
    // siempre costaba 1,29 ms por dispatch con el historial lleno y 200 ramas
    // (auditoría 2026-12-17, 01-H7).
    if (this.branches.length !== before) this.pruneUnreachableBranches();
  }

  /** Quita las ramas cuya cadena de anclas ya no llega al tronco. */
  private pruneUnreachableBranches(): void {
    const trunk = this.trunkIds();
    const inTrunk = (entryId: string): boolean => trunk.has(entryId);
    this.branches = this.branches.filter(
      (b) => branchChain(this.branches, b.id, inTrunk) !== null,
    );
  }

  /**
   * Sustituye el proyecto entero (cargar archivo, unirse a una sala, re-derivar
   * tras un merge cruzado). Limpia el historial Y las ramas: sus comandos
   * guardaban inversos calculados contra un proyecto que ya no existe, y
   * re-aplicarlos daría basura. Sube `historyEpoch` para que la UI lo pueda
   * contar en vez de enseñar una lista vacía sin motivo.
   */
  replaceProject(project: Project): void {
    // Aviso ANTES de mutar, y a salvo de excepciones: el proyecto y el
    // historial de arriba siguen siendo los viejos cuando corre (ver
    // `subscribeBeforeReplace`).
    for (const l of [...this.beforeReplaceListeners]) {
      try {
        l();
      } catch {
        // Un listener roto no puede cancelar la sustitución del proyecto.
      }
    }
    this.project = project;
    this.undoStack = [];
    this.redoStack = [];
    this.branches = [];
    this.gestures.clear();
    this.historyEpoch++;
    this.version++;
    this.touchedAll++;
    this.notifyListeners();
  }
}

const effectParam = (key: string): string => paramKeyLabel(EFFECT_PARAMS, key);

function toItem(e: HistoryEntry, done: boolean): HistoryItem {
  return { id: e.id, label: e.label, origin: e.origin, at: e.at, done, type: typeOf(e.command) };
}

function typeOf(cmd: Command): Command['type'] {
  if (cmd.type !== 'batch') return cmd.type;
  const types = new Set(cmd.commands.map(typeOf));
  return types.size === 1 ? [...types][0]! : 'batch';
}

/**
 * Etiqueta humana por defecto para el historial. Con el proyecto —como está ANTES de
 * aplicarlo—, dice a qué canal, pista o efecto le tocó.
 */
export function describeCommand(cmd: Command, project?: Project): string {
  const phrase = project && phraseOf(cmd, project);
  if (phrase) return phrase;
  switch (cmd.type) {
    case 'setTempo': return `Tempo → ${cmd.tempo} BPM`;
    case 'setSwing': return 'Swing';
    case 'setTimeSig': return tr('Compás', 'Time signature');
    case 'setMeta': return tr('Info del proyecto', 'Project info');
    case 'addChannel': return tr(`Añadir canal "${cmd.channel.name}"`, `Add channel "${cmd.channel.name}"`);
    case 'removeChannel': return tr('Borrar canal', 'Delete channel');
    case 'restoreChannel': return tr(`Restaurar canal "${cmd.channel.name}"`, `Restore channel "${cmd.channel.name}"`);
    case 'patchChannel': return tr('Ajustar canal', 'Edit channel');
    case 'setChannelParam': return tr(`Canal: ${paramKeyLabel(INSTRUMENT_PARAMS, cmd.key)}`, `Channel: ${paramKeyLabel(INSTRUMENT_PARAMS, cmd.key)}`);
    case 'moveChannel': return tr('Reordenar canales', 'Reorder channels');
    case 'addChannelGroup': return tr(`Carpeta "${cmd.group.name}"`, `Folder "${cmd.group.name}"`);
    case 'removeChannelGroup': return tr('Deshacer carpeta', 'Ungroup folder');
    case 'patchChannelGroup': return tr('Ajustar carpeta', 'Edit folder');
    case 'setChannelEffect': return cmd.slot ? tr('Insertar efecto en el canal', 'Insert channel effect') : tr('Quitar efecto del canal', 'Remove channel effect');
    case 'patchChannelEffect': return tr('Efecto del canal', 'Channel effect');
    case 'setChannelEffectParam': return tr(`Efecto del canal: ${effectParam(cmd.key)}`, `Channel effect: ${effectParam(cmd.key)}`);
    case 'addPattern': return tr(`Añadir "${cmd.pattern.name}"`, `Add "${cmd.pattern.name}"`);
    case 'removePattern': return tr('Borrar patrón', 'Delete pattern');
    case 'restorePattern': return tr(`Restaurar "${cmd.pattern.name}"`, `Restore "${cmd.pattern.name}"`);
    case 'patchPattern': return tr('Ajustar patrón', 'Edit pattern');
    case 'addNotes': return tr(`${cmd.notes.length} nota(s)`, `${cmd.notes.length} note(s)`);
    case 'removeNotes': return tr(`Borrar ${cmd.noteIds.length} nota(s)`, `Delete ${cmd.noteIds.length} note(s)`);
    case 'restoreNotes': return tr(`Restaurar ${cmd.notes.length} nota(s)`, `Restore ${cmd.notes.length} note(s)`);
    case 'patchNotes': return tr(`Editar ${cmd.patches.length} nota(s)`, `Edit ${cmd.patches.length} note(s)`);
    case 'addPlaylistTrack': return tr('Añadir pista', 'Add track');
    case 'removePlaylistTrack': return tr('Borrar pista', 'Delete track');
    case 'restorePlaylistTrack': return tr('Restaurar pista', 'Restore track');
    case 'patchPlaylistTrack': return tr('Ajustar pista', 'Edit track');
    case 'addClips': return `${cmd.clips.length} clip(s)`;
    case 'removeClips': return tr(`Borrar ${cmd.clipIds.length} clip(s)`, `Delete ${cmd.clipIds.length} clip(s)`);
    case 'restoreClips': return tr('Restaurar clips', 'Restore clips');
    case 'patchClips': return tr(`Editar ${cmd.patches.length} clip(s)`, `Edit ${cmd.patches.length} clip(s)`);
    case 'addSections': return cmd.sections.length === 1 ? tr(`Sección "${cmd.sections[0]!.name}"`, `Section "${cmd.sections[0]!.name}"`) : tr(`${cmd.sections.length} secciones`, `${cmd.sections.length} sections`);
    case 'removeSections': return tr(`Borrar ${cmd.sectionIds.length} sección(es)`, `Delete ${cmd.sectionIds.length} section(s)`);
    case 'restoreSections': return tr('Restaurar secciones', 'Restore sections');
    case 'patchSections': return tr(`Editar ${cmd.patches.length} sección(es)`, `Edit ${cmd.patches.length} section(s)`);
    case 'addArrangement': return tr(`Versión del arreglo «${cmd.arrangement.name}»`, `Arrangement version “${cmd.arrangement.name}”`);
    case 'removeArrangement': return tr('Borrar versión del arreglo', 'Delete arrangement version');
    case 'restoreArrangement': return tr('Restaurar versión del arreglo', 'Restore arrangement version');
    case 'patchArrangement': return tr('Renombrar versión del arreglo', 'Rename arrangement version');
    case 'setActiveArrangement': return tr('Cambiar de versión del arreglo', 'Switch arrangement version');
    case 'setLayout': return cmd.windows ? tr(`Guardar layout "${cmd.name}"`, `Save layout "${cmd.name}"`) : tr(`Borrar layout "${cmd.name}"`, `Delete layout "${cmd.name}"`);
    case 'addLfos': return `${cmd.lfos.length} LFO(s)`;
    case 'removeLfos': return tr(`Quitar ${cmd.lfoIds.length} LFO(s)`, `Remove ${cmd.lfoIds.length} LFO(s)`);
    case 'restoreLfos': return tr('Restaurar LFO(s)', 'Restore LFO(s)');
    case 'patchLfo': return tr('Ajustar LFO', 'Edit LFO');
    case 'addMarker': return tr(`Marcador "${cmd.marker.name}"`, `Marker "${cmd.marker.name}"`);
    case 'removeMarker': return tr('Borrar marcador', 'Delete marker');
    case 'patchMarker': return tr('Editar marcador', 'Edit marker');
    case 'patchMixerTrack': return 'Mixer';
    case 'setEffect': return cmd.slot ? tr('Insertar efecto', 'Insert effect') : tr('Quitar efecto', 'Remove effect');
    case 'patchEffect': return tr('Efecto', 'Effect');
    case 'setEffectParam': return tr(`Efecto: ${effectParam(cmd.key)}`, `Effect: ${effectParam(cmd.key)}`);
    case 'patchSend': return tr('Ajustar send', 'Edit send');
    case 'setSend': return 'Send';
    case 'setRoute': return 'Routing';
    case 'setInputEffect': return cmd.slot ? tr('Efecto de entrada', 'Input effect') : tr('Quitar efecto de entrada', 'Remove input effect');
    case 'patchInputEffect': return tr('Efecto de entrada', 'Input effect');
    case 'setInputEffectParam': return tr(`Efecto de entrada: ${effectParam(cmd.key)}`, `Input effect: ${effectParam(cmd.key)}`);
    case 'moveEffect': return tr('Mover efecto', 'Move effect');
    case 'moveEffectToInput': return tr('Grabar con el efecto', 'Record with the effect');
    case 'moveInputToEffect': return tr('Mover a inserts', 'Move to inserts');
    case 'addInputRoute': return tr(`Entrada "${cmd.route.name}"`, `Input "${cmd.route.name}"`);
    case 'removeInputRoute': return tr('Quitar entrada', 'Remove input');
    case 'patchInputRoute': return tr('Ajustar entrada', 'Edit input');
    case 'registerSample': return `Sample "${cmd.sample.name}"`;
    case 'unregisterSample': return tr('Quitar sample', 'Remove sample');
    case 'patchSample': return tr('Renombrar sample', 'Rename sample');
    case 'setTranscript': return cmd.transcript ? tr('Editar letra', 'Edit lyrics') : tr('Quitar letra', 'Remove lyrics');
    case 'setPrompterTrack': return cmd.trackId ? tr('Pista del teleprompter', 'Teleprompter track') : tr('Quitar teleprompter', 'Remove teleprompter');
    case 'setProjectKey': return cmd.key ? tr('Tonalidad del tema', 'Song key') : tr('Quitar tonalidad', 'Remove key');
    case 'setVocalTune': return cmd.tune ? tr('Afinar al tema', 'Tune to the song') : tr('Quitar afinación', 'Remove tuning');
    case 'patchTunedNote': return tr('Editar nota de voz', 'Edit vocal note');
    case 'setPrintedTake': return cmd.take ? tr('Toma impresa', 'Printed take') : tr('Quitar toma impresa', 'Remove printed take');
    case 'usePrintedTake': return cmd.use === 'raw' ? tr('Usar la voz cruda', 'Use the raw vocal') : tr('Usar la toma impresa', 'Use the printed take');
    case 'batch': return cmd.label ?? tr(`${cmd.commands.length} cambios`, `${cmd.commands.length} changes`);
  }
}
