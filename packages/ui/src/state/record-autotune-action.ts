/**
 * La parte con stores de «Grabar con autotune»: lee el proyecto y la entrada
 * principal armada, y despacha el comando de `record-autotune.ts` (la
 * decisión, pura y probada). Lo usan el menú del botón de grabar y la paleta.
 */

import { armedInputRoutes, newId, tr } from '@orbit/core';
import { store } from './app';
import { currentInputRoutes, listenThroughTrack, patchInputRoute, toggleInputMonitor, useInputMonitorStore } from './input-monitor';
import {
  presetForGenre,
  recordAutotuneLabel,
  recordAutotuneState,
  recordAutotuneTarget,
  recordAutotuneToggleCommand,
  sharedTrackNote,
  type RecordAutotuneState,
} from './record-autotune';
import { currentMixGenre } from './song-genre';
import { planVocalSetup } from './vocal';
import { lastLocalUndo, toast, toastWithUndo } from './toasts';

/** Lo que el menú enseña: el estado del proyecto y si el monitor deja oírse. */
export interface RecordAutotuneView extends RecordAutotuneState {
  monitorOff: boolean;
  /** Por esa pista ya suena otra cosa: la frase que lo dice, o null. */
  shared: string | null;
}

/** La entrada principal armada (la que cae en la pista de la voz), o null. */
function primaryRoute() {
  return armedInputRoutes(currentInputRoutes())[0]?.route ?? null;
}

export function recordAutotuneView(): RecordAutotuneView {
  const route = primaryRoute();
  // El canal donde ACABARÍA el Autotune: si la entrada aún entra por el insert
  // del kick, el de la voz que se prepararía (N-01), no el del bombo.
  const target = recordAutotuneTarget(store.project, route, planVocalSetup);
  const state = recordAutotuneState(store.project, target.trackIndex);
  // Se oye por la pista con el interruptor maestro del monitor Y el de la ruta.
  const monitorOff = !(useInputMonitorStore.getState().monitor && (route?.monitor ?? false));
  return { ...state, monitorOff, shared: sharedTrackNote(store.project, route, target) };
}

/** Enciende o apaga «Grabar con autotune» en la pista donde cae la grabación. */
export function toggleRecordAutotune(): void {
  const route = primaryRoute();
  const project = store.project;
  const target = recordAutotuneTarget(project, route, planVocalSetup);
  const state = recordAutotuneState(project, target.trackIndex);
  if (state.blocked) {
    toast({ text: state.blocked, kind: 'warning' });
    return;
  }
  const on = !state.on;
  // Al encender con la entrada aún en el insert del beat, prepara la voz en
  // uno libre y pone allí el Autotune, todo en un paso de undo (N-01).
  const command = recordAutotuneToggleCommand(project, route, on, {
    presetId: presetForGenre(currentMixGenre()),
    newId,
    vocalSetup: planVocalSetup,
  });
  if (!command) return;
  const label = recordAutotuneLabel(on);
  const shared = sharedTrackNote(project, route, target);
  store.dispatch(command, { label });
  toastWithUndo(
    !on
      ? tr(
          `El Autotune vuelve a los efectos de «${state.trackName}»: la toma se graba cruda.`,
          `The Autotune goes back to the effects of “${state.trackName}”: the take is recorded raw.`,
        )
      : shared
        ? `${tr('La toma se graba afinada.', 'The take is recorded tuned.')} ${shared}`
        : tr(
            `El Autotune va en la entrada de «${state.trackName}»: la toma se graba afinada y la voz cruda se guarda aparte.`,
            `The Autotune goes on the input of “${state.trackName}”: the take is recorded tuned and the raw vocal is kept separately.`,
          ),
    lastLocalUndo(store),
    'record-autotune',
  );
}

/**
 * La salida del aviso «no te vas a oír»: enciende lo que falte para oírse por
 * la pista de la voz —el interruptor general del monitor y, con una entrada
 * declarada, el de esa entrada—, sin apagar nada que ya estuviera puesto. Con
 * el micro cerrado va por `listenThroughTrack`, que lo abre ANTES de tocar el
 * proyecto y lo deja todo en un paso de deshacer.
 */
export function turnOnRecordMonitor(): void {
  const route = primaryRoute();
  const quiet = route?.routeId && !route.monitor ? route : null;
  if (useInputMonitorStore.getState().monitor) {
    if (quiet) patchInputRoute(quiet.routeId!, { monitor: true });
  } else if (quiet) void listenThroughTrack(quiet.mixerTrack);
  else void toggleInputMonitor();
}
