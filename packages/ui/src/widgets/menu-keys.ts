/**
 * Navegación con teclado de un menú (03-H16), sin DOM: a qué elemento va el
 * foco con cada tecla. ↑/↓ dan la vuelta, Inicio/Fin a los extremos. Sin foco
 * dentro (`current` = -1), ↓ va al primero y ↑ al último.
 */
export function nextMenuIndex(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowDown':
      return current < 0 ? 0 : (current + 1) % count;
    case 'ArrowUp':
      return current < 0 ? count - 1 : (current - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
