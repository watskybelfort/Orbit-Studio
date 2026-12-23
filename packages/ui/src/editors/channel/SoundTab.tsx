/**
 * Pestaña "Sonido": las perillas del instrumento del canal.
 *
 * Se generan desde `instrumentSpecs(channel.kind)`, así que un instrumento
 * nuevo aparece aquí solo con declarar sus parámetros — sin casos especiales
 * por kind. La única excepción es el sampler: su bloque de recorte
 * (start/end/fades/reverse/fase/loop/gain) se saca aparte y encima va la forma
 * de onda, porque "acortarlo" o "invertirlo" es justo lo que se viene a hacer
 * aquí y buscarlo entre veinte perillas sería absurdo.
 *
 * Cada perilla lleva su `paramRef`, así que el clic derecho da automatización
 * y LFO igual que en el mixer.
 */

import { useState } from 'react';
import {
  instrumentSpecs,
  MAX_SLICE_POINTS,
  evenSlicePoints,
  keyNearMiddle,
  keyRootName,
  midiNoteName,
  normalizeSlicePoints,
  paramLabel,
  sliceCount,
  tr,
  trCount,
  type Channel,
  type SampleRef,
} from '@orbit/core';
import { detectRootNote, detectTransients } from '@orbit/engine';
import { More, PopupButton } from '../../kit';
import { useUiStyle } from '../../kit/use-ui-style';
import { readSampleBytes } from '../../browser/sound-actions';
import { store } from '../../state/app';
import { usePluginsStore } from '../../state/plugins';
import { KeymapEditor } from './KeymapEditor';
import { ParamControl } from './ParamControl';
import { SampleWave } from './SampleWave';
import { SoundGroups } from './SoundGroups';


/**
 * Parámetros del sampler que forman el bloque de recorte y forma. El orden es
 * el de la cabeza: primero dónde entra y dónde corta, luego cómo entra y sale.
 */
const TRIM_KEYS = ['oneShot', 'start', 'end', 'fadeIn', 'fadeOut', 'gain', 'reverse', 'polarity', 'loop'];

/**
 * Cuánto se afina el detector de golpes. Un loop de boom bap con el ajuste
 * fino saca 58 trozos —cada mota de un hi-hat— y eso no se toca con el
 * teclado; con el grueso salen los golpes de verdad. La sensibilidad y la
 * separación mínima se mueven juntas porque tiran del mismo lado.
 */
type GrainId = 'pocos' | 'normal' | 'muchos';

const GRAINS: { id: GrainId; label: string; sensitivity: number; minSpacingSec: number }[] = [
  { id: 'pocos', label: tr('Golpes grandes', 'Big hits'), sensitivity: 0.3, minSpacingSec: 0.09 },
  { id: 'normal', label: tr('Normal', 'Normal'), sensitivity: 0.45, minSpacingSec: 0.05 },
  { id: 'muchos', label: tr('Todo detalle', 'Every detail'), sensitivity: 0.7, minSpacingSec: 0.02 },
];

/** El audio de un sample para analizarlo aquí. Si no se puede, el error dice qué hacer. */
async function decodeSample(sample: SampleRef): Promise<AudioBuffer> {
  const bytes = await readSampleBytes(sample.path);
  if (!bytes) {
    throw new Error(
      tr(
        'no se pudo leer el archivo; revisa que siga en su sitio',
        'the file could not be read; check that it is still where it was',
      ),
    );
  }
  const ctx = new OfflineAudioContext(2, 1, 48000);
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(bytes);
  } catch {
    // El DOMException del navegador viene en inglés y sin qué hacer; el
    // caso típico es un archivo a medias o con una extensión que no es audio.
    throw new Error(
      tr(
        'el archivo no se pudo decodificar como audio; comprueba que no esté dañado',
        'the file could not be decoded as audio; check that it is not damaged',
      ),
    );
  }
  return decoded;
}

export interface SoundTabProps {
  channel: Channel;
  sample: SampleRef | undefined;
}

