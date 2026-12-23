export interface WorkspaceSize { w: number; h: number }
export interface WindowBox extends WorkspaceSize { x: number; y: number }

/** Punto del puntero, en px de layout (los mismos del rect del escritorio). */
export interface WorkspacePoint { x: number; y: number }

/** Zonas de acople: media pantalla a un lado o maximizar (franja superior). */
export type SnapZone = 'left' | 'right' | 'top';

/**
 * Franja de acople, en px. 14 es el orden de magnitud que usan las ventanas
 * nativas de Windows y se siente «pegajoso» sin robar clics: el asa de
 * redimensión de estas ventanas mide justo 14, así que el gesto se reconoce
 * con la misma tolerancia con la que se agarra.
 */
export const SNAP_EDGE = 14;

/** Mínimos compartidos por el render de Workspace y sus presets. */
export const PRESET_EDITOR_MINIMUMS = {
  channelRack: { w: 320, h: 200 },
  pianoRoll: { w: 560, h: 200 },
  playlist: { w: 480, h: 200 },
  mixer: { w: 560, h: 200 },
} as const;

/**
 * Geometría visible, no persistida. Al recuperar espacio vuelve el tamaño que
 * el usuario guardó; arrastrar parte de esta caja para que no haya saltos.
 * En pantallas menores que el mínimo prima poder llegar a los controles.
 */
export function fitWindowToWorkspace(
  box: WindowBox,
  area: WorkspaceSize | null,
  minimum: WorkspaceSize,
): WindowBox {
  if (!area || area.w <= 0 || area.h <= 0) return box;
  const w = Math.min(area.w, Math.max(minimum.w, box.w));
  const h = Math.min(area.h, Math.max(minimum.h, box.h));
  return {
    w,
    h,
    x: Math.max(0, Math.min(box.x, area.w - w)),
    y: Math.max(0, Math.min(box.y, area.h - h)),
  };
}

/** Un layout por dentro: solo importa la caja y si está abierta. */
type LayoutBox = WindowBox & { open: boolean };

/**
 * El arreglo sin esa ventana, con su hueco repartido entre las que lo tocan:
 * quitar el Piano Roll de «Componer» deja al Channel Rack a todo el ancho, y no
 * media ventana vacía. Crecen las de un lado solo si entre todas lo cubren
 * exacto, que es cuando no se pisan con nadie, o si es una sola, empieza arriba del
 * todo y debajo no tiene a nadie (el rack mide lo que lleva); si ninguno encaja, el
 * hueco se queda. La primera que se prueba es la de la izquierda: suele ser la principal.
 */
export function closeLayoutGap<T extends LayoutBox>(windows: Readonly<Record<string, T>>, id: string): Record<string, T> {
  const { [id]: gone, ...rest } = windows as Record<string, T>;
  if (!gone?.open) return rest;
  const others = Object.entries(rest).filter(([, b]) => b.open && b.w > 0 && b.h > 0);
  const right = gone.x + gone.w;
  const bottom = gone.y + gone.h;
  const sides: { touches: (b: T) => boolean; vertical: boolean; grow: (b: T) => T }[] = [
    { touches: (b) => b.x + b.w === gone.x, vertical: true, grow: (b) => ({ ...b, w: b.w + gone.w }) },
    { touches: (b) => b.x === right, vertical: true, grow: (b) => ({ ...b, x: gone.x, w: b.w + gone.w }) },
    { touches: (b) => b.y + b.h === gone.y, vertical: false, grow: (b) => ({ ...b, h: b.h + gone.h }) },
    { touches: (b) => b.y === bottom, vertical: false, grow: (b) => ({ ...b, y: gone.y, h: b.h + gone.h }) },
  ];
  for (const { touches, vertical, grow } of sides) {
    const near = others.filter(([, b]) => touches(b)
      && (vertical ? b.y >= gone.y && b.y + b.h <= bottom : b.x >= gone.x && b.x + b.w <= right));
    const covered = near.reduce((sum, [, b]) => sum + (vertical ? b.h : b.w), 0);
    const only = vertical && near.length === 1 ? near[0]![1] : undefined;
    const alone = only !== undefined && only.y === gone.y
      && !others.some(([, b]) => b.y >= only.y + only.h && b.x < only.x + only.w && b.x + b.w > only.x);
    if (covered !== (vertical ? gone.h : gone.w) && !alone) continue;
    return { ...rest, ...Object.fromEntries(near.map(([key, b]) => [key, grow(b)])) };
  }
  return rest;
}

