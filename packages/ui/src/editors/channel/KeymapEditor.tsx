/**
 * Editor de keymap: el multisample de un canal de sampler.
 *
 * Arriba, el teclado con las zonas dibujadas encima — es la vista que hace
 * falta para ver de un golpe si queda un hueco o si dos zonas se pisan. Debajo,
 * la lista con los números exactos, porque afinar un borde a la tecla concreta
 * arrastrando es una tortura y escribirlo son dos segundos.
 *
 * Se sueltan sonidos del Browser encima y entran solos con su nota leída del
 * nombre del archivo. Lo que no sabe leer se dice, no se coloca a bulto: una
 * nota en el sitio equivocado no se ve hasta que se toca.
 */

import { useState } from 'react';
import {
  createKeymapZone,
  midiNoteName,
  normalizeKeymap,
  normalizeKeymapZone,
  spreadKeymapRanges,
  spreadKeymapVelocities,
  tr,
  trCount,
  type Channel,
  type KeymapZone,
} from '@orbit/core';
import type { SoundEntry } from '@orbit/sound-library';
import { PopupButton } from '../../kit';
import {
  describeTriage,
  hasSystemFiles,
  importTriaged,
  triageDrop,
} from '../../browser/dropped-audio';
import { addKeymapZones, describeKeymapDrop, getDragEntries, runSoundLoadAction } from '../../browser/sound-actions';
import { store } from '../../state/app';
import { useProject } from '../../state/useProject';
import { IconClose } from '../../icons';

/** Rango pintado en la tira del teclado: cinco octavas desde C1. */
const VIEW_LOW = 24;
const VIEW_HIGH = 96;

/** Blancas y negras dentro de la octava (para pintar el teclado). */
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

export interface KeymapEditorProps {
  channel: Channel;
}

