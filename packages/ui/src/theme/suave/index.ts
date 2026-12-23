/**
 * El acabado suave, por secciones y en este orden.
 *
 * Todo vive bajo `html[data-style='soft']`, el acabado por defecto. `classic` no
 * enciende NI UNA regla de aquí: sigue siendo el aspecto de la v3.14.
 *
 * Está aparte de cada componente porque es un LENGUAJE y no una excepción: la
 * misma altura de control, el mismo velo al pasar por encima, el mismo radio de
 * fila y el mismo ritmo se repiten en menús, ajustes, Navegador, Mixer y
 * ventanas. La v4 lo va absorbiendo: cuando un módulo tenga aquí todo lo suyo
 * dentro de su propio `.css`, su trozo se borra (docs/THEMING.md). Ya lo tienen el
 * Navegador y el Mixer. La Playlist y el Channel Rack no, por ahora: derivan colores con
 * `oklch(from …)`, y fuera de `theme/` eso no se admite (`npm run lint:css`).
 *
 * Reglas que respeta:
 * - Ningún color literal: todo sale de tokens o de `color-mix()` sobre ellos.
 * - `backdrop-filter` solo en lo que flota (arquitectura A del acrílico).
 * - Nada de `transform` en las ventanas: se arrastran y se escalan por
 *   `left`/`top`. Las entradas son de opacidad.
 *
 * El orden es parte del contrato: a igual especificidad gana la última. Se
 * importa al final de `App.tsx`, después del CSS de los componentes. Los números
 * que faltan ya están en su módulo, y la 19 va la última a propósito: es la tinta de
 * los estados.
 */
import './01-menus.css';
import './02-transporte.css';
import './03-navegacion.css';
import './04-ventanas.css';
import './05-ajustes.css';
import './07-playlist.css';
import './08-controles.css'; // perillas, faders y medidores
import './10-rack.css';
import './11-piano-roll.css';
import './12-dialogos.css'; // atajos, guía y paleta
import './13-avisos.css';
import './15-live-historial-sala-automatizacion.css';
import './16-lfo-enrutado-canal-scope.css';
import './17-nova-prisma-audio.css';
import './19-tinta.css';
