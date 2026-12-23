/**
 * Mixer estilo FL Studio.
 *
 * Izquierda: fila horizontal scrolleable de strips (índice 0 = Master).
 * Derecha: panel (220–300 px, cede ancho con la ventana estrecha y se pliega
 * con su botón ›) con la cadena de 10 slots de efectos de la pista
 * seleccionada.
 *
 * Interacciones:
 * - Clic en un strip: seleccionar. Doble clic en el nombre: renombrar.
 * - Ctrl+clic en otro strip: alterna un SEND de la pista seleccionada (0.7).
 * - Clic derecho en otro strip: menú "Enrutar aquí" (cambia routeTo).
 * - Cadena: "+" inserta efecto (por familias y con buscador, `EffectMenu`);
 *   clic en el nombre expande su editor inline
 *   con perillas generadas desde EFFECT_PARAMS. El Orbit Autotune abre su
 *   panel propio (`editors/autotune`) en una ventana flotante con sitio.
 * - Entrada (v3.20): cuatro huecos ENCIMA de los inserts cuyos efectos se
 *   aplican a la voz antes de grabarla (la toma sale impresa). El «⋯» de cada
 *   slot lo pasa de una cadena a otra; la pista que graba así lleva la
 *   insignia IMPRESO en su strip. Comandos en `input-chain.ts`.
 *
 * Toda mutación pasa por store.dispatch (bus de comandos); las ráfagas de
 * perilla/fader se funden en un solo undo vía mergeKey.
 *
 * Aquí solo queda el montaje y las rutas entre pistas. Cada pieza en su
 * archivo: la tira en `Strip.tsx`, sus medidores en `StripMeters.tsx`, el panel
 * de la derecha en `ChainPanel.tsx`, las perillas de un efecto en
 * `EffectEditor.tsx`, los espectros en `Analyzers.tsx` (la curva del EQ, pura,
 * en `eq-response.ts`) y el menú de un envío en `SendMenu.tsx`.
 */

import { useCallback, useState } from 'react';
import { busTracks, tr } from '@orbit/core';
import { reportActivity } from '../../collab/presence';
import { store } from '../../state/app';
import { notifyBanner } from '../../state/bounce';
import { playlistSourcesByInsert } from '../../state/route-cable';
import { useProject } from '../../state/useProject';
import { useUiStore } from '../../state/ui';
import { setAutoRoute, spreadToInsertsCommand, useAutoRoute } from './auto-route';
import { ChainPanel } from './ChainPanel';
import { FloatingMenu } from './FloatingMenu';
import { printedBadge } from './input-chain';
import { insertIdentity } from './insert-identity';
import { SEND_DEFAULT, trackLabel } from './mixer-format';
import { Strip } from './Strip';
import './mixer.css';