export function KeymapEditor({ channel }: KeymapEditorProps) {
  const project = useProject();
  const zones = channel.keymap ?? [];
  const [octaveOffset, setOctaveOffset] = useState(0);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const commit = (next: readonly KeymapZone[], label: string) =>
    store.dispatch(
      {
        type: 'patchChannel',
        channelId: channel.id,
        // SIEMPRE un array, nunca undefined: un patch con undefined se pierde
        // al serializarlo y por la sala no llegaría a limpiar nada.
        patch: { keymap: normalizeKeymap(next) ?? [] },
      },
      { label: `${channel.name}: ${label}`, mergeKey: `keymap:${channel.id}` },
    );

  const patchZone = (id: string, patch: Partial<KeymapZone>, label: string) =>
    commit(
      zones.map((z) => (z.id === id ? normalizeKeymapZone({ ...z, ...patch }) : z)),
      label,
    );

  /** Coloca las entradas en el keymap y cuenta lo que pasó. */
  const colocar = async (entries: SoundEntry[], avisos: string[], check: () => void) => {
    const result = await addKeymapZones(channel.id, entries, { octaveOffset });
    check();
    setNotice([describeKeymapDrop(result), ...avisos].join(' · '));
  };

  const drop = async (e: React.DragEvent, check: () => void) => {
    e.preventDefault();
    setDropping(false);

    // Del Explorador del sistema. El reparto va AQUÍ, síncrono y antes del
    // primer await: `webkitGetAsEntry` es lo único que distingue una carpeta de
    // un archivo y deja de responder en cuanto se cede el turno.
    if (hasSystemFiles(e.dataTransfer)) {
      const triage = triageDrop(e.dataTransfer);
      if (triage.accepted.length === 0) {
        setNotice(describeTriage(triage, []).join(' · ') || tr('Ahí no venía audio', 'There was no audio in that drop'));
        return;
      }
      // Copiar a disco unos cuantos WAV tarda, y sin este aviso el editor se
      // queda quieto y parece que el arrastre no ha hecho nada.
      setNotice(
        `${tr('Importando', 'Importing')} ${trCount(triage.accepted.length, 'archivo', 'archivos', 'file', 'files')}…`,
      );
      const { entries, avisos } = await importTriaged(triage);
      check();
      if (entries.length === 0) {
        setNotice(avisos.join(' · ') || tr('No se pudo importar nada', 'Nothing could be imported'));
        return;
      }
      await colocar(entries, avisos, check);
      return;
    }

    // Del Browser: una muestra, o las treinta de un piano. Aquí da igual — es
    // el mismo camino, y estas ya están en disco.
    const entries = getDragEntries(e.dataTransfer);
    if (entries.length === 0) return;
    // Treinta muestras tardan lo suyo en leerse del disco y decodificarse: sin
    // este aviso el editor se queda quieto y parece que el drop no ha hecho
    // nada. Con una sola no se enseña, que sería un parpadeo.
    if (entries.length > 1) setNotice(tr(`Cargando ${entries.length} muestras…`, `Loading ${entries.length} samples…`));
    await colocar(entries, [], check);
  };

  /** Posición 0..1 de una tecla dentro de la tira. */
  const pos = (key: number) => (key - VIEW_LOW) / (VIEW_HIGH - VIEW_LOW);

  return (
    <section className="chan-group">
      <h4 className="chan-group-title">
        Multisample
        <span className="chan-group-sub">
          {zones.length === 0
            ? tr('Sin keymap: el canal toca su único sample', 'No keymap: the channel plays its single sample')
            : trCount(zones.length, 'zona', 'zonas', 'zone', 'zones')}
        </span>
      </h4>

      <div
        className={`km-strip${dropping ? ' dropping' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => void runSoundLoadAction((check) => drop(e, check), setNotice)}
        title={tr(
          'Suelta aquí sonidos del Navegador (uno, o los que tengas seleccionados) o archivos de audio del Explorador: entran con su nota leída del nombre',
          'Drop sounds from the Browser here (one, or all the selected ones) or audio files from Explorer: each one comes in on the note read from its name',
        )}
      >
        <div className="km-keys" aria-hidden="true">
          {Array.from({ length: VIEW_HIGH - VIEW_LOW }, (_, i) => {
            const key = VIEW_LOW + i;
            return (
              <span
                key={key}
                className={`km-key${IS_BLACK[key % 12] ? ' black' : ''}`}
                style={{ left: `${pos(key) * 100}%`, width: `${(1 / (VIEW_HIGH - VIEW_LOW)) * 100}%` }}
              />
            );
          })}
        </div>
        {zones.map((z, i) => (
          <button
            key={z.id}
            className={`km-zone${selected === z.id ? ' selected' : ''}`}
            style={{
              left: `${Math.max(0, pos(z.keyLow)) * 100}%`,
              width: `${Math.max(0.01, pos(z.keyHigh + 1) - pos(z.keyLow)) * 100}%`,
              // Las capas se apilan en altura: dos zonas en la misma franja de
              // teclado se ven las dos en vez de taparse.
              bottom: `${z.velLow * 100}%`,
              height: `${Math.max(8, (z.velHigh - z.velLow) * 100)}%`,
              background: `color-mix(in srgb, ${channel.color} ${45 + (i % 3) * 15}%, transparent)`,
            }}
            onClick={() => setSelected(selected === z.id ? null : z.id)}
            title={`${project.samples[z.sampleId]?.name ?? z.sampleId} · ${midiNoteName(z.keyLow)}–${midiNoteName(z.keyHigh)} · ${tr('raíz', 'root')} ${midiNoteName(z.keyRoot)}`}
          >
            <span className="km-zone-label">{midiNoteName(z.keyRoot)}</span>
          </button>
        ))}
        {zones.length === 0 && (
          <span className="km-empty">
            {tr(
              'Suelta aquí las muestras del instrumento (todas de golpe)',
              'Drop the instrument’s samples here (all at once)',
            )}
          </span>
        )}
      </div>

      <div className="chan-slice-tools">
        <button
          className="chan-slice-btn"
          disabled={zones.length < 2}
          title={tr(
            'Reparte los rangos de tecla entre las raíces, sin huecos',
            'Spreads the key ranges between the roots, with no gaps',
          )}
          onClick={() => commit(spreadKeymapRanges(zones), tr('repartir rangos', 'spread ranges'))}
        >
          {tr('Repartir teclado', 'Spread keyboard')}
        </button>
        <button
          className="chan-slice-btn"
          disabled={zones.length < 2}
          title={tr(
            'Las muestras que comparten nota se reparten la velocidad (capas)',
            'Samples that share a note split the velocity range (layers)',
          )}
          onClick={() => commit(spreadKeymapVelocities(zones), tr('repartir capas', 'spread layers'))}
        >
          {tr('Repartir capas', 'Spread layers')}
        </button>
        <PopupButton
          label={tr('Octava', 'Octave')}
          size="sm"
          classic="chan-slice-btn"
          value={octaveOffset}
          title={tr('Si la librería usa otra convención de octava, todo el mapa se corre entero', 'If the library uses a different octave convention, the whole map shifts')}
          options={[-2, -1, 0, 1, 2].map((o) => ({
            value: o,
            label: o === 0 ? tr('Octava tal cual', 'Octave as is') : `${tr('Octava', 'Octave')} ${o > 0 ? '+' : ''}${o}`,
          }))}
          onChange={setOctaveOffset}
        />
        {zones.length > 0 && (
          <button
            className="chan-slice-btn"
            title={tr(
              'Quitar el keymap: el canal vuelve a tocar su único sample',
              'Remove the keymap: the channel goes back to playing its single sample',
            )}
            onClick={() => {
              setSelected(null);
              setNotice(null);
              commit([], tr('quitar keymap', 'remove keymap'));
            }}
          >
            {tr('Quitar keymap', 'Remove keymap')}
          </button>
        )}
      </div>

      {notice && <p className="chan-warn">{notice}</p>}

      {zones.length > 0 && (
        <div className="km-list">
          {zones.map((z) => (
            <div key={z.id} className={`km-row${selected === z.id ? ' selected' : ''}`}>
              <span className="km-row-name" title={z.sampleId}>
                {project.samples[z.sampleId]?.name ?? tr('(sample perdido)', '(missing sample)')}
              </span>
              <label className="km-field" title={tr('Tecla más grave de la zona', 'Lowest key of the zone')}>
                <span>{tr('Desde', 'From')}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={z.keyLow}
                  onChange={(e) => patchZone(z.id, { keyLow: Number(e.target.value) }, tr('rango', 'range'))}
                />
                <em>{midiNoteName(z.keyLow)}</em>
              </label>
              <label className="km-field" title={tr('Tecla más aguda de la zona', 'Highest key of the zone')}>
                <span>{tr('Hasta', 'To')}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={z.keyHigh}
                  onChange={(e) => patchZone(z.id, { keyHigh: Number(e.target.value) }, tr('rango', 'range'))}
                />
                <em>{midiNoteName(z.keyHigh)}</em>
              </label>
              <label className="km-field" title={tr('Nota a la que esta muestra suena sin transponer', 'Note at which this sample plays untransposed')}>
                <span>{tr('Raíz', 'Root')}</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={z.keyRoot}
                  onChange={(e) => patchZone(z.id, { keyRoot: Number(e.target.value) }, tr('raíz', 'root'))}
                />
                <em>{midiNoteName(z.keyRoot)}</em>
              </label>
              <label className="km-field" title={tr('Afinación fina, en semitonos', 'Fine tune, in semitones')}>
                <span>{tr('Afin.', 'Tune')}</span>
                <input
                  type="number"
                  min={-6}
                  max={6}
                  step={0.1}
                  value={z.tune}
                  onChange={(e) => patchZone(z.id, { tune: Number(e.target.value) }, tr('afinación', 'tuning'))}
                />
              </label>
              <label className="km-field" title={tr('Ganancia de la zona, para igualar tomas', 'Zone gain, to even out takes')}>
                <span>{tr('Gan.', 'Gain')}</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  step={0.05}
                  value={Number(z.gain.toFixed(2))}
                  onChange={(e) => patchZone(z.id, { gain: Number(e.target.value) }, tr('ganancia', 'gain'))}
                />
              </label>
              <label className="km-field" title={tr('Suena entera aunque la nota sea corta', 'Plays whole even if the note is short')}>
                <span>{tr('Entera', 'Whole')}</span>
                <input
                  type="checkbox"
                  checked={z.oneShot ?? (channel.params['oneShot'] ?? 0) >= 0.5}
                  onChange={(e) => patchZone(z.id, { oneShot: e.target.checked }, tr('suena entera', 'one-shot'))}
                />
              </label>
              <label
                className="km-field"
                title={tr(
                  'Grupo de corte: las zonas con el mismo número se callan entre ellas (0, ninguno)',
                  'Choke group: zones with the same number cut each other off (0, none)',
                )}
              >
                <span>{tr('Corte', 'Choke')}</span>
                <input
                  type="number"
                  min={0}
                  max={8}
                  value={z.cutGroup ?? 0}
                  onChange={(e) => patchZone(z.id, { cutGroup: Number(e.target.value) }, tr('grupo de corte', 'choke group'))}
                />
              </label>
              <button
                className="custom-del"
                title={tr('Quitar esta zona', 'Remove this zone')}
                onClick={() => commit(zones.filter((o) => o.id !== z.id), tr('quitar zona', 'remove zone'))}
              >
                <IconClose className="glyph" size={12} />
              </button>
            </div>
          ))}
        </div>
      )}

      {zones.length === 0 && channel.sampleId && (
        <button
          className="chan-slice-btn"
          title={tr('Empieza el keymap con el sample que ya tiene el canal', 'Start the keymap with the channel’s current sample')}
          onClick={() =>
            commit(
              [createKeymapZone(channel.sampleId!, { keyRoot: 60 })],
              tr('empezar keymap', 'start keymap'),
            )
          }
        >
          {tr('Empezar con el sample actual', 'Start with the current sample')}
        </button>
      )}
    </section>
  );
}
