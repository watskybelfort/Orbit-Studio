import {
  SEND_PARTS,
  SEND_PART_LABELS,
  SEND_TAPS,
  SEND_TAP_LABELS,
  describeSend,
  resolveSend,
  tr,
  type Send,
  type SendPart,
  type SendTap,
  formatPan,
} from '@orbit/core';
import { PopupButton, Segmented, Slider } from '../../kit';
import { store } from '../../state/app';
import { MenuPortal } from '../../widgets/MenuPortal';

/** El campo tocado de un send, para la etiqueta del historial. */
function sendFieldLabel(what: string): string {
  switch (what) {
    case 'toma':
      return tr('toma', 'tap');
    case 'parte':
      return tr('parte', 'part');
    case 'polaridad':
      return tr('polaridad', 'polarity');
    default:
      return what;
  }
}

/**
 * Qué lleva un envío: de dónde toma la señal, qué parte y con qué polaridad.
 *
 * En un menú flotante y no en el strip porque el strip mide 88 px de ancho:
 * cinco controles más ahí dentro esconderían el nivel, que es lo que se toca a
 * diario. Aquí se entra a decidir, no a mezclar.
 */
export function SendMenu({
  x,
  y,
  anchor,
  trackIndex,
  send,
  label,
  onClose,
}: {
  x: number;
  y: number;
  /** El botón que lo abre: dice en qué ventana hay que pintarlo. */
  anchor: Element;
  trackIndex: number;
  send: Send | null;
  label: string;
  onClose: () => void;
}) {
  if (!send) return null;
  const r = resolveSend(send);
  /**
   * Por aquí pasan los cinco controles del menú: dos selectores (toma,
   * parte), dos checkboxes (polaridad, mute) y el deslizador de Pan
   * (40 pasos por un arrastre de punta a punta) — sin `mergeKey` cada paso del arrastre era su
   * propio paso de undo (hasta 40 filas «Send: pan» en el historial por un
   * solo gesto).
   *
   * La clave lleva la pista de origen, la pista destino Y el campo tocado,
   * como hace `patchInputRoute` con `route:${routeId}:${campo}` (mismo
   * hueco, mismo arreglo: derivarla del propio patch en el envoltorio, no en
   * cada sitio de llamada). Pista de origen y destino hacen falta las DOS
   * porque una misma pista puede tener varios sends — el target solo no
   * identifica el envío, y la pista de origen sola fundiría sends distintos
   * de la misma pista entre sí.
   */
  const patch = (p: Partial<Omit<Send, 'target'>>, what: string): void => {
    const fields = Object.keys(p).sort().join('+') || 'patch';
    store.dispatch(
      { type: 'patchSend', trackIndex, target: send.target, patch: p },
      {
        label: `Send: ${sendFieldLabel(what)}`,
        mergeKey: `send:${trackIndex}:${send.target}:${fields}`,
      },
    );
  };

  return (
    <MenuPortal anchor={anchor} x={x} y={y} onClose={onClose} className="param-menu send-menu">
      <div className="send-menu-title">Send → {label}</div>

      <div className="send-menu-row">
        {tr('Toma', 'Tap')}
        <Segmented
          label={tr('Toma', 'Tap')}
          wide
          classic=""
          value={r.tap}
          options={SEND_TAPS.map((tap) => ({ value: tap, label: SEND_TAP_LABELS[tap] }))}
          onChange={(tap) => patch({ tap }, 'toma')}
        />
      </div>
      <p className="send-menu-note">
        {r.tap === 'pre'
          ? tr(
              'Antes del fader: lo que mandas se queda aunque cierres la pista (pero no si la muteas).',
              'Pre-fader: what you send stays even if you pull the track down (but not if you mute it).',
            )
          : tr('Después del fader: bajar la pista baja también lo que mandas.', 'Post-fader: lowering the track also lowers what you send.')}
      </p>

      <label className="send-menu-row">
        {tr('Manda', 'Sends')}
        <PopupButton
          label={tr('Manda', 'Sends')}
          size="sm"
          wide
          classic=""
          value={r.part}
          options={SEND_PARTS.map((part) => ({ value: part, label: SEND_PART_LABELS[part] }))}
          onChange={(part) => patch({ part }, 'parte')}
        />
      </label>
      <p className="send-menu-note">
        {r.part === 'side'
          ? tr(
              'Solo lo que se sale del centro: tratar los lados sin tocar lo que va en medio.',
              'Only what sits off-center: treat the sides without touching what is in the middle.',
            )
          : r.part === 'mid'
            ? tr('Solo el centro: la voz y el bombo sin lo que abre la imagen.', 'Only the center: vocal and kick without what widens the image.')
            : r.part === 'stereo'
              ? tr('La señal entera, como siempre.', 'The whole signal, as usual.')
              : tr('Ese canal, en mono a las dos salidas.', 'That channel, in mono to both outputs.')}
      </p>

      <label className="send-menu-row">
        Pan
        <Slider
          label="Pan"
          min={-1}
          max={1}
          step={0.05}
          factory={0}
          origin={0}
          value={r.pan}
          format={formatPan}
          onChange={(pan) => patch({ pan }, 'pan')}
          classic={{}}
        />
      </label>

      <label className="send-menu-check">
        <input
          type="checkbox"
          checked={r.invert}
          onChange={(e) => patch({ invert: e.target.checked }, 'polaridad')}
        />
        {tr('Invertir la polaridad (resta en vez de sumar)', 'Invert polarity (subtracts instead of adding)')}
      </label>
      <label className="send-menu-check">
        <input
          type="checkbox"
          checked={r.mute}
          onChange={(e) => patch({ mute: e.target.checked }, 'mute')}
        />
        {tr('Silenciar este envío', 'Mute this send')}
      </label>

      {describeSend(send) !== '' && <div className="send-menu-summary">{describeSend(send)}</div>}
    </MenuPortal>
  );
}