/**
 * Lo que ocupa el arreglo de ventanas: el borde derecho e inferior más lejano
 * de las cajas guardadas de las ventanas internas abiertas.
 */
export function arrangementExtent(boxes: Iterable<WindowBox>): WorkspaceSize {
  let w = 0;
  let h = 0;
  for (const b of boxes) {
    w = Math.max(w, b.x + b.w);
    h = Math.max(h, b.y + b.h);
  }
  return { w, h };
}

/**
 * La caja que se pinta cuando el escritorio encoge (C-18, segunda ronda): al
 * pasar de la pantalla grande a 1280, recortar cada ventana por su cuenta
 * (`fitWindowToWorkspace`) las amontonaba en la esquina —el Piano Roll
 * encima del rack, el Mixer encima de los dos—. Si el arreglo entero
 * (`extent`) no cabe, se escala como un todo, en x y en y por separado,
 * hasta caber: lo que estaba lado a lado sigue lado a lado. Después se
 * recorta como siempre (los mínimos mandan). Es geometría de pintado, no se
 * guarda: al volver a la pantalla grande vuelve el arreglo del usuario.
 */
export function fitArrangementToWorkspace(
  box: WindowBox,
  extent: WorkspaceSize | null,
  area: WorkspaceSize | null,
  minimum: WorkspaceSize,
): WindowBox {
  if (!area || area.w <= 0 || area.h <= 0 || !extent) return fitWindowToWorkspace(box, area, minimum);
  const sx = extent.w > area.w ? area.w / extent.w : 1;
  const sy = extent.h > area.h ? area.h / extent.h : 1;
  if (sx === 1 && sy === 1) return fitWindowToWorkspace(box, area, minimum);
  const x = Math.round(box.x * sx);
  const y = Math.round(box.y * sy);
  const scaled = {
    x,
    y,
    // Los bordes se escalan, no el ancho: dos ventanas que se tocaban se
    // siguen tocando sin un píxel de hueco ni de solape por el redondeo.
    w: Math.round((box.x + box.w) * sx) - x,
    h: Math.round((box.y + box.h) * sy) - y,
  };
  return fitWindowToWorkspace(scaled, area, minimum);
}

/**
 * El `arrangementExtent` de las ventanas internas abiertas (las
 * desacopladas viven en su propia ventana nativa y no cuentan).
 */
export function openArrangementExtent(
  windows: Readonly<Record<string, WindowBox & { open: boolean; detached?: boolean }>>,
  detached: Readonly<Record<string, boolean | undefined>> = {},
): WorkspaceSize {
  return arrangementExtent(Object.entries(windows).filter(([id, w]) => w.open && !w.detached && !detached[id]).map(([, w]) => w));
}

/** ¿El arreglo de ventanas se está pintando escalado para caber? */
export function arrangementScaled(extent: WorkspaceSize | null, area: WorkspaceSize | null): boolean {
  return !!extent && !!area && area.w > 0 && area.h > 0 && (extent.w > area.w || extent.h > area.h);
}

/**
 * Tamaño de una ventana mientras se redimensiona, sin pasarse del borde del
 * escritorio.
 *
 * El render ya recorta (`fitWindowToWorkspace`), y por eso el gesto se sentía
 * roto: al arrastrar el asa hacia la derecha la ventana dejaba de crecer en
 * pantalla mientras el store seguía creciendo; al volver hacia la izquierda no
 * pasaba nada visible durante cientos de píxeles. Acotar aquí hace que el
 * store y lo que se ve cuenten la misma historia desde el primer píxel.
 *
 * `area` nula (ventana desacoplada: su tamaño lo manda el sistema) no acota,
 * solo respeta los mínimos.
 */
export function clampResize(
  box: WindowBox,
  area: WorkspaceSize | null,
  minimum: WorkspaceSize,
): WorkspaceSize {
  if (!area || area.w <= 0 || area.h <= 0) {
    return { w: Math.max(minimum.w, box.w), h: Math.max(minimum.h, box.h) };
  }
  const maxW = Math.max(Math.min(minimum.w, area.w), area.w - Math.max(0, box.x));
  const maxH = Math.max(Math.min(minimum.h, area.h), area.h - Math.max(0, box.y));
  return {
    w: Math.min(Math.max(minimum.w, box.w), maxW),
    h: Math.min(Math.max(minimum.h, box.h), maxH),
  };
}

