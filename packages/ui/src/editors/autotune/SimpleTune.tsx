/**
 * La vista SIMPLE del Autotune: el mismo efecto que Avanzada, para quien solo
 * quiere cantar. De arriba abajo, en el orden en que se piensa: ¿está puesto?,
 * ¿qué nota hago?, ¿cómo quiero sonar?, ¿cuánto?, ¿en qué tonalidad?, ¿qué voz
 * tengo?, y qué hacer si suena raro.
 *
 * La usan el panel del Autotune y «Escucharme en vivo»: es UNA. Aquí solo hay
 * dibujo; qué comando sale de cada gesto y qué frase toca vive en
 * `simple-model.ts` y se prueba en `test/autotune-simple.test.ts`.
 */

import { useEffect, useId, useState, type ReactNode } from 'react';
import { matchAutotunePreset, midiNoteName, tr, type Command, type EffectSlot } from '@orbit/core';
import { useUiStyle } from '../../kit/use-ui-style';
import { PopupButton, Slider } from '../../kit';
import { rememberVoiceRange } from '../../monitor/auto-tune-prefs';
import { store } from '../../state/app';
import { readBeatKey } from '../../state/flow-tune';
import { toast } from '../../state/toasts';
import { useInputMonitorStore } from '../../state/input-monitor';
import { useProject } from '../../state/useProject';
import { fullParams, paramCommand, paramValue, type SlotAddress } from './autotune-actions';
import { tunerKey } from './live-clock';
import { useLiveValue } from './live-value';
import {
  CLEAR_EXTRAS_LABEL,
  KEY_LABEL,
  SIMPLE_STYLES,
  SOFTER_STRENGTH,
  STRENGTH_LABEL,
  VOICE_TYPES,
  advancedExtras,
  clearExtrasCommand,
  enabledCommand,
  fixes,
  keyOptionCommand,
  keyOptions,
  keyStatus,
  matchKeyCommand,
  noteAllowed,
  strengthCommand,
  strengthMergeKey,
  strengthOf,
  strengthText,
  styleCommand,
  sungNote,
  sungNoteText,
  type FixId,
} from './simple-model';
import { startTuneWatch, tuneHistory } from './tune-feed';
import './autotune-simple.css';

function run(command: Command | null, label: string, mergeKey?: string): void {
  if (command) store.dispatch(command, mergeKey ? { label, mergeKey } : { label });
}

