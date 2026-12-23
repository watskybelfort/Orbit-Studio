/**
 * Arpegiador del Piano Roll (paridad con el diálogo de FL).
 *
 * Sustituye al botón "Arp" de una sola pasada, que siempre hacía lo mismo
 * (subir, al paso del snap): con las notas ya escritas, separar un acorde para
 * que suene distinto era todo o nada. Aquí están el recorrido, el paso, el
 * gate, las octavas y las rampas, y CADA cambio se oye al momento sobre las
 * notas de verdad — no hay que aceptar para saber cómo suena.
 *
 * El motor es `arpeggiate` (core, puro); aquí solo viven los controles.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatPan, formatPercent, formatTimes, formatUnit, tr } from '@orbit/core';
import type { ArpLevels, ArpMode, ArpeggiateOptions } from '@orbit/core';
import { useLayer } from '../../kit/overlay/useLayer';
import { Knob } from '../../widgets/Knob';

const MODES: { id: ArpMode; label: string; hint: string }[] = [
  { id: 'up', label: tr('Arriba', 'Up'), hint: tr('De la nota grave a la aguda', 'From the lowest note to the highest') },
  { id: 'down', label: tr('Abajo', 'Down'), hint: tr('De la aguda a la grave', 'From the highest note to the lowest') },
  {
    id: 'updown',
    label: tr('Arriba y abajo', 'Up & down'),
    hint: tr('Sube y baja sin repetir los extremos', 'Goes up and down without repeating the ends'),
  },
  {
    id: 'downup',
    label: tr('Abajo y arriba', 'Down & up'),
    hint: tr('Baja y sube sin repetir los extremos', 'Goes down and up without repeating the ends'),
  },
  {
    id: 'alternate',
    label: tr('Alterna', 'Alternate'),
    hint: tr(
      'Salta de un extremo al otro hacia el centro: grave, aguda, 2ª grave…',
      'Jumps from one end to the other toward the middle: low, high, 2nd low…',
    ),
  },
  {
    id: 'random',
    label: tr('Aleatorio', 'Random'),
    hint: tr('Orden al azar (la semilla lo hace repetible)', 'Random order (the seed makes it repeatable)'),
  },
  {
    id: 'chord',
    label: tr('Acorde', 'Chord'),
    hint: tr('No arpegia: repite el acorde entero en cada paso', 'No arpeggio: repeats the whole chord on every step'),
  },
];

/** Paso base. `null` = el que marque el snap de la toolbar. */
const STEPS: { label: string; beats: number | null }[] = [
  { label: tr('Rejilla', 'Grid'), beats: null },
  { label: '1 beat', beats: 1 },
  { label: '1/2', beats: 0.5 },
  { label: '1/3', beats: 1 / 3 },
  { label: '1/4', beats: 0.25 },
  { label: '1/6', beats: 1 / 6 },
  { label: '1/8', beats: 0.125 },
  { label: '1/16', beats: 0.0625 },
];

export interface ArpSettings {
  mode: ArpMode;
  stepIdx: number;
  timeMul: number;
  octaves: number;
  octaveMode: 'normal' | 'reverse';
  gate: number;
  group: boolean;
  levels: Required<ArpLevels>;
  seed: number;
}

export const ARP_DEFAULTS: ArpSettings = {
  mode: 'up',
  stepIdx: 0,
  timeMul: 1,
  octaves: 1,
  octaveMode: 'normal',
  gate: 1,
  group: false,
  levels: { pitch: 0, velocity: 0, pan: 0 },
  seed: 1,
};

/** Traduce los ajustes del panel a las opciones del motor. */
export function arpOptionsOf(s: ArpSettings, gridStep: number): ArpeggiateOptions {
  return {
    rate: STEPS[s.stepIdx]?.beats ?? gridStep,
    mode: s.mode,
    octaves: s.octaves,
    octaveMode: s.octaveMode,
    timeMul: s.timeMul,
    gate: s.gate,
    group: s.group,
    levels: s.levels,
    seed: s.seed,
  };
}

export interface ArpDialogProps {
  /** Paso de la rejilla activa (para la opción "Rejilla"). */
  gridStep: number;
  /** Cuántas notas se van a arpegiar (0 = no hay nada que hacer). */
  targetCount: number;
  /** Se llama en CADA cambio: aplica el arpegio sobre las notas de verdad. */
  onPreview: (opts: ArpeggiateOptions) => void;
  /** Deja lo previsualizado y cierra. */
  onAccept: () => void;
  /** Devuelve las notas a como estaban y cierra. */
  onCancel: () => void;
}

