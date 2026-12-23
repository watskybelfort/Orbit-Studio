/**
 * Qué hay en un punto de la ventana, de arriba abajo, con las coordenadas que dan
 * el ratón y `getBoundingClientRect`.
 *
 * `elementFromPoint` es lo único que no cuenta la escala de la interfaz (el `zoom`
 * de la página): preguntado a secas con ella al 125 %, contesta por otro sitio. Un
 * cable soltado en el canal 3 no se conectaba.
 */
export function elementsAt(doc: Document, x: number, y: number): Element[] {
  const zoom = doc.documentElement.currentCSSZoom;
  return doc.elementsFromPoint(x * zoom, y * zoom);
}
