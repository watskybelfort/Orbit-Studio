/**
 * La parte con stores de «Grabar con autotune»: lee el proyecto y la entrada
 * principal armada, y despacha el comando de `record-autotune.ts` (la
 * decisión, pura y probada). Lo usan el menú del botón de grabar y la paleta.
 */

import { armedInputRoutes, newId, tr } from '@orbit/core';
import { guessGenre } from '@orbit/claude-bridge';
import { store } from './app';
import { currentInputRoutes, patchInputRoute, toggleInputMonitor, useInputMonitorStore } from './input-monitor';
import { presetForGenre, recordAutotuneCommand, recordAutotuneLabel, recordAutotuneState, type RecordAutotuneState } from './record-autotune';
import { lastLocalUndo, toast, toastWithUndo } from './toasts';

/** Lo que el menú enseña: el estado del proyecto y si el monitor deja oírse. */
export interface RecordAutotuneView extends RecordAutotuneState {
  monitorOff: boolean;
}

/** La entrada principal armada (la que cae en la pista de la voz), o null. */
function primaryRoute() {
  return armedInputRoutes(currentInputRoutes())[0]?.route ?? null;
}

export function recordAutotuneView(): RecordAutotuneView {
  const route = primaryRoute();
  const state = recordAutotuneState(store.project, route ? route.mixerTrack : null);
  // Se oye por la pista con el interruptor maestro del monitor Y el de la ruta.
  const monitorOff = !(useInputMonitorStore.getState().monitor && (route?.monitor ?? false));
  return { ...state, monitorOff };
}

/** Enciende o apaga «Grabar con autotune» en la pista donde cae la grabación. */
export function toggleRecordAutotune(): void {
  const route = primaryRoute();
  const project = store.project;
  const state = recordAutotuneState(project, route ? route.mixerTrack : null);
  if (state.blocked) {
    toast({ text: state.blocked, kind: 'warning' });
    return;
  }
  const on = !state.on;
  const command = recordAutotuneCommand(project, state.trackIndex, on, {
    presetId: presetForGenre(guessGenre(project.tempo)),
    newId,
  });
  if (!command) return;
  const label = recordAutotuneLabel(on);
  store.dispatch(command, { label });
  toastWithUndo(
    on
      ? tr(
          `El Autotune va en la entrada de «${state.trackName}»: la toma se graba afinada y la voz cruda se guarda aparte.`,
          `The Autotune goes on the input of “${state.trackName}”: the take is recorded tuned and the raw vocal is kept separately.`,
        )
      : tr(
          `El Autotune vuelve a los efectos de «${state.trackName}»: la toma se graba cruda.`,
          `The Autotune goes back to the effects of “${state.trackName}”: the take is recorded raw.`,
        ),
    lastLocalUndo(store),
    'record-autotune',
  );
}

/**
 * La salida del aviso «no te vas a oír»: enciende lo que falte para oírse por
 * la pista de la voz —el interruptor general del monitor y, con una entrada
 * declarada, el de esa entrada—, sin apagar nada que ya estuviera puesto.
 */
export function turnOnRecordMonitor(): void {
  const route = primaryRoute();
  if (route?.routeId && !route.monitor) patchInputRoute(route.routeId, { monitor: true });
  if (!useInputMonitorStore.getState().monitor) void toggleInputMonitor();
}