export function Mixer() {
  const project = useProject();
  const selectedRaw = useUiStore((s) => s.selectedMixerTrack);
  /** Menú del strip pulsado con el botón derecho (seleccionar / rutas). */
  const [stripMenu, setStripMenu] = useState<{
    target: number;
    x: number;
    y: number;
    anchor: Element;
  } | null>(null);
  /** Panel de efectos plegado a una franja (para ver más canales). */
  const [chainFolded, setChainFolded] = useState(false);
  /** «Canales nuevos a su propio insert» (C-10): preferencia, encendida por defecto. */
  const autoRoute = useAutoRoute((s) => s.enabled);

  const mixer = project.mixer;
  /** Pista → carpeta del rack que suma en ella (ver model/groups.ts en core). */
  const buses = busTracks(project);
  const sources = playlistSourcesByInsert(project);
  const selIndex = selectedRaw >= 0 && selectedRaw < mixer.length ? selectedRaw : 0;
  const selTrack = mixer[selIndex];

  const onSelect = useCallback(
    (i: number) => {
      useUiStore.setState({ selectedMixerTrack: i });
      reportActivity('Mixer', { detail: mixer[i]?.name });
    },
    [mixer],
  );

  const onToggleSend = useCallback(
    (target: number) => {
      const t = store.project.mixer[selIndex];
      if (!t || selIndex === 0 || target === selIndex) return;
      const has = t.sends.some((s) => s.target === target);
      try {
        store.dispatch(
          { type: 'setSend', trackIndex: selIndex, target, level: has ? null : SEND_DEFAULT },
          { label: has ? tr(`Quitar send ${selIndex} → ${target}`, `Remove send ${selIndex} → ${target}`) : `Send ${selIndex} → ${target}` },
        );
      } catch (error) {
        notifyBanner(error instanceof Error ? error.message : String(error));
      }
    },
    [selIndex],
  );

  /**
   * Clic derecho en un strip: SIEMPRE abre menú.
   *
   * Antes hacía `preventDefault()` y se marchaba cuando la pista pulsada era
   * la seleccionada o cuando la seleccionada era el Master — que es el valor
   * por defecto. Resultado: recién abierto el mixer, el clic derecho sobre
   * cualquier strip mataba el menú del sistema y no abría el propio: no pasaba
   * absolutamente nada. Ahora el menú se abre igual y son sus opciones las que
   * se desactivan (con el porqué en el title) cuando no aplican.
   */
  const onStripContext = useCallback((e: React.MouseEvent<HTMLDivElement>, i: number) => {
    e.preventDefault();
    setStripMenu({ target: i, x: e.clientX, y: e.clientY, anchor: e.currentTarget });
  }, []);

  if (!selTrack) return null;

  // Opciones de ruta del menú: el Master no se re-enruta y una pista no puede
  // enrutarse ni enviarse a sí misma.
  const menuTarget = stripMenu?.target ?? -1;
  const canRoute = stripMenu !== null && menuTarget !== selIndex && selIndex !== 0;
  const sendActive = canRoute && selTrack.sends.some((s) => s.target === menuTarget);
  const routeHint =
    selIndex === 0
      ? tr('El Master es la salida final: no se enruta a ninguna pista', 'The Master is the final output: it cannot be routed to any track')
      : menuTarget === selIndex
        ? tr(
            'Una pista no puede enrutarse a sí misma — selecciona antes la pista de origen',
            'A track cannot be routed to itself — select the source track first',
          )
        : tr(`Manda la salida de ${trackLabel(selIndex, mixer)} a esta pista`, `Sends the output of ${trackLabel(selIndex, mixer)} to this track`);

  return (
    <div className="mixer">
      <div className={`mixer-strips${buses.size > 0 || sources.size > 0 || mixer.some((t) => printedBadge(t).show) ? ' has-tags' : ''}`}>
        {mixer.map((t, i) => (
          <Strip
            key={t.id}
            index={i}
            track={t}
            selected={i === selIndex}
            showDot={i !== selIndex && selIndex !== 0}
            sendActive={i !== selIndex && selTrack.sends.some((s) => s.target === i)}
            isRouteTarget={i !== selIndex && selTrack.routeTo === i}
            busOf={buses.get(i)}
            sources={sources.get(i)}
            identity={insertIdentity(project, i)}
            onSelect={onSelect}
            onToggleSend={onToggleSend}
            onContextMenu={onStripContext}
          />
        ))}
      </div>
      {chainFolded ? (
        <button
          className="mixer-chain-unfold"
          title={tr('Abrir el panel de efectos de la pista seleccionada', 'Open the effects panel of the selected track')}
          aria-label={tr('Abrir el panel de efectos', 'Open the effects panel')}
          onClick={() => setChainFolded(false)}
        >
          <span className="mixer-chain-unfold-text">
            {tr('Efectos', 'Effects')} · {trackLabel(selIndex, mixer)}
          </span>
        </button>
      ) : (
        <ChainPanel
          trackIndex={selIndex}
          track={selTrack}
          mixer={mixer}
          identity={insertIdentity(project, selIndex)}
          projectKey={project.key}
          onFold={() => setChainFolded(true)}
        />
      )}
      {stripMenu && (
        <FloatingMenu
          x={stripMenu.x}
          y={stripMenu.y}
          anchor={stripMenu.anchor}
          onClose={() => setStripMenu(null)}
        >
          {menuTarget !== selIndex && (
            <button
              className="menu-item"
              onClick={() => {
                onSelect(menuTarget);
                setStripMenu(null);
              }}
            >
              {tr('Seleccionar', 'Select')} {trackLabel(menuTarget, mixer)}
            </button>
          )}
          <button
            className="menu-item"
            disabled={!canRoute}
            title={routeHint}
            onClick={() => {
              // `setRoute` RECHAZA con una excepción la ruta que cerraría un
              // ciclo (ver la guarda de `wouldLoop` en @orbit/core): sin este
              // catch el menú se cerraría en silencio y la ruta simplemente no
              // pasaría, que es la misma clase de mudez que la guarda vino a
              // evitar. El editor de nodos no lo necesita porque ya bloquea el
              // arrastre antes de soltarlo; acá el clic siempre está permitido
              // hasta que el comando decide.
              try {
                store.dispatch(
                  { type: 'setRoute', trackIndex: selIndex, routeTo: menuTarget },
                  {
                    label: tr(
                      `Enrutar ${trackLabel(selIndex, mixer)} → ${trackLabel(menuTarget, mixer)}`,
                      `Route ${trackLabel(selIndex, mixer)} → ${trackLabel(menuTarget, mixer)}`,
                    ),
                  },
                );
              } catch (e) {
                notifyBanner(e instanceof Error ? e.message : String(e));
              }
              setStripMenu(null);
            }}
          >
            {tr('Enrutar aquí', 'Route here')} ({trackLabel(menuTarget, mixer)})
          </button>
          <button
            className="menu-item"
            disabled={!canRoute}
            title={
              canRoute
                ? tr('Manda una copia con nivel propio (lo mismo que Ctrl+clic)', 'Sends a copy with its own level (same as Ctrl+click)')
                : routeHint
            }
            onClick={() => {
              onToggleSend(menuTarget);
              setStripMenu(null);
            }}
          >
            {sendActive ? tr('Quitar send hacia aquí', 'Remove send to here') : tr('Send hacia aquí', 'Send to here')}
          </button>
          <div className="menu-sep" />
          {(() => {
            const spread = spreadToInsertsCommand(project);
            return (
              <button
                className="menu-item"
                disabled={spread === null}
                title={
                  spread
                    ? tr(
                        'Cada canal del rack que va al Master pasa a un canal del Mixer libre, que toma su nombre (un solo deshacer)',
                        'Every rack channel going to the Master moves to a free Mixer channel, which takes its name (one undo)',
                      )
                    : tr('No hay canales del rack en el Master, o no quedan canales del Mixer libres', 'No rack channels on the Master, or no free Mixer channels left')
                }
                onClick={() => {
                  if (spread) store.dispatch(spread.command, { label: spread.label });
                  setStripMenu(null);
                }}
              >
                {tr('Repartir canales del rack a su propio insert', 'Spread rack channels to their own insert')}
                {spread ? ` (${spread.moved})` : ''}
              </button>
            );
          })()}
          <button
            className="menu-item"
            role="menuitemcheckbox"
            aria-checked={autoRoute}
            title={tr(
              'Cada canal nuevo del rack va a un canal del Mixer libre, con su nombre, en vez de al Master',
              'Every new rack channel goes to a free Mixer channel, with its name, instead of the Master',
            )}
            onClick={() => {
              setAutoRoute(!autoRoute);
              setStripMenu(null);
            }}
          >
            {autoRoute ? '✓ ' : ''}
            {tr('Canales nuevos a su propio insert', 'New channels to their own insert')}
          </button>
        </FloatingMenu>
      )}
    </div>
  );
}