// ── Maximizar y acoplar ──────────────────────────────────────────────────────

/**
 * Caja maximizada: ocupa el escritorio desde la esquina.
 *
 * El mínimo NO puede empujar la caja fuera del área: en una pantalla más chica
 * que él manda la pantalla, la misma política que `fitWindowToWorkspace` y
 * `clampResize` (si no, «maximizar» en un portátil al 150 % escondería el asa
 * de cierre justo cuando el usuario pide ver todo).
 */
export function maximizeBox(area: WorkspaceSize, minimum: WorkspaceSize): WindowBox {
  const w = Math.max(0, Math.min(Math.max(minimum.w, area.w), area.w));
  const h = Math.max(0, Math.min(Math.max(minimum.h, area.h), area.h));
  return { x: 0, y: 0, w, h };
}

/**
 * Caja acoplada a una mitad (`left`/`right`) o maximizada (`top`: la franja
 * superior del escritorio es la zona de maximizar).
 *
 * Si el escritorio no da para dos mínimos, no hay reparto posible y se devuelve
 * el área completa; una mitad de 120 px para un mínimo de 320 solo escondería
 * controles y encima mentiría sobre dónde va la ventana. Nunca devuelve
 * negativos, ni siquiera con un área a cero.
 */
export function tileBox(
  area: WorkspaceSize,
  side: SnapZone,
  minimum: WorkspaceSize = { w: 0, h: 0 },
): WindowBox {
  if (side === 'top') return maximizeBox(area, minimum);
  const full = maximizeBox(area, minimum);
  const half = Math.floor(Math.max(0, area.w) / 2);
  if (half < Math.max(0, minimum.w)) return full;
  return {
    x: side === 'left' ? 0 : Math.max(0, area.w - half),
    y: 0,
    // El alto sale de `full` para respetar la regla del mínimo contra el área.
    w: half,
    h: full.h,
  };
}

/**
 * Zona de acople bajo el puntero, o `null` si está lejos de un borde.
 *
 * `area` es el rectángulo de `.workspace` **en px de layout** —los de
 * `getBoundingClientRect()`, que ya vienen con la escala de UI aplicada por el
 * shim; no hay que dividir por el zoom—. `point` va en esa misma unidad
 * (`clientX/clientY`).
 *
 * Las franjas laterales ganan en las esquinas: el gesto frecuente es media
 * pantalla y la franja superior sigue disponible en todo el ancho salvo esos
 * pocos píxeles. Fuera del escritorio (ratón sobre el navegador o el panel de
 * Claude, que son hermanos del workspace) no hay acople: esas zonas no son
 * parte del escritorio interno.
 */
export function snapZoneAt(
  point: WorkspacePoint,
  area: WindowBox,
  edge: number = SNAP_EDGE,
): SnapZone | null {
  if (area.w <= 0 || area.h <= 0 || edge <= 0) return null;
  const dx = point.x - area.x;
  const dy = point.y - area.y;
  if (dx < 0 || dy < 0 || dx > area.w || dy > area.h) return null;
  // Sin dos franjas laterales no hay mitad que ofrecer; la superior sigue.
  if (area.w > edge * 2) {
    if (dx <= edge) return 'left';
    if (area.w - dx <= edge) return 'right';
  }
  if (dy <= edge) return 'top';
  return null;
}

/**
 * ¿La caja ocupa el escritorio? Tolerancia de 1 px por defecto: el store puede
 * guardar redondeos y una ventana «casi» maximizada tiene que seguir leyéndose
 * como maximizada (si no, el botón diría «maximizar» sobre una ventana que ya
 * lo está y el segundo clic no haría nada visible).
 */
export function isMaximizedBox(
  box: WindowBox,
  area: WorkspaceSize,
  tolerance = 1,
): boolean {
  if (area.w <= 0 || area.h <= 0) return false;
  const t = Math.max(0, tolerance);
  return (
    Math.abs(box.x) <= t
    && Math.abs(box.y) <= t
    && Math.abs(box.w - area.w) <= t
    && Math.abs(box.h - area.h) <= t
  );
}
