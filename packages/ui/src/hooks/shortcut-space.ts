/** Decisión pura: el transporte solo toma Espacio si el foco no tiene una
 * interacción propia. Sin instanceof: admite SVG, nodos de texto y elementos
 * de otra ventana. El widget sigue siendo responsable de su activación. */
interface ShortcutNode {
  tagName?: string;
  isContentEditable?: boolean;
  parentElement?: ShortcutNode | null;
  getAttribute?: (name: string) => string | null;
}

const NATIVE_CONTROLS = new Set(['BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'SUMMARY', 'AUDIO', 'VIDEO']);
const WIDGET_ROLES = new Set([
  'button', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton',
  'combobox', 'listbox', 'option', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'tab', 'textbox', 'searchbox', 'tree', 'treeitem', 'link',
]);

/**
 * El control que tenía el foco al soltar el último clic.
 *
 * Silenciar un canal, girar una perilla o probar un bombo deja el foco en ese
 * botón, y Espacio lo volvía a pulsar en vez de hacer sonar el tema. Tras un clic
 * es del transporte; si al botón se llegó con el teclado, sigue siendo del botón.
 * Los campos, las listas y los menús no entran: ahí Espacio siempre es suyo.
 */
let clicked: unknown = null;
const CLICKED_ROLES = new Set(['button', 'checkbox', 'radio', 'switch', 'slider', 'tab']);

function justClicked(target: unknown): boolean {
  if (target === null || target !== clicked) return false;
  const node = target as ShortcutNode;
  const role = node.getAttribute?.('role')?.toLowerCase();
  return role ? CLICKED_ROLES.has(role) : node.tagName?.toUpperCase() === 'BUTTON';
}

/** Sigue lo que se pulsa con el ratón en una ventana, para `shouldHandleTransportSpace`. */
export function trackClicks(win: Window): () => void {
  const release = () => {
    clicked = win.document.activeElement;
  };
  // Con el tabulador se llega a los controles para usarlos con el teclado.
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Tab') clicked = null;
  };
  win.addEventListener('pointerup', release, true);
  win.addEventListener('keydown', key, true);
  return () => {
    win.removeEventListener('pointerup', release, true);
    win.removeEventListener('keydown', key, true);
  };
}

export function shouldHandleTransportSpace(event: {
  code: string;
  defaultPrevented: boolean;
  /** Autorepetición del teclado: mantener Espacio no puede alternar play/stop. */
  repeat?: boolean;
  target: unknown;
}): boolean {
  if (event.code !== 'Space' || event.defaultPrevented || event.repeat) return false;
  if (justClicked(event.target)) return true;
  let node = event.target && typeof event.target === 'object' ? event.target as ShortcutNode : null;
  let editable: boolean | undefined;
  for (; node; node = node.parentElement ?? null) {
    // La declaración más cercana manda: contenteditable=false puede crear
    // una zona de edición no textual dentro de un ancestro editable.
    if (editable === undefined) {
      const attribute = node.getAttribute?.('contenteditable')?.toLowerCase();
      if (attribute === 'false') editable = false;
      else if (attribute === '' || attribute === 'true' || attribute === 'plaintext-only' || node.isContentEditable) editable = true;
    }
    if (editable) return false;
    const tag = node.tagName?.toUpperCase();
    if (tag && NATIVE_CONTROLS.has(tag)) return false;
    if ((tag === 'A' || tag === 'AREA') && node.getAttribute?.('href') != null) return false;
    const roles = node.getAttribute?.('role')?.toLowerCase().split(/\s+/) ?? [];
    if (roles.some((role) => WIDGET_ROLES.has(role))) return false;
  }
  return true;
}

const TEXT_ENTRY = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton']);

/**
 * ¿Alt+R graba? Solo Alt+R (sin Ctrl, Shift ni Meta, y sin autorrepetición:
 * mantenerla no puede arrancar y parar una toma) y fuera de cualquier sitio
 * donde se escribe. A diferencia de Espacio, un botón con el foco NO la
 * bloquea: Alt+R no activa botones, así que tras pulsar Play con el ratón la
 * tecla tiene que seguir grabando.
 *
 * Por qué no R a secas (la de FL): en Orbit el teclado del PC es SIEMPRE un
 * piano sobre el canal activo (`live-input.ts`, fila Q: la R es un Fa), y
 * ese listener no mira `defaultPrevented`. Con R a secas, cada toma empezaba
 * soltando un Fa en el instrumento (y lo metía en la grabación MIDI si estaba
 * armada), y tocar una melodía con la fila Q arrancaba una grabación. Con
 * Alt, el piano del PC no suena (ignora Alt) y la R sigue siendo la de
 * «Grabar».
 *
 * Esto no sabe si un editor usa Alt+R para lo suyo (el Piano Roll humaniza
 * con el ratón encima): eso lo resuelve quien llama mirando
 * `defaultPrevented` DESPUÉS de que todos los listeners hayan corrido (ver
 * `useShortcuts`).
 */
export function shouldHandleRecordKey(event: {
  code: string;
  defaultPrevented: boolean;
  repeat?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  target: unknown;
}): boolean {
  if (event.code !== 'KeyR' || event.defaultPrevented || event.repeat) return false;
  if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return false;
  let node = event.target && typeof event.target === 'object' ? event.target as ShortcutNode : null;
  for (; node; node = node.parentElement ?? null) {
    if (node.isContentEditable) return false;
    const attribute = node.getAttribute?.('contenteditable')?.toLowerCase();
    if (attribute === '' || attribute === 'true' || attribute === 'plaintext-only') return false;
    const tag = node.tagName?.toUpperCase();
    if (tag && TEXT_ENTRY.has(tag)) return false;
    const roles = node.getAttribute?.('role')?.toLowerCase().split(/\s+/) ?? [];
    if (roles.some((role) => TEXT_ROLES.has(role))) return false;
  }
  return true;
}

/** Shift+Alt+R: «Otra vez», con las mismas guardas que Alt+R. */
export function shouldHandleRecordAgainKey(event: Parameters<typeof shouldHandleRecordKey>[0]): boolean {
  if (!event.shiftKey) return false;
  const { code, defaultPrevented, repeat, ctrlKey, altKey, metaKey, target } = event;
  return shouldHandleRecordKey({ code, defaultPrevented, repeat, ctrlKey, altKey, metaKey, target, shiftKey: false });
}

/**
 * ¿Se reenvía a la ventana principal esta tecla de una ventana desacoplada?
 * (H8 de la auditoría 2026-12-17)
 *
 * La desacoplada clona la tecla y la despacha sobre el `window` principal, y
 * ahí el `target` del clon ya no es el control enfocado de la hija: con un
 * botón o un `<select>` enfocado en el Mixer desacoplado, Espacio lo activaba
 * Y además arrancaba la canción. Por eso la regla del Espacio se decide aquí,
 * sobre el evento ORIGINAL (cuyo `target` sí es el control). Tampoco se
 * reenvía nada mientras se escribe, y un `<select>` cuenta como escribir: las
 * letras saltan a una opción.
 */
export function shouldForwardDetachedKey(event: {
  code: string;
  defaultPrevented: boolean;
  repeat?: boolean;
  target: unknown;
}): boolean {
  if (event.defaultPrevented) return false;
  const node = event.target && typeof event.target === 'object' ? event.target as ShortcutNode : null;
  const tag = node?.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node?.isContentEditable === true) return false;
  if (event.code === 'Space') return shouldHandleTransportSpace({ ...event, repeat: false });
  return true;
}