export function ArpDialog({
  gridStep,
  targetCount,
  onPreview,
  onAccept,
  onCancel,
}: ArpDialogProps) {
  const [settings, setSettings] = useState<ArpSettings>(ARP_DEFAULTS);
  /** El primer render ya previsualiza: el panel nunca se ve "sin efecto". */
  const first = useRef(true);
  const box = useRef<HTMLDivElement>(null);
  useLayer(box, 'panel', onCancel);

  const preview = useCallback(
    (next: ArpSettings) => {
      setSettings(next);
      onPreview(arpOptionsOf(next, gridStep));
    },
    [onPreview, gridStep],
  );

  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    onPreview(arpOptionsOf(ARP_DEFAULTS, gridStep));
    // Solo al montar: las previsualizaciones siguientes las dispara el usuario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patch = (part: Partial<ArpSettings>) => preview({ ...settings, ...part });
  const level = (part: Partial<Required<ArpLevels>>) =>
    preview({ ...settings, levels: { ...settings.levels, ...part } });

  const modeHint = MODES.find((m) => m.id === settings.mode)?.hint;

  return (
    <div ref={box} className="pr-arp" onPointerDown={(e) => e.stopPropagation()}>
      <div className="pr-riff-head">
        <span className="pr-riff-title">{tr('Arpegiador', 'Arpeggiator')}</span>
        <button
          className="tbtn"
          onClick={onCancel}
          title={tr('Cancelar y dejarlo como estaba (Esc)', 'Cancel and leave it as it was (Esc)')}
        >
          ✕
        </button>
      </div>

      <p className="pr-riff-scale">
        {targetCount === 0
          ? tr('No hay notas que arpegiar.', 'No notes to arpeggiate.')
          : tr(
              `Sobre ${targetCount} nota(s) · se oye al momento, sin aceptar`,
              `On ${targetCount} note(s) · you hear it right away, before accepting`,
            )}
      </p>

      <div className="pr-arp-rows">
        <label className="pr-field pr-arp-wide" title={modeHint}>
          {tr('Patrón', 'Pattern')}
          <select
            value={settings.mode}
            onChange={(e) => patch({ mode: e.target.value as ArpMode })}
          >
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        <label className="pr-field" title={tr('Cada cuánto cae una nota del arpegio', 'How often an arpeggio note lands')}>
          {tr('Paso', 'Step')}
          <select value={settings.stepIdx} onChange={(e) => patch({ stepIdx: Number(e.target.value) })}>
            {STEPS.map((s, i) => (
              <option key={s.label} value={i}>
                {s.label}
              </option>
            ))}
          </select>
        </label>

        <label
          className="pr-field"
          title={tr('Octavas que recorre el ciclo por encima del acorde', 'Octaves the cycle covers above the chord')}
        >
          {tr('Rango', 'Range')}
          <select value={settings.octaves} onChange={(e) => patch({ octaves: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((o) => (
              <option key={o} value={o}>
                {o} 8va
              </option>
            ))}
          </select>
          <select
            value={settings.octaveMode}
            title={tr(
              'Normal empieza abajo; invertido empieza por la octava de arriba',
              'Normal starts low; reversed starts from the top octave',
            )}
            onChange={(e) => patch({ octaveMode: e.target.value as 'normal' | 'reverse' })}
          >
            <option value="normal">{tr('Normal', 'Normal')}</option>
            <option value="reverse">{tr('Invertido', 'Reversed')}</option>
          </select>
        </label>
      </div>

      <div className="pr-arp-knobs">
        <Knob
          value={settings.timeMul}
          min={0.25}
          max={4}
          defaultValue={1}
          neutral={1}
          curve="exp"
          label={tr('Tiempo', 'Time mul')}
          tip={tr('Tiempo (Time mul)', 'Time multiplier')}
          size={34}
          format={formatTimes}
          onChange={(v) => patch({ timeMul: v })}
        />
        <Knob
          value={settings.gate}
          min={0.05}
          max={2}
          defaultValue={1}
          neutral={1}
          label="Gate"
          size={34}
          format={formatPercent}
          onChange={(v) => patch({ gate: v })}
        />
      </div>

      {/* Los "Levels" de FL, con los que existen de verdad en una nota de
          Orbit. REL y los MOD X/Y no salen: aquí no hay esos parámetros por
          nota y una perilla que no hace nada es peor que no tenerla. */}
      <div className="pr-arp-levels">
        <span className="pr-arp-legend">{tr('Niveles', 'Levels')}</span>
        <div className="pr-arp-knobs">
          <Knob
            value={settings.levels.pan}
            min={-1}
            max={1}
            defaultValue={0}
            label="Pan"
            size={30}
            format={formatPan}
            onChange={(v) => level({ pan: v })}
          />
          <Knob
            value={settings.levels.velocity}
            min={-0.8}
            max={0.8}
            defaultValue={0}
            label={tr('Fuerza', 'Velocity')}
            size={30}
            format={(v) => formatPercent(v, { signed: true })}
            onChange={(v) => level({ velocity: v })}
          />
          <Knob
            value={settings.levels.pitch}
            min={-24}
            max={24}
            step={1}
            defaultValue={0}
            label={tr('Tono', 'Pitch')}
            size={30}
            format={(v) => formatUnit(v, 'st', 0, { signed: true })}
            onChange={(v) => level({ pitch: v })}
          />
        </div>
      </div>

      <label
        className="pr-riff-check"
        title={tr(
          'Trata TODAS las notas como un solo acorde aunque estén separadas: el arpegio no se corta entre ellas',
          'Treats ALL notes as one chord even if they are apart: the arpeggio doesn’t break between them',
        )}
      >
        <input
          type="checkbox"
          checked={settings.group}
          onChange={(e) => patch({ group: e.target.checked })}
        />
        {tr('Agrupar las notas', 'Group the notes')}
      </label>

      {settings.mode === 'random' && (
        <button
          className="tbtn"
          onClick={() => patch({ seed: (Math.random() * 0xffffffff) >>> 0 })}
          title={tr('Otro orden al azar (la semilla lo hace repetible)', 'Another random order (the seed makes it repeatable)')}
        >
          {tr('Otra tirada', 'Reroll')}
        </button>
      )}

      <div className="pr-riff-actions">
        <button
          className="tbtn"
          onClick={() => preview(ARP_DEFAULTS)}
          title={tr('Volver a los valores de fábrica', 'Back to factory defaults')}
        >
          {tr('Restablecer', 'Reset')}
        </button>
        <button className="tbtn" onClick={onCancel} title={tr('Dejar las notas como estaban', 'Leave the notes as they were')}>
          {tr('Cancelar', 'Cancel')}
        </button>
        <button className="tbtn active" onClick={onAccept} title={tr('Quedarse con el arpegio', 'Keep the arpeggio')}>
          {tr('Aceptar', 'Accept')}
        </button>
      </div>
    </div>
  );
}
