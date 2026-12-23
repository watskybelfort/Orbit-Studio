/**
 * Mini-vista de las notas de un patrón dentro de su clip, con caché.
 *
 * Antes se recalculaba desde cero en cada dibujo (aplanar todas las notas de
 * todos los canales y buscar su rango): 0,35 s de cada 60 en el perfil, con la
 * Playlist redibujándose en cada fotograma.
 *
 * **Por qué la caché va por proyecto y no por la identidad del patrón.** El
 * store muta el proyecto EN SITIO (ver `state/useProject.ts`): editar una nota
 * no crea un patrón nuevo, así que `project.patterns[id]` es el MISMO objeto
 * antes y después, y una caché por identidad del patrón enseñaría las notas
 * viejas para siempre. Lo que sí es nuevo en cada versión es la foto que
 * entrega `useProject()` (un clon superficial por versión), y eso es lo que
 * invalida: mientras el proyecto no cambie, cada patrón se calcula una vez; en
 * cuanto cambia, se recalcula —solo— lo que se vuelva a pintar. Dentro de una
 * misma foto la entrada se comprueba además contra el objeto del patrón, por si
 * un id pasara a apuntar a otro.
 */

/** Lo que el dibujo necesita de una nota. */
export interface PreviewNote {
  start: number;
  duration: number;
  key: number;
}

/** Lo que el dibujo necesita de un patrón. */
export interface PreviewPattern {
  notes: Record<string, readonly PreviewNote[]>;
}

export interface PatternPreview {
  notes: PreviewNote[];
  /** Nota más grave y rango (≥ 1) para repartir el alto del clip. */
  min: number;
  span: number;
  /** Todas las notas están a la misma altura (un bombo, una caja). */
  flat: boolean;
}

/** Aplana las notas de todos los canales del patrón y mide su rango. */
export function buildPatternPreview(pat: PreviewPattern | undefined): PatternPreview {
  const notes: PreviewNote[] = [];
  let min = Infinity;
  let max = -Infinity;
  if (pat) {
    for (const list of Object.values(pat.notes)) {
      for (const n of list) {
        notes.push(n);
        if (n.key < min) min = n.key;
        if (n.key > max) max = n.key;
      }
    }
  }
  return { notes, min, span: Math.max(1, max - min), flat: max <= min };
}

export class PatternPreviewCache {
  private owner: unknown = null;
  private readonly entries = new Map<string, { pattern: PreviewPattern | undefined; preview: PatternPreview }>();
  /** Cuántas vistas se han calculado de verdad (para los tests). */
  builds = 0;

  /**
   * La vista del patrón `id` tal como está en `owner` (la foto del proyecto de
   * este dibujo). Un `owner` distinto del anterior vacía la caché.
   */
  get(owner: object, id: string, pattern: PreviewPattern | undefined): PatternPreview {
    if (owner !== this.owner) {
      this.owner = owner;
      this.entries.clear();
    }
    const hit = this.entries.get(id);
    if (hit && hit.pattern === pattern) return hit.preview;
    this.builds++;
    const preview = buildPatternPreview(pattern);
    this.entries.set(id, { pattern, preview });
    return preview;
  }
}