/** `aside`: lo que quien la usa quiera poner junto al interruptor. Sin `power`, no hay: ya lo lleva quien la enmarca. */
export function SimpleTune({ addr, slot, aside, power = true }: { addr: SlotAddress; slot: EffectSlot; aside?: ReactNode; power?: boolean }) {
  const project = useProject();
  const strengthId = useId();
  const keyId = useId();
  const classic = useUiStyle() === 'classic';
  const [reading, setReading] = useState(false);

  // Se vigila ESTE Autotune mientras la vista está a la vista.
  useEffect(() => startTuneWatch(slot.id), [slot.id]);

  const style = matchAutotunePreset(fullParams(slot))?.id ?? null;
  const strength = strengthOf(slot);
  const key = keyStatus(project, slot);
  const keys = keyOptions(project, slot);
  const range = Math.round(paramValue(slot, 'range'));
  const extras = advancedExtras(slot);
  const setStrength = (value: number): void => run(strengthCommand(addr, value), STRENGTH_LABEL, strengthMergeKey(addr));

  const readKey = async (): Promise<void> => {
    setReading(true);
    try {
      const { key: found } = await readBeatKey();
      if (!found) toast({ text: tr('No se pudo leer la tonalidad del beat. Elígela a mano en la lista.', 'Could not read the key from the beat. Pick it from the list.'), kind: 'warning' });
      // Con la tonalidad ya en el tema, este Autotune va con ella: por eso se leyó.
      run(matchKeyCommand(addr, store.project, slot), KEY_LABEL);
    } catch (err) {
      toast({ text: tr('No se pudo leer la tonalidad del beat.', 'Could not read the key from the beat.'), kind: 'error' });
      console.warn('[orbit] leer la tonalidad del beat:', err);
    } finally {
      setReading(false);
    }
  };

  const fix: Record<FixId, () => void> = {
    'match-key': () => run(matchKeyCommand(addr, store.project, slot), KEY_LABEL),
    'read-key': () => void readKey(),
    'direct-mode': () => run(paramCommand(addr, 'mode', 1), tr('Orbit Tune: modo rápido', 'Orbit Tune: fast mode')),
    softer: () => run(strengthCommand(addr, SOFTER_STRENGTH), STRENGTH_LABEL),
    voice: () => undefined,
  };

  return (
    <div className={`ats ${slot.enabled ? '' : 'is-off'}`}>
      {power && (
        <div className="ats-top">
          <label className="ats-power">
            <input
              type="checkbox"
              role="switch"
              checked={slot.enabled}
              onChange={(e) => run(enabledCommand(addr, e.target.checked), e.target.checked ? tr('Encender el Orbit Tune', 'Turn Orbit Tune on') : tr('Apagar el Orbit Tune', 'Turn Orbit Tune off'))}
            />
            <span className="ats-power-track" aria-hidden="true" />
            <span>{slot.enabled ? tr('Orbit Tune encendido', 'Orbit Tune on') : tr('Orbit Tune apagado', 'Orbit Tune off')}</span>
          </label>
          {aside}
        </div>
      )}

      <SungNoteView slot={slot} />

      <fieldset className="ats-block">
        <legend className="ats-label">{tr('¿Cómo quieres sonar?', 'How do you want to sound?')}</legend>
        <div className="ats-seg">
          {SIMPLE_STYLES.map((s) => (
            <button
              key={s.presetId}
              type="button"
              className={`ats-opt ${style === s.presetId ? 'is-on' : ''}`}
              aria-pressed={style === s.presetId}
              title={s.hint}
              onClick={() => run(styleCommand(addr, slot, s.presetId), `Orbit Tune: ${s.label}`)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <p className="ats-help">
          {SIMPLE_STYLES.find((s) => s.presetId === style)?.hint ??
            tr('Un estilo es un punto de partida. Ahora mismo llevas un ajuste propio.', 'A style is a starting point. Right now you have a custom setting.')}
        </p>
      </fieldset>

      <div className="ats-block">
        <div className="ats-row">
          <label className="ats-label" htmlFor={strengthId}>
            {tr('Fuerza', 'Strength')}
          </label>
          {classic && (
            <output className="ats-value" htmlFor={strengthId}>
              {strength.exact ? strength.value : `≈ ${strength.value}`}
            </output>
          )}
        </div>
        <Slider
          id={strengthId}
          label={tr('Fuerza', 'Strength')}
          min={0}
          max={100}
          step={1}
          value={strength.value}
          format={(v) => (strength.exact || v !== strength.value ? String(v) : `≈ ${v}`)}
          describedBy={`${strengthId}-que`}
          onChange={setStrength}
          classic={{ input: 'ats-range' }}
        />
        <div className="ats-ends" aria-hidden="true">
          <span>{tr('Natural', 'Natural')}</span>
          <span>Robot</span>
        </div>
        <p id={`${strengthId}-que`} className="ats-help">
          {strength.exact
            ? strengthText(strength.value)
            : tr(
                'Los ajustes se tocaron en Avanzada y se respetan. Si mueves la fuerza, ella pasa a mandar.',
                'The settings were changed in Advanced and are kept. If you move the strength, it takes over.',
              )}
        </p>
      </div>

      <div className="ats-block">
        <label className="ats-label" htmlFor={keyId}>
          {tr('Tonalidad', 'Key')}
        </label>
        <div className="ats-row">
          <PopupButton
            id={keyId}
            label={tr('Tonalidad', 'Key')}
            search={tr('Buscar tonalidad', 'Search keys')}
            wide
            classic="ats-select"
            value={keys.value}
            options={keys.options}
            onChange={(key) => run(keyOptionCommand(addr, project, slot, key), KEY_LABEL)}
          />
          {key.songLabel === null ? (
            <button type="button" className="ats-btn" disabled={reading} aria-busy={reading} onClick={() => void readKey()}>
              {reading ? tr('Leyendo…', 'Reading…') : tr('Leerla del beat', 'Read it from the beat')}
            </button>
          ) : (
            !key.matches && (
              <button type="button" className="ats-btn is-warn" onClick={fix['match-key']}>
                {tr('Igualar al tema', 'Match the song')}
              </button>
            )
          )}
        </div>
        <p className={`ats-help ${key.songLabel !== null && !key.matches ? 'is-warn' : ''}`}>
          {key.songLabel === null
            ? tr('El tema aún no tiene tonalidad.', 'The song has no key yet.')
            : key.matches
              ? tr('Son las notas permitidas. Va con el tema: si lo cambias, te sigue.', 'These are the allowed notes. It goes with the song: change it and this follows.')
              : key.customNotes
                ? tr(`Hay notas elegidas a mano en Avanzada; el tema está en ${key.songLabel}.`, `Notes were hand-picked in Advanced; the song is in ${key.songLabel}.`)
                : tr(`Ojo: el tema está en ${key.songLabel}.`, `Careful: the song is in ${key.songLabel}.`)}
        </p>
      </div>

      <fieldset className="ats-block">
        <legend className="ats-label">{tr('Tu voz', 'Your voice')}</legend>
        <div className="ats-seg">
          {VOICE_TYPES.map((v) => (
            <button
              key={v.range}
              type="button"
              className={`ats-opt ${range === v.range ? 'is-on' : ''}`}
              aria-pressed={range === v.range}
              title={v.hint}
              onClick={() => {
                rememberVoiceRange(v.range);
                if (range !== v.range) run(paramCommand(addr, 'range', v.range), tr('Orbit Tune: tipo de voz', 'Orbit Tune: voice type'));
              }}
            >
              {v.label}
            </button>
          ))}
        </div>
        <p className="ats-help">{tr('Le dice dónde buscar tu nota. Si duda entre octavas, cámbialo.', 'Tells it where to look for your note. If it jumps octaves, change it.')}</p>
      </fieldset>

      {extras.length > 0 && (
        <div className="ats-extras" role="note">
          <span>
            {tr('También puesto en Avanzada: ', 'Also set in Advanced: ')}
            {extras.join(', ')}.
          </span>
          <button type="button" className="ats-btn" onClick={() => run(clearExtrasCommand(addr, slot), CLEAR_EXTRAS_LABEL)}>
            {tr('Quitarlo', 'Clear')}
          </button>
        </div>
      )}

      <details className="ats-odd">
        <summary>{tr('¿Suena raro?', 'Does it sound odd?')}</summary>
        <ul>
          {fixes(project, slot).map((f) => (
            <li key={f.id}>
              <span>{f.text}</span>
              {f.action && (
                <button type="button" className="ats-btn" disabled={f.id === 'read-key' && reading} onClick={fix[f.id]}>
                  {f.action}
                </button>
              )}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** «Cantas Fa# → va a Sol», grande, con la aguja de cuánto te separas. */
function SungNoteView({ slot }: { slot: EffectSlot }) {
  const off = !slot.enabled;
  const monitor = useInputMonitorStore((s) => s.monitor);
  const at = useLiveValue(
    (now) => tunerKey(tuneHistory, now),
    () => tunerKey(tuneHistory, performance.now()),
  );
  const note = off ? null : sungNote(at === null ? null : tuneHistory.lastVoiced(at), paramValue(slot, 'transpose'), (midi) => noteAllowed(slot, midi));
  const lean = note ? Math.max(-1, Math.min(1, note.cents / 100)) : 0;
  return (
    <div className={`ats-live ${note ? `is-${note.state}` : 'is-idle'}`}>
      <div className="ats-notes">
        <span className="ats-note">
          <small>{tr('Cantas', 'You sing')}</small>
          <strong>{note ? midiNoteName(note.sungMidi) : '—'}</strong>
        </span>
        <span className="ats-arrow" aria-hidden="true">
          →
        </span>
        <span className="ats-note is-target">
          <small>{tr('Sale', 'Comes out')}</small>
          <strong>{note ? midiNoteName(note.targetMidi) : '—'}</strong>
        </span>
      </div>
      <div className="ats-lean" aria-hidden="true">
        <span className="ats-lean-dot" style={{ transform: `translateX(${lean * 50}cqw)` }} />
      </div>
      <p className="ats-help">
        {off
          ? tr('Apagado: tu voz pasa tal cual.', 'Off: your voice goes through as is.')
          : !note && !monitor
            ? tr('Enciende «Escucharme» o dale al Play y verás aquí la nota.', 'Turn on “Monitor me” or hit Play to see the note here.')
            : sungNoteText(note)}
      </p>
    </div>
  );
}
