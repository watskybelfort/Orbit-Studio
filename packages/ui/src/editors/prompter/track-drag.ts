/**
 * Arrastrar una pista de la Playlist al teleprompter: la cabecera de pista
 * pone su id con este tipo en el `dataTransfer` y el teleprompter lo acepta
 * como «lee de esta pista». Un tipo propio (y no text/plain) para que soltar
 * texto cualquiera encima no cambie la fuente.
 */
export const TRACK_DRAG_MIME = 'application/x-orbit-playlist-track';
