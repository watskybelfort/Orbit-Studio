/**
 * Catálogo de atajos, en un solo sitio.
 *
 * Hasta ahora los atajos solo existían escritos en `docs/FEATURES.md §15`: para
 * saber que Alt+G abre la riff machine había que salir de la app y leer un
 * markdown. Este archivo es la fuente que pinta `Ayuda → Atajos de teclado`, y
 * la regla al añadir un atajo nuevo es apuntarlo aquí.
 *
 * Es una LISTA, no el cableado: quien ejecuta las teclas sigue siendo
 * `useShortcuts` y el keydown de cada editor. Duplicar el conocimiento tiene ese
 * riesgo —que se desincronicen— y por eso las entradas dicen también dónde
 * viven, para poder comprobarlas.
 */

import { tr } from '@orbit/core';
import { windowsWithKey } from './window-catalog';

export interface ShortcutRow {
  /** Combinación, tal y como se escribiría en un menú. */
  keys: string;
  /** Qué hace, en una línea. */
  what: string;
  /** Dónde funciona ('' = en toda la app). */
  where?: string;
}

export interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: tr('Proyecto', 'Project'),
    rows: [
      { keys: 'Ctrl+N', what: tr('Proyecto nuevo (pregunta si hay cambios sin guardar)', 'New project (asks if there are unsaved changes)') },
      { keys: 'Ctrl+O', what: tr('Abrir un proyecto', 'Open a project') },
      { keys: 'Ctrl+I', what: tr('Importar audio (el beat) a la Playlist', 'Import audio (the beat) into the Playlist') },
      { keys: 'Ctrl+S', what: tr('Guardar', 'Save') },
      { keys: 'Ctrl+Shift+S', what: tr('Guardar como…', 'Save as…') },
      { keys: 'Ctrl+E', what: tr('Repetir el último export, sin diálogo', 'Repeat the last export, no dialog') },
      { keys: 'Ctrl+K', what: tr('Paleta de comandos (funciona incluso escribiendo)', 'Command palette (works even while typing)') },
      { keys: 'F12', what: tr('Quitar de en medio las ventanas; otra vez, vuelven a su sitio', 'Clear the windows out of the way; press again to bring them back') },
      { keys: 'Alt+F12', what: tr('Lo mismo, solo con las ventanas de efecto', 'Same, effect windows only') },
      { keys: 'F1', what: tr('Esta lista de atajos', 'This shortcut list') },
      { keys: 'Alt', what: tr('Abrir la barra de menús (luego, flechas)', 'Open the menu bar (then use the arrows)') },
    ],
  },
  {
    title: tr('Transporte', 'Transport'),
    rows: [
      { keys: tr('Espacio', 'Space'), what: tr('Reproducir / parar', 'Play / stop') },
      { keys: 'L', what: tr('Cambiar entre patrón (PAT) y canción (SONG)', 'Switch between pattern (PAT) and song (SONG)') },
      { keys: 'Alt+R', what: tr('Grabar o parar la toma, con el modo del botón de grabar (la R sola es una nota del teclado del PC)', 'Record or stop the take, using the record button’s mode (R alone is a PC keyboard note)') },
      { keys: 'Shift+Alt+R', what: tr('Otra vez: corta la toma, vuelve a donde empezó y graba encima (la anterior queda debajo, callada)', 'Again: cut the take, go back to where it started and record on top (the previous one stays underneath, muted)') },
      { keys: 'Ctrl+T', what: tr('Tocar notas con el teclado del PC (filas Z y Q), o dejar las letras solo para los atajos', 'Play notes with the computer keyboard (Z and Q rows), or leave the letters for shortcuts only') },
    ],
  },
  {
    title: tr('Deshacer y portapapeles', 'Undo and clipboard'),
    rows: [
      { keys: 'Ctrl+Z', what: tr('Deshacer lo tuyo (el undo va por origen)', 'Undo your own changes (undo is per origin)') },
      { keys: 'Ctrl+Y · Ctrl+Shift+Z', what: tr('Rehacer', 'Redo') },
      { keys: 'Ctrl+C', what: tr('Copiar la selección', 'Copy the selection'), where: 'Piano Roll / Playlist' },
      { keys: 'Ctrl+X', what: tr('Cortar la selección', 'Cut the selection'), where: 'Piano Roll / Playlist' },
      {
        keys: 'Ctrl+V',
        what: tr('Pegar en el caret (en la Playlist, en la pista bajo el ratón)', 'Paste at the caret (in the Playlist, on the track under the mouse)'),
        where: 'Piano Roll / Playlist',
      },
      { keys: 'Ctrl+B', what: tr('Duplicar la selección a continuación', 'Duplicate the selection right after it'), where: 'Piano Roll / Playlist' },
      { keys: 'Ctrl+A', what: tr('Seleccionar todo', 'Select all'), where: 'Piano Roll / Playlist' },
      { keys: tr('Supr', 'Del'), what: tr('Borrar la selección', 'Delete the selection'), where: 'Piano Roll / Playlist' },
    ],
  },
  {
    title: tr('Ventanas', 'Windows'),
    rows: [
      // Las teclas F y sus nombres salen del catálogo de ventanas: un solo
      // sitio donde se llaman las cosas (ver window-catalog.ts).
      ...windowsWithKey().map((w) => ({ keys: w.key!, what: w.name })),
      { keys: 'Ctrl+Alt+←', what: tr('Acoplar la ventana activa a la mitad izquierda', 'Snap the active window to the left half') },
      { keys: 'Ctrl+Alt+→', what: tr('Acoplar la ventana activa a la mitad derecha', 'Snap the active window to the right half') },
      { keys: 'Ctrl+Alt+↑', what: tr('Maximizar la ventana activa', 'Maximize the active window') },
      { keys: 'Ctrl+Alt+↓', what: tr('Restaurar la ventana activa a su tamaño anterior', 'Restore the active window to its previous size') },
      { keys: tr('Doble clic', 'Double-click'), what: tr('Maximizar o restaurar la ventana', 'Maximize or restore the window'), where: tr('Cabecera de una ventana', 'Window header') },
      // F11 la atiende el proceso principal (before-input-event), no
      // useShortcuts: funciona aunque el foco esté en un campo de texto.
      { keys: 'F11', what: tr('Pantalla completa', 'Full screen') },
    ],
  },
  {
    title: 'Channel Rack',
    rows: [
      { keys: tr('Alt+rueda', 'Alt+wheel'), what: tr('Sobre un paso, su redoble: 2, 3, 4, 6 u 8 golpes; con Mayús, que la fuerza suba o baje', 'Over a step, its roll: 2, 3, 4, 6 or 8 hits; with Shift, velocity rising or falling') },
      { keys: tr('Alt+clic', 'Alt+click'), what: tr('Sobre un paso, el panel del redoble: cuánto ocupa, fuerza, tono y los que ya vienen hechos', 'On a step, the roll panel: length, velocity, pitch and ready-made ones') },
      { keys: 'Shift+↑ · Shift+↓', what: tr('Probar en el canal elegido el sonido anterior o el siguiente, sin tocar sus notas', 'Try the previous or next sound on the selected channel, leaving its notes alone') },
      { keys: tr('Arrastrar un sonido', 'Drag a sound'), what: tr('Sobre un canal, cambia su sonido; entre dos, crea un canal ahí', 'Onto a channel, changes its sound; between two, creates a channel there') },
      { keys: 'Alt+C', what: tr('Duplicar el canal elegido, con sus notas', 'Duplicate the selected channel, with its notes') },
      { keys: 'Ctrl+Shift+← · Ctrl+Shift+→', what: tr('Girar un paso el ritmo del canal elegido: lo que sale por un lado entra por el otro', 'Rotate the selected channel’s rhythm one step: what leaves one side comes in on the other') },
    ],
  },
  {
    title: 'Piano Roll',
    rows: [
      { keys: 'P · B · C', what: tr('Herramienta: dibujar, pincel, cortar', 'Tool: draw, paint, slice') },
      { keys: 'S', what: tr('Poner o quitar el slide del 808 a las notas elegidas; sin ninguna, las que dibujes nacen con él', 'Turn the 808 slide on or off for the selected notes; with none, the ones you draw are born with it') },
      // Ctrl+Q, no Q: la Q a secas es una nota del piano del PC (H11).
      { keys: 'Ctrl+Q', what: tr('Cuantizar a la rejilla del snap', 'Quantize to the snap grid') },
      // Lo que hace `nudgeSelection` en PianoRoll.tsx (la lane del editor).
      { keys: '← · →', what: tr('Mover las notas seleccionadas un paso de la rejilla (con Mayús, un cuarto)', 'Move the selected notes one grid step (with Shift, a quarter)') },
      { keys: '↑ · ↓', what: tr('Subir o bajar las notas seleccionadas un semitono; en carriles de batería, a la pieza de al lado', 'Move the selected notes up or down a semitone; in drum lanes, to the next piece') },
      { keys: 'Shift+↑ · Shift+↓', what: tr('Subir o bajar las notas seleccionadas una octava', 'Move the selected notes up or down an octave') },
      { keys: 'Ctrl+Shift+↑ · Ctrl+Shift+↓', what: tr('Subir o bajar una octava lo elegido, o todo si no hay nada elegido', 'Move the selection up or down an octave, or everything if nothing is selected') },
      { keys: 'Ctrl+Shift+← · Ctrl+Shift+→', what: tr('Girar las notas un paso dentro del patrón: lo que sale por un lado entra por el otro', 'Rotate the notes one step within the pattern: what leaves one side comes in on the other') },
      { keys: 'Ctrl+L', what: tr('Legato: cada nota llega hasta la siguiente', 'Legato: each note reaches the next one') },
      { keys: 'Ctrl+G', what: tr('Pegar en una sola las notas seguidas de la misma tecla', 'Glue adjacent notes on the same key into one') },
      { keys: 'Alt+F', what: tr('Flam: un golpe suave justo antes de cada nota', 'Flam: a soft hit right before each note') },
      { keys: 'Alt+S', what: tr('Strum: abrir los acordes como la mano sobre las cuerdas', 'Strum: open the chords like a hand across the strings') },
      { keys: 'Shift+Alt+U', what: tr('Redoble: cada nota da varios golpes en lo que dura', 'Roll: each note plays several hits over its length') },
      { keys: 'Alt+U', what: tr('Trocear las notas a un paso, con la fuerza subiendo o bajando', 'Chop the notes at a step, with velocity building up or falling') },
      { keys: 'Alt+R', what: tr('Humanizar: mover un pelo el tiempo y la fuerza (fuera del Piano Roll, Alt+R graba)', 'Humanize: nudge timing and velocity a hair (outside the Piano Roll, Alt+R records)') },
      { keys: 'Alt+C', what: tr('Acorde sobre la selección', 'Chord on the selection') },
      { keys: 'Alt+A', what: tr('Arpegiador (Esc lo cancela)', 'Arpeggiator (Esc cancels it)') },
      { keys: 'Alt+G', what: tr('Generador de riffs', 'Riff machine') },
      { keys: tr('Menú · Shift+F10', 'Menu · Shift+F10'), what: tr('El menú de las notas elegidas (con el ratón, Shift+clic derecho sobre una)', 'The menu of the selected notes (with the mouse, Shift+right-click on one)') },
      { keys: 'Alt+V', what: tr('Enseñar u ocultar las notas de los otros canales', 'Show or hide the other channels’ notes') },
      { keys: tr('Alt+rueda', 'Alt+wheel'), what: tr('Sobre una nota, su fuerza; si es una de las elegidas, la de todas', 'Over a note, its velocity; if it’s one of the selected ones, all of theirs') },
      { keys: tr('Ctrl+rueda', 'Ctrl+wheel'), what: tr('Zoom horizontal', 'Horizontal zoom') },
    ],
  },
  {
    title: 'Playlist',
    rows: [
      { keys: tr('Doble clic', 'Double-click'), what: tr('Abrir un clip en su editor; el de patrón, en el Piano Roll o, si solo tiene pasos, en el Channel Rack', 'Open a clip in its editor; a pattern clip, in the Piano Roll or, if it only has steps, in the Channel Rack') },
      { keys: tr('Menú · Shift+F10', 'Menu · Shift+F10'), what: tr('El menú del clip elegido (con el ratón, el punto de su esquina o Shift+clic derecho)', 'The menu of the selected clip (with the mouse, the dot in its corner or Shift+right-click)') },
      { keys: tr('Alt+doble clic', 'Alt+double-click'), what: tr('Abrir el clip de patrón en el otro de los dos', 'Open the pattern clip in the other one of the two') },
      { keys: tr('Ctrl+clic', 'Ctrl+click'), what: tr('Meter o sacar un clip de la selección', 'Add or remove a clip from the selection') },
      { keys: tr('Ctrl+arrastre', 'Ctrl+drag'), what: tr('En vacío, rectángulo de selección; sobre un clip, duplicarlo', 'On empty space, selection box; on a clip, duplicate it') },
      { keys: tr('Alt+arrastre', 'Alt+drag'), what: tr('Mover sin snap', 'Move without snap') },
      { keys: tr('Shift+clic', 'Shift+click'), what: tr('Cortar el clip justo donde pulsas', 'Cut the clip right where you click') },
      { keys: 'S', what: tr('Dividir la selección en el playhead', 'Split the selection at the playhead') },
      { keys: 'M', what: tr('Silenciar o activar la selección', 'Mute or unmute the selection') },
      { keys: 'Ctrl+Shift+V', what: tr('Hacer único: los clips elegidos pasan a un patrón propio, y cambiarlo ya no toca los demás', 'Make unique: the selected clips move to a pattern of their own, and changing it no longer touches the others') },
      { keys: tr('Shift+clic derecho', 'Shift+right-click'), what: tr('Menú del clip de audio: usar esta toma, afinar, cuadrar', 'Audio clip menu: use this take, tune, warp') },
      { keys: 'Esc', what: tr('Quitar la selección', 'Clear the selection') },
    ],
  },
  {
    title: tr('Automatización', 'Automation'),
    rows: [
      { keys: 'P', what: tr('Herramienta Puntos', 'Points tool'), where: tr('Editor de automatización', 'Automation editor') },
      { keys: 'D', what: tr('Herramienta Lápiz: dibujar la curva a mano', 'Pencil tool: draw the curve by hand'), where: tr('Editor de automatización', 'Automation editor') },
      { keys: 'R', what: tr('Herramienta Recta: una rampa entre dos puntos', 'Line tool: a ramp between two points'), where: tr('Editor de automatización', 'Automation editor') },
      { keys: tr('Doble clic', 'Double-click'), what: tr('Añadir un punto (Alt = sin snap)', 'Add a point (Alt = no snap)'), where: tr('Editor de automatización', 'Automation editor') },
      { keys: tr('Clic derecho', 'Right-click'), what: tr('Borrar un punto', 'Delete a point'), where: tr('Editor de automatización', 'Automation editor') },
      { keys: 'Esc', what: tr('Cerrar el panel de formas sin aplicar', 'Close the shapes panel without applying'), where: tr('Editor de automatización', 'Automation editor') },
    ],
  },
  {
    title: tr('Patrones', 'Patterns'),
    rows: [
      { keys: tr('Ctrl+Shift+Supr', 'Ctrl+Shift+Del'), what: tr('Borrar el patrón activo, con sus clips', 'Delete the active pattern, with its clips') },
    ],
  },
];
