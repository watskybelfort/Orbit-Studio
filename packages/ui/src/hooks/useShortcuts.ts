/** Atajos globales de teclado (catálogo en docs/FEATURES.md §15). */

import { useEffect } from 'react';
import { collectSessionSamples } from '../browser/sound-actions';
import { repeatLastExport } from '../export';
import { usePaletteStore } from '../palette';
import { removeActivePattern } from '../palette/default-commands';
import { importAudioToPlaylist } from '../palette/import-audio';
import { recordAgainFromUi, toggleRecordFromUi } from '../state/record-gesture';
import { setPlayMode, store, togglePlay } from '../state/app';
import { activeEditActions } from '../state/edit-focus';
import { togglePcPiano } from '../state/live-input';
import { newProject, openProject, saveProject } from '../state/project-file';
import { useUiStore } from '../state/ui';
import { toggleWindowsAway } from '../state/windows-away';
import { restoreActiveWindow, tileActiveWindow, toggleWindowShown } from '../state/window-actions';
import { isModalOpen, shouldHandleRecordAgainKey, shouldHandleRecordKey, shouldHandleTransportSpace, trackClicks } from './shortcut-space';

export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Los widgets/modales tienen prioridad: no repetir una tecla consumida
      // por su manejador antes de que burbujee hasta window.
      if (e.defaultPrevented) return;
      // Con un diálogo modal delante, las teclas son del diálogo: ni deshacer
      // detrás, ni guardar otra vez, ni abrir ventanas que no se ven (H10).
      if (isModalOpen(typeof document === 'undefined' ? null : document)) return;
      const target = e.target as HTMLElement | null;
      // SELECT también cuenta: con un desplegable enfocado (el sidechain del
      // compresor, el formato del export…), el espacio lo abre y las letras
      // saltan a una opción. Sin esta guarda, el espacio arrancaba la
      // reproducción y la lista no llegaba a abrirse nunca.
      const tag = target?.tagName;
      const typing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable;

      if (shouldHandleTransportSpace(e)) {
        e.preventDefault();
        void togglePlay();
        return;
      }
      // Ctrl+K abre la paleta incluso escribiendo (es su gracia).
      if (e.ctrlKey && e.code === 'KeyK') {
        e.preventDefault();
        usePaletteStore.getState().togglePalette();
        return;
      }
      if (typing) return;

      // La misma línea otra vez (PRO-08).
      if (shouldHandleRecordAgainKey(e)) {
        e.preventDefault();
        recordAgainFromUi();
        return;
      }

      /*
       * Alt+R graba (o para la toma). No R a secas: el teclado del PC es un
       * piano y la R es una nota (ver `shouldHandleRecordKey`). Un editor
       * puede usar Alt+R para lo suyo con el ratón encima (humanizar, en el
       * Piano Roll, salvo con una toma en marcha) y su listener puede ir DESPUÉS de este: se decide cuando
       * ya corrieron todos, mirando si alguno se la quedó con `preventDefault`.
       */
      if (shouldHandleRecordKey(e)) {
        const event = e;
        setTimeout(() => {
          if (!event.defaultPrevented) toggleRecordFromUi();
        }, 0);
        return;
      }

      const ui = useUiStore.getState();
      /*
       * Ctrl+Alt+flechas: ordenan el escritorio sobre la ventana ACTIVA (la de
       * mayor z), no sobre la que tenga el foco del teclado. Los editores no
       * roban el foco —se dibujan con canvas y no son focusables—, así que «la
       * enfocada» casi nunca es la que el usuario ve arriba y el atajo parecería
       * moverse solo. Se ignoran con un diálogo a la vista: ahí las flechas son
       * suyas (la paleta también navega con ellas). Ctrl+Alt+↑ maximiza porque
       * la franja superior del escritorio es la zona de maximizar.
       */
      if (e.ctrlKey && e.altKey && !e.shiftKey) {
        const zone = e.code === 'ArrowLeft'
          ? 'left'
          : e.code === 'ArrowRight'
            ? 'right'
            : e.code === 'ArrowUp'
              ? 'top'
              : null;
        const restore = e.code === 'ArrowDown';
        if (zone || restore) {
          const dialogOpen = ui.shortcutsOpen || ui.aboutOpen || usePaletteStore.getState().open;
          if (!dialogOpen) {
            e.preventDefault();
            if (restore) restoreActiveWindow();
            else if (zone) tileActiveWindow(zone);
          }
          return;
        }
      }
      if (e.ctrlKey && !e.shiftKey && e.code === 'KeyZ') {
        e.preventDefault();
        store.undo();
        // Deshacer puede dejar un sample sin nadie que lo nombre (el borrado
        // de un canal que a su vez se deshace) o devolver uno que sí hacía
        // falta: la recolección en sesión vuelve a correr en los dos sentidos
        // (ver auditoría v3.5, tarea db8986f2 / ac6c9c8f).
        collectSessionSamples();
        return;
      }
      if ((e.ctrlKey && e.code === 'KeyY') || (e.ctrlKey && e.shiftKey && e.code === 'KeyZ')) {
        e.preventDefault();
        store.redo();
        collectSessionSamples();
        return;
      }
      // Ctrl+Shift+Supr: borra el patrón activo (con sus notas y sus clips).
      // Lleva los dos modificadores a propósito: Supr a secas ya borra la
      // selección de notas en el Piano Roll y no se le pisa. Aquí arriba ya
      // hemos salido si se estaba escribiendo en un campo de texto.
      if (e.ctrlKey && e.shiftKey && e.code === 'Delete') {
        e.preventDefault();
        removeActivePattern();
        return;
      }
      /*
       * Portapapeles: van AQUÍ y no en cada editor a propósito.
       *
       * El Piano Roll y la Playlist están abiertos a la vez casi siempre; con
       * un listener por editor, un Ctrl+V pegaba en los dos. El árbitro de
       * `edit-focus` decide de quién es el turno (el último que se tocó) y
       * aquí solo se le pide la acción. Si no hay ninguno en juego, la tecla
       * se deja pasar: puede ser el copiar del navegador.
       */
      if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyV') {
        const edit = activeEditActions();
        if (edit?.unique && edit.selectionCount > 0) {
          e.preventDefault();
          edit.unique();
        }
        return;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const edit = e.code === 'KeyC' || e.code === 'KeyX' || e.code === 'KeyV'
          ? activeEditActions()
          : null;
        if (edit !== null) {
          if (e.code === 'KeyC') {
            e.preventDefault();
            edit.copy();
            return;
          }
          if (e.code === 'KeyX') {
            e.preventDefault();
            edit.cut();
            return;
          }
          if (e.code === 'KeyV') {
            e.preventDefault();
            edit.paste();
            return;
          }
        }
      }
      // Ctrl+E: repite el último export sin diálogo (sufijo incremental).
      // Los atajos de Ctrl exigen SUS modificadores y ninguno más (H11): con
      // Ctrl+Alt+S o Ctrl+Shift+E no se guarda ni se exporta de rebote.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyE') {
        e.preventDefault();
        void repeatLastExport();
        return;
      }
      // Ctrl+N: proyecto nuevo. Pregunta antes si hay cambios sin guardar.
      if (e.ctrlKey && !e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        newProject();
        return;
      }
      // Ctrl+I: Importar audio (el beat) a la Playlist, como Archivo → Importar.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyI') {
        e.preventDefault();
        void importAudioToPlaylist();
        return;
      }
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyO') {
        e.preventDefault();
        void openProject();
        return;
      }
      // Ctrl+T: que las letras toquen notas o no, como en FL.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyT') {
        e.preventDefault();
        if (!e.repeat) togglePcPiano();
        return;
      }
      // Ctrl+S guarda y Ctrl+Mayús+S «guardar como»; con Alt, nada.
      if (e.ctrlKey && !e.altKey && e.code === 'KeyS') {
        e.preventDefault();
        void saveProject(e.shiftKey);
        return;
      }
      // F5…F10: abre; si está abierta pero tapada, la trae al frente; solo
      // cierra la que ya se ve (`toggleWindowShown`, C-17).
      switch (e.code) {
        case 'F1':
          e.preventDefault();
          useUiStore.setState((s) => ({ shortcutsOpen: !s.shortcutsOpen }));
          break;
        case 'F5':
          e.preventDefault();
          toggleWindowShown('playlist');
          break;
        case 'F6':
          e.preventDefault();
          toggleWindowShown('channelRack');
          break;
        case 'F7':
          e.preventDefault();
          toggleWindowShown('pianoRoll');
          break;
        case 'F8':
          e.preventDefault();
          toggleWindowShown('liveView');
          break;
        case 'F9':
          e.preventDefault();
          toggleWindowShown('mixer');
          break;
        case 'F10':
          e.preventDefault();
          toggleWindowShown('settings');
          break;
        case 'F12':
          e.preventDefault();
          if (!e.repeat) toggleWindowsAway(e.altKey ? 'effects' : 'all');
          break;
        case 'KeyL':
          // L a secas: Ctrl+L / Alt+L no cambian el modo de reproducción.
          if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) break;
          setPlayMode(ui.playMode === 'song' ? 'pattern' : 'song');
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    const untrack = trackClicks(window);
    return () => {
      untrack();
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