/**
 * Alt con el ratón, en una ventana desacoplada.
 *
 * La barra de menús de la principal se abre con Alt a secas, y lo decide al
 * soltarlo: si entremedias hubo un clic, no era a secas. Pero un clic en la hija
 * no lo ve, y Alt+clic en un fader (valor de fábrica) o Alt+arrastre en la
 * Playlist (sin imán) acababan abriendo «Archivo». Aquí se recuerda ese clic, y
 * el soltar de Alt se queda en la hija.
 */
export function trackAltClick(): {
  /** Se pulsa el ratón en la hija. */
  press(event: { altKey: boolean }): void;
  /** ¿Esta tecla es el soltar de un Alt que se usó con el ratón? */
  keep(event: { type: string; key: string; repeat?: boolean }): boolean;
} {
  let used = false;
  return {
    press: (event) => {
      if (event.altKey) used = true;
    },
    keep: (event) => {
      if (event.key !== 'Alt' || event.repeat) return false;
      const keep = used && event.type === 'keyup';
      used = false;
      return keep;
    },
  };
}

/**
 * ¿Hay un diálogo modal delante? (H10 de la auditoría 2026-12-17)
 *
 * Con «¿Guardar los cambios?», «Acerca de», la guía o la pantalla de inicio
 * abiertos —todos `<dialog>` con `showModal()`—, Ctrl+Z deshacía en el
 * proyecto de detrás (cambiando lo que el diálogo iba a guardar), Ctrl+S
 * lanzaba otro guardado y F5…F10 abrían ventanas detrás. `:modal` distingue
 * un `showModal()` de un `show()`; si el motor no lo entiende, cualquier
 * `<dialog open>` cuenta (mejor callar un atajo que actuar detrás).
 */
export function isModalOpen(doc: { querySelector(selector: string): unknown } | null | undefined): boolean {
  if (!doc) return false;
  try {
    return doc.querySelector('dialog:modal') != null;
  } catch {
    return doc.querySelector('dialog[open]') != null;
  }
}
