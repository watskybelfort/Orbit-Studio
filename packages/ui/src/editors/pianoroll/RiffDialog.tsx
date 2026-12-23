/**
 * Riff machine: panel del Piano Roll que genera un motivo melódico sobre la
 * escala y la tónica activas de la toolbar. El motor es `riff` (core, puro y
 * determinista por semilla); aquí solo viven las opciones y los botones.
 */

import { useRef, useState } from 'react';
import { SCALES, keyRootName, riff, tr, type Note, type RiffCharacter } from '@orbit/core';
import { PopupButton } from '../../kit';
import { useLayer } from '../../kit/overlay/useLayer';
import { IconClose } from '../../icons';

/** Densidades ofrecidas (notas por compás). */
const DENSITIES = [1, 2, 3, 4, 6, 8, 12, 16];

const CHARACTERS: { id: RiffCharacter; label: string; hint: string }[] = [
  {
    id: 'sostenido',
    label: tr('Sostenido', 'Sustained'),
    hint: tr('Notas ligadas llenando la rejilla', 'Tied notes filling the grid'),
  },
  {
    id: 'sincopado',
    label: tr('Sincopado', 'Syncopated'),
    hint: tr('Pie de compás y el resto a contratiempo', 'Downbeat, then the rest on the offbeat'),
  },
  { id: 'puntillo', label: tr('Puntillo', 'Dotted'), hint: tr('Parejas larga-corta (3:1)', 'Long-short pairs (3:1)') },
];

/** Semilla nueva: el azar solo elige el número, el riff sale de él. */
const rollSeed = () => (Math.random() * 0xffffffff) >>> 0;

export interface RiffDialogProps {
  /** Tónica activa de la toolbar (semitonos 0..11). */
  root: number;
  /** Nombre de la escala activa (clave de SCALES). */
  scaleName: string;
  /** Pulsos por compás del proyecto. */
  beatsPerBar: number;
  /** Compases que dura el patrón ahora (valor de partida). */
  patternBars: number;
  /** Genera en el canal y patrón activos, en un solo undo. */
  onGenerate: (notes: Note[], replace: boolean) => void;
  onClose: () => void;
}

export function RiffDialog({
  root,
  scaleName,
  beatsPerBar,
  patternBars,
  onGenerate,
  onClose,
}: RiffDialogProps) {
  const [seed, setSeed] = useState(rollSeed);
  const [density, setDensity] = useState(4);
  const [bars, setBars] = useState(Math.min(8, Math.max(1, patternBars)));
  const [octaveLow, setOctaveLow] = useState(4);
  const [octaves, setOctaves] = useState(2);
  const [character, setCharacter] = useState<RiffCharacter>('sostenido');
  const [replace, setReplace] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useLayer(box, 'panel', onClose);

  const generate = (withSeed: number) => {
    setSeed(withSeed);
    onGenerate(
      riff({
        seed: withSeed,
        root,
        scale: SCALES[scaleName] ?? SCALES['Menor natural']!,
        bars,
        beatsPerBar,
        density,
        octaveLow,
        octaves,
        character,
      }),
      replace,
    );
  };

  return (
    <div ref={box} className="pr-riff" onPointerDown={(e) => e.stopPropagation()}>
      <div className="pr-riff-head">
        <span className="pr-riff-title">{tr('Máquina de riffs', 'Riff machine')}</span>
        <button className="tbtn" onClick={onClose} title={tr('Cerrar (Esc)', 'Close (Esc)')}>
          <IconClose className="glyph" size={12} />
        </button>
      </div>

      <p className="pr-riff-scale">
        {tr(
          `Sobre la escala de la toolbar: ${keyRootName(root)} ${scaleName.toLowerCase()}`,
          `On the toolbar scale: ${keyRootName(root)} ${scaleName.toLowerCase()}`,
        )}
      </p>

      <div className="pr-riff-grid">
        <label className="pr-field">
          {tr('Densidad', 'Density')}
          <PopupButton
            label={tr('Densidad', 'Density')}
            size="sm"
            wide
            classic=""
            value={density}
            options={DENSITIES.map((d) => ({ value: d, label: tr(`${d}/compás`, `${d}/bar`) }))}
            onChange={setDensity}
          />
        </label>
        <label className="pr-field">
          {tr('Compases', 'Bars')}
          <PopupButton
            label={tr('Compases', 'Bars')}
            size="sm"
            wide
            classic=""
            value={bars}
            options={[1, 2, 3, 4, 6, 8, 12, 16].map((b) => ({ value: b, label: String(b) }))}
            onChange={setBars}
          />
        </label>
        <label
          className="pr-field"
          title={tr('Octava más grave del riff (convención FL: C5 = 60)', 'Lowest octave of the riff (FL convention: C5 = 60)')}
        >
          {tr('Octava', 'Octave')}
          <PopupButton
            label={tr('Octava', 'Octave')}
            size="sm"
            wide
            classic=""
            value={octaveLow}
            options={[1, 2, 3, 4, 5, 6, 7].map((o) => ({ value: o, label: `C${o}` }))}
            onChange={setOctaveLow}
          />
        </label>
        <label className="pr-field" title={tr('Cuántas octavas puede recorrer el motivo', 'How many octaves the motif can span')}>
          {tr('Rango', 'Range')}
          <PopupButton
            label={tr('Rango', 'Range')}
            size="sm"
            wide
            classic=""
            value={octaves}
            options={[1, 2, 3, 4].map((o) => ({ value: o, label: `${o} 8va` }))}
            onChange={setOctaves}
          />
        </label>
        <label
          className="pr-field pr-riff-wide"
          title={CHARACTERS.find((c) => c.id === character)?.hint}
        >
          {tr('Carácter', 'Character')}
          <PopupButton
            label={tr('Carácter', 'Character')}
            size="sm"
            wide
            classic=""
            value={character}
            options={CHARACTERS.map((c) => ({ value: c.id, label: c.label }))}
            onChange={setCharacter}
          />
        </label>
        <label
          className="pr-field pr-riff-wide"
          title={tr('La misma semilla da siempre el mismo riff', 'The same seed always gives the same riff')}
        >
          {tr('Semilla', 'Seed')}
          <input
            type="number"
            value={seed}
            min={0}
            onChange={(e) => setSeed(Math.max(0, Number(e.target.value) >>> 0))}
          />
        </label>
      </div>

      <label
        className="pr-riff-check"
        title={tr('Borra las notas del canal antes de generar', 'Clears the channel’s notes before generating')}
      >
        <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        {tr('Reemplazar lo que hay', 'Replace what’s there')}
      </label>

      <div className="pr-riff-actions">
        <button
          className="tbtn"
          onClick={() => generate(seed)}
          title={tr('Generar con esta semilla', 'Generate with this seed')}
        >
          {tr('Generar', 'Generate')}
        </button>
        <button
          className="tbtn active"
          onClick={() => generate(rollSeed())}
          title={tr('Semilla nueva y a generar otra vez', 'New seed and generate again')}
        >
          {tr('Otro riff', 'Another riff')}
        </button>
      </div>
    </div>
  );
}
