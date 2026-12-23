/**
 * Lo último que se eligió en cada lista con buscador, para que lo de siempre salga
 * arriba. Es una costumbre de quien usa la app y no algo del beat: va en sus ajustes.
 */

/** Cuántos se recuerdan de cada lista. */
const KEEP = 12;

const picks = new Map<string, readonly string[]>();

/** Del más reciente al más viejo. */
export const recentPicks = (list: string): readonly string[] => picks.get(list) ?? [];

/** Sube uno al principio. Se guarda sin esperar al disco: ya se eligió. */
export function rememberPick(list: string, id: string): void {
  picks.set(list, [id, ...recentPicks(list).filter((x) => x !== id)].slice(0, KEEP));
  void window.orbit?.settings.set({ recentPicks: Object.fromEntries(picks) });
}

const ids = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, KEEP) : []);

/** Se llama una vez, al arrancar. */
export async function loadRecentPicks(): Promise<void> {
  try {
    const settings = await window.orbit?.settings.get();
    if (!settings) return;
    // La paleta los guardaba aparte hasta la v4.0.
    picks.set('commands', ids(settings['paletteRecent']));
    for (const [list, raw] of Object.entries((settings['recentPicks'] as Record<string, unknown> | null) ?? {})) picks.set(list, ids(raw));
  } catch {
    // Sin ajustes legibles la lista funciona igual, solo sin memoria.
  }
}