export function SoundTab({ channel, sample }: SoundTabProps) {
  const soft = useUiStyle() === 'soft';
  const plugins = usePluginsStore((s) => s.plugins);
  const plugin = channel.instrumentPluginId
    ? plugins.find((p) => p.id === channel.instrumentPluginId)
    : undefined;

  const specs = instrumentSpecs(channel.kind);
  const isSampler = channel.kind === 'sampler';
  const isSlicer = channel.kind === 'slicer';
  /** Cortes actuales: los propios del canal o el reparto en partes iguales. */
  const points =
    channel.slicePoints && channel.slicePoints.length > 1
      ? channel.slicePoints
      : evenSlicePoints(channel.params['slices'] ?? 8);
  const hasOwnCuts = (channel.slicePoints?.length ?? 0) > 1;
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [grain, setGrain] = useState<GrainId>('normal');

  /** Guarda los cortes del canal (lista vacía = vuelve a partes iguales). */
  const setSlicePoints = (next: readonly number[] | undefined, label: string) =>
    store.dispatch(
      {
        type: 'patchChannel',
        channelId: channel.id,
        // Se guarda SIEMPRE un array (nunca undefined): un patch con undefined
        // se pierde al serializarlo y por la sala no llegaría a limpiar nada.
        patch: { slicePoints: normalizeSlicePoints(next) ?? [] },
      },
      { label: `${channel.name}: ${label}`, mergeKey: `slices:${channel.id}` },
    );

  /**
   * Busca los golpes del sample y deja un corte en cada uno. Se decodifica
   * aquí (el kernel guarda el PCM, pero el detector vive en el motor offline y
   * quiere el archivo entero) y el resultado se normaliza a 0..1.
   */
  const cutByTransients = async () => {
    if (!sample || detecting) return;
    setDetecting(true);
    setDetectError(null);
    try {
      const decoded = await decodeSample(sample);
      const left = decoded.getChannelData(0);
      const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
      const preset = GRAINS.find((g) => g.id === grain) ?? GRAINS[1]!;
      const found = detectTransients(left, right, decoded.sampleRate, {
        sensitivity: preset.sensitivity,
        minSpacingSec: preset.minSpacingSec,
        maxCount: MAX_SLICE_POINTS,
      });
      const cuts = found.times.map((t) => t / Math.max(0.001, decoded.duration));
      const clean = normalizeSlicePoints(cuts);
      if (!clean) {
        throw new Error(
          tr(
            `no se encontró ningún golpe claro con «${preset.label}»; prueba otro ajuste de detalle o corta los trozos a mano`,
            `no clear hit found with “${preset.label}”; try another detail setting or cut the slices by hand`,
          ),
        );
      }
      setSlicePoints(
        clean,
        tr(`${clean.length} trozos por transientes`, `${clean.length} slices by transients`),
      );
    } catch (err) {
      setDetectError(err instanceof Error ? err.message : String(err));
    } finally {
      setDetecting(false);
    }
  };

  const [rootNote, setRootNote] = useState<string | null>(null);
  /** Escucha el sample y pone su nota original en la octava más cercana al do central, donde sonaba tal cual. */
  const findRoot = async () => {
    if (!sample || detecting) return;
    setDetecting(true);
    try {
      const audio = await decodeSample(sample);
      const left = audio.getChannelData(0);
      const found = detectRootNote(left, audio.numberOfChannels > 1 ? audio.getChannelData(1) : left, audio.sampleRate);
      if (found === null) {
        setRootNote(tr('No se oye una nota clara: ponla a mano.', 'No clear note heard: set it by hand.'));
        return;
      }
      const root = keyNearMiddle(Math.round(found));
      setParam('root', root, 'RootKey');
      setRootNote(tr(`Suena en ${keyRootName(root)}.`, `It sounds in ${keyRootName(root)}.`));
    } catch (err) {
      setRootNote(err instanceof Error ? err.message : String(err));
    } finally {
      setDetecting(false);
    }
  };
  const trim = isSampler ? specs.filter((s) => TRIM_KEYS.includes(s.key)) : [];
  const rest = isSampler ? specs.filter((s) => !TRIM_KEYS.includes(s.key)) : specs;

  const start = channel.params['start'] ?? 0;
  const end = channel.params['end'] ?? 1;

  /** El mergeKey funde la ráfaga de una perilla arrastrada en UN solo undo. */
  const setParam = (key: string, value: number, label = key) =>
    store.dispatch(
      { type: 'setChannelParam', channelId: channel.id, key, value },
      { label: `${channel.name}: ${paramLabel(label)}`, mergeKey: `chan:${channel.id}:${key}` },
    );

  const zoneCount = channel.keymap?.length ?? 0;
  const [zonesOpen, setZonesOpen] = useState<boolean>();
  const rootTool = isSampler && sample && zoneCount === 0 && (
    <div className="chan-slice-tools">
      <button
        className="chan-slice-btn"
        onClick={() => void findRoot()}
        disabled={detecting}
        title={tr(
          'Escucha el sample y pone su nota original: cada tecla dará la nota que dice',
          'Listens to the sample and sets its root note: every key will play the note it says',
        )}
      >
        {detecting ? tr('Escuchando…', 'Listening…') : tr('Buscar su nota', 'Find its note')}
      </button>
      {rootNote && <span className="chan-group-sub" role="status">{rootNote}</span>}
    </div>
  );

  return (
    <div className="chan-tab">
      {channel.instrumentPluginId !== undefined && (
        <section className="chan-group">
          <h4 className="chan-group-title">
            {tr('Plugin JS', 'JS plugin')} · {plugin?.name ?? channel.instrumentPluginId}
          </h4>
          {plugin ? (
            <div className="chan-knobs">
              {plugin.params.map((spec) => (
                <ParamControl
                  key={spec.key}
                  spec={spec}
                  value={channel.params[spec.key] ?? spec.default}
                  onChange={(v) => setParam(spec.key, v, spec.label)}
                  // Los rangos de un plugin viven en su archivo, no en el
                  // registro de params: sin spec, automatización y LFO no
                  // sabrían desnormalizar y darían valores absurdos.
                  paramRef={undefined}
                />
              ))}
            </div>
          ) : (
            <p className="chan-warn">
              {tr(
                'El plugin no está cargado: el canal suena con su motor interno y estas perillas son las de abajo.',
                'The plugin is not loaded: the channel plays through its built-in engine and these knobs are the ones below.',
              )}
            </p>
          )}
        </section>
      )}

      {isSampler && !soft && <KeymapEditor channel={channel} />}

      {isSampler && (
        <section className="chan-group">
          <h4 className="chan-group-title">
            {tr('Recorte y forma', 'Trim & shape')}
            <span className="chan-group-sub">
              {sample ? sample.name : tr('Sin sample cargado', 'No sample loaded')}
            </span>
          </h4>
          {sample ? (
            <SampleWave
              sample={sample}
              start={start}
              end={end}
              color={channel.color}
              onTrim={(patch) => {
                if (patch.start !== undefined) setParam('start', patch.start, 'Start');
                if (patch.end !== undefined) setParam('end', patch.end, 'End');
              }}
            />
          ) : (
            <p className="chan-warn">
              {tr(
                'Este canal no tiene sample. Arrastra un sonido del Navegador al Channel Rack para cargarlo.',
                'This channel has no sample. Drag a sound from the Browser onto the Channel Rack to load it.',
              )}
            </p>
          )}
          <div className="chan-knobs">
            {trim.map((spec) => (
              <ParamControl
                key={spec.key}
                spec={spec}
                value={channel.params[spec.key] ?? spec.default}
                onChange={(v) => setParam(spec.key, v, spec.label)}
                paramRef={{ kind: 'channel', channelId: channel.id, param: spec.key }}
              />
            ))}
          </div>
        </section>
      )}

      {isSlicer && (
        <section className="chan-group">
          <h4 className="chan-group-title">
            {tr('Trozos', 'Slices')}
            <span className="chan-group-sub">
              {sample ? sample.name : tr('Sin sample cargado', 'No sample loaded')}
            </span>
          </h4>
          {sample ? (
            <>
              <SampleWave
                sample={sample}
                start={0}
                end={1}
                color={channel.color}
                onTrim={() => {
                  // El Slicer no recorta: aquí las marcas son los cortes.
                }}
                slicePoints={points}
                onSlicePoints={(next) => setSlicePoints(next, tr('mover corte', 'move cut'))}
              />
              <div className="chan-slice-tools">
                <button
                  className="chan-slice-btn primary"
                  onClick={() => void cutByTransients()}
                  disabled={detecting}
                  title={tr('Pone un corte en cada golpe del sample', 'Puts a cut on every hit in the sample')}
                >
                  {detecting
                    ? tr('Buscando golpes…', 'Finding hits…')
                    : tr('Cortar por transientes', 'Slice by transients')}
                </button>
                <PopupButton
                  label={tr('Cuánto detalle busca el detector', 'How much detail the detector looks for')}
                  size="sm"
                  classic="chan-slice-btn"
                  value={grain}
                  title={tr('Cuánto detalle busca el detector', 'How much detail the detector looks for')}
                  options={GRAINS.map((g) => ({ value: g.id, label: g.label }))}
                  onChange={setGrain}
                />
                <button
                  className="chan-slice-btn"
                  onClick={() =>
                    setSlicePoints(
                      evenSlicePoints(channel.params['slices'] ?? 8),
                      tr('trozos iguales', 'equal slices'),
                    )
                  }
                  title={tr(
                    'Vuelve al reparto en partes iguales del parámetro Trozos',
                    'Go back to the equal split set by the Slices parameter',
                  )}
                >
                  {tr(
                    `En ${sliceCount(undefined, channel.params['slices'] ?? 8)} iguales`,
                    `${sliceCount(undefined, channel.params['slices'] ?? 8)} equal`,
                  )}
                </button>
                {hasOwnCuts && (
                  <button
                    className="chan-slice-btn"
                    onClick={() => setSlicePoints(undefined, tr('quitar cortes propios', 'clear custom cuts'))}
                    title={tr(
                      'Quita los cortes guardados: manda otra vez el parámetro Trozos',
                      'Clears the saved cuts: the Slices parameter takes over again',
                    )}
                  >
                    {tr('Quitar cortes', 'Clear cuts')}
                  </button>
                )}
                <span className="chan-group-sub">
                  {trCount(points.length, 'trozo', 'trozos', 'slice', 'slices')} · {midiNoteName(36)}–
                  {midiNoteName(36 + points.length - 1)}
                  {hasOwnCuts ? tr(' · cortes propios', ' · custom cuts') : tr(' · partes iguales', ' · equal parts')}
                </span>
              </div>
              {detectError && (
                <p className="chan-warn">
                  {tr('No se pudo trocear:', 'Could not slice:')} {detectError}.
                </p>
              )}
            </>
          ) : (
            <p className="chan-warn">
              {tr(
                'Este canal no tiene sample. Arrastra un loop del Navegador al Channel Rack para trocearlo.',
                'This channel has no sample. Drag a loop from the Browser onto the Channel Rack to slice it.',
              )}
            </p>
          )}
        </section>
      )}

      {soft && rest.length > 0 ? (
        <SoundGroups channel={channel} specs={rest} setParam={setParam} tone={rootTool} />
      ) : (
      <section className="chan-group">
        <h4 className="chan-group-title">{isSampler ? tr('Reproducción', 'Playback') : tr('Instrumento', 'Instrument')}</h4>
        {rest.length === 0 ? (
          <p className="chan-warn">
            {tr('Este instrumento no expone perillas propias.', 'This instrument has no knobs of its own.')}
          </p>
        ) : (
          <div className="chan-knobs">
            {rest.map((spec) => (
              <ParamControl
                key={spec.key}
                spec={spec}
                value={channel.params[spec.key] ?? spec.default}
                onChange={(v) => setParam(spec.key, v, spec.label)}
                paramRef={{ kind: 'channel', channelId: channel.id, param: spec.key }}
              />
            ))}
          </div>
        )}
        {rootTool}
      </section>
      )}
      {isSampler && soft && (
        <More
          label={zoneCount > 0 ? `${tr('Zonas de teclado', 'Keyboard zones')} · ${zoneCount}` : tr('Zonas de teclado', 'Keyboard zones')}
          open={zonesOpen ?? zoneCount > 0}
          onToggle={setZonesOpen}
        >
          <KeymapEditor channel={channel} />
        </More>
      )}
    </div>
  );
}
