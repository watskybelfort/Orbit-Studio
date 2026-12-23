/**
 * Instancias de QA sin ventana: abrir Orbit para probarlo sin que aparezca en
 * la pantalla de quien está trabajando, y varias a la vez.
 *
 * Solo en desarrollo. Empaquetada, `qaInstance` devuelve siempre la instancia
 * normal, igual que `ORBIT_DEBUG_PORT`: una variable de entorno no puede
 * esconder la ventana ni mover el puente en la app instalada.
 *
 *   ORBIT_OFFSCREEN=1920x1080   sin ventana, con ese tamaño de contenido
 *   ORBIT_BRIDGE_PORT=7861      el puente de Claude en otro puerto (con
 *                               ORBIT_BRIDGE_INFO para no pisar bridge.json)
 *
 * El renderizado fuera de pantalla de Electron sigue componiendo fotogramas
 * (rAF corre y CDP captura), que es lo que NO pasa con una ventana oculta o
 * minimizada. Receta completa en `tools/qa/orbit-qa.mjs`.
 */

export interface QaInstance {
  /** Tamaño del contenido sin ventana, o null si la ventana se enseña. */
  offscreen: { width: number; height: number } | null;
  /** Puerto del puente de Claude, o null para el de siempre. */
  bridgePort: number | null;
}

const NORMAL: QaInstance = { offscreen: null, bridgePort: null };

/** El mismo suelo que `minWidth`/`minHeight` de la ventana principal. */
const MIN = { width: 960, height: 600 };
const MAX = 7680;

export function parseOffscreen(value: string | undefined): QaInstance['offscreen'] {
  if (!value) return null;
  if (value === '1' || value === 'true') return { width: 1920, height: 1080 };
  const match = /^(\d{3,4})x(\d{3,4})$/i.exec(value.trim());
  if (!match) return null;
  const clamp = (n: number, low: number) => Math.min(MAX, Math.max(low, n));
  return { width: clamp(Number(match[1]), MIN.width), height: clamp(Number(match[2]), MIN.height) };
}

export function parseBridgePort(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const port = Number(value);
  return port >= 1024 && port <= 65535 ? port : null;
}

export function qaInstance(env: Record<string, string | undefined>, packaged: boolean): QaInstance {
  if (packaged) return NORMAL;
  return { offscreen: parseOffscreen(env['ORBIT_OFFSCREEN']), bridgePort: parseBridgePort(env['ORBIT_BRIDGE_PORT']) };
}
