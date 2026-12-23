/**
 * Panel Compositor: beats enteros, cada parte por separado, desde dentro de
 * Orbit.
 *
 * Es una ventana interna y no un modal a propósito: se compone, se le da a
 * play, se escucha y se vuelve a pedir otra melodía sin cerrar nada. El
 * panel solo dibuja y recoge gestos; las reglas del formulario viven en
 * `composer-form.ts` y el trabajo (medir, guardar, despachar) en
 * `state/composer.ts`, que es el mismo camino que usa el MCP.
 */

import { useEffect, useState, type DragEvent } from 'react';
import { KEY_ROOT_NAMES, SCALES, tr, trCount, scaleLabel, spanishKeyName, formatPercent } from '@orbit/core';
import {
  COMPOSER_GENRES,
  COMPOSER_MOODS,
  COMPOSER_ROLES,
  GENRE_PRESETS,
  genreVariants,
  guessGenre,
  songContext,
} from '@orbit/sound-library';
import { PopupButton, Slider } from '../kit';
import {
  clearReference,
  composeIntoProject,
  deleteProfile,
  loadComposer,
  recomposeLast,
  resolveNotice,
  setReferenceFile,
  trainFromFiles,
  trainFromFolder,
  updateForm,
  useComposerStore,
} from '../state/composer';
import { useLastBeat } from '../state/last-beat';
import { askName } from '../shell/name-dialog';
import { useProject } from '../state/useProject';
import {
  bpmHint,
  composeNotices,
  formParts,
  genreDescription,
  keyHints,
  moodText,
  partName,
  rollSeed,
  toComposeOptions,
  toggledRoles,
} from './composer-form';
import './composer.css';

export function ComposerPanel() {
  const form = useComposerStore((s) => s.form);
  const profiles = useComposerStore((s) => s.profiles);
  const reference = useComposerStore((s) => s.reference);
  const training = useComposerStore((s) => s.training);
  const busy = useComposerStore((s) => s.busy);
  const status = useComposerStore((s) => s.status);
  const error = useComposerStore((s) => s.error);
  const last = useLastBeat((s) => s.beat);
  const [newSound, setNewSound] = useState(false);
  const [dropTarget, setDropTarget] = useState<'train' | 'reference' | null>(null);
  // Tempo, tonalidad y si ya suena algo: «Auto» los respeta y el pie dice lo
  // que no coincide antes de pulsar, con su salida (C-08, V24-03).
  const project = useProject();
  const ctx = songContext(project, last?.composedTempo);
  const notices = composeNotices(form, ctx, reference !== null);
  const auto = keyHints(form, ctx, reference !== null);

  useEffect(() => {
    void loadComposer();
  }, []);

  const variants = genreVariants(form.genre);
  const profile = profiles.find((p) => p.id === form.profileId) ?? null;
  const working = busy || training !== null;
  const melody = last?.plan.parts.find((p) => p.role === 'melody');
  const parts = formParts(form);

  const compose = (seed = form.seed) => {
    if (seed !== form.seed) updateForm({ seed });
    const options = toComposeOptions({ ...form, seed }, profiles, reference, ctx);
    composeIntoProject(options, form.placement);
  };

  const askProfileName = () =>
    askName({
      title: tr('Entrenar estilo', 'Train style'),
      label: tr('Nombre del perfil', 'Profile name'),
      initial: tr('Mis beats', 'My beats'),
      confirmLabel: tr('Entrenar', 'Train'),
    });

  const onTrainFolder = async () => {
    const name = await askProfileName();
    if (name !== null) await trainFromFolder(name);
  };

  // El drop lee los archivos ANTES de cualquier await: `dataTransfer` se
  // vacía en cuanto el manejador cede el turno.
  const onDrop = (zone: 'train' | 'reference') => (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDropTarget(null);
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    if (zone === 'reference') {
      void setReferenceFile(files[0]!);
      return;
    }
    void askProfileName().then((name) => {
      if (name !== null) void trainFromFiles(files, name, null);
    });
  };

  const dragProps = (zone: 'train' | 'reference') => ({
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDropTarget(zone);
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: onDrop(zone),
  });

  const ref = reference?.tracks[0];

  return (
    <div className="composer-panel">
      <div className="cmp-scroll">
        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Género', 'Genre')}</h3>
          <div className="cmp-genres" role="radiogroup" aria-label={tr('Género', 'Genre')}>
            {COMPOSER_GENRES.map((g) => (
              <button
                key={g}
                role="radio"
                aria-checked={form.genre === g}
                className={`cmp-chip${form.genre === g ? ' selected' : ''}`}
                onClick={() => updateForm({ genre: g, variant: null })}
              >
                {GENRE_PRESETS[g].name}
              </button>
            ))}
          </div>
          {variants.length > 0 && (
            <div className="cmp-genres" role="radiogroup" aria-label={tr('Variante', 'Variant')}>
              <button
                role="radio"
                aria-checked={form.variant === null}
                className={`cmp-chip${form.variant === null ? ' selected' : ''}`}
                onClick={() => updateForm({ variant: null })}
              >
                {GENRE_PRESETS[form.genre].variantName ?? tr('Clásico', 'Classic')}
              </button>
              {variants.map((v) => (
                <button
                  key={v.id}
                  role="radio"
                  aria-checked={form.variant === v.id}
                  className={`cmp-chip${form.variant === v.id ? ' selected' : ''}`}
                  onClick={() => updateForm({ variant: v.id })}
                >
                  {v.name}
                </button>
              ))}
            </div>
          )}
          <p className="cmp-note">{genreDescription(form, ctx, reference !== null)}</p>
        </section>

        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Carácter', 'Mood')}</h3>
          <div className="cmp-genres" role="radiogroup" aria-label={tr('Carácter', 'Mood')}>
            {COMPOSER_MOODS.map((m) => (
              <button
                key={m}
                role="radio"
                aria-checked={form.mood === m}
                className={`cmp-chip${form.mood === m ? ' selected' : ''}`}
                onClick={() => updateForm({ mood: m })}
              >
                {moodText(m).name}
              </button>
            ))}
          </div>
          <p className="cmp-note">{moodText(form.mood).note}</p>
        </section>

        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Tu estilo', 'Your style')}</h3>
          <div className="cmp-row">
            <label className="cmp-label" htmlFor="cmp-profile">{tr('Perfil', 'Profile')}</label>
            <PopupButton
              id="cmp-profile"
              label={tr('Perfil', 'Profile')}
              search={tr('Buscar perfil', 'Search profiles')}
              wide
              classic="cmp-select"
              value={form.profileId ?? ''}
              options={[
                { value: '', label: tr('Solo el género', 'Genre only') },
                ...profiles.map((p) => ({ value: p.id, label: `${p.name} · ${trCount(p.tracks.length, 'pista', 'pistas', 'track', 'tracks')}` })),
              ]}
              onChange={(id) => updateForm({ profileId: id || null })}
            />
            {profile && (
              <button className="cmp-btn subtle" title={tr('Borrar este perfil', 'Delete this profile')} onClick={() => void deleteProfile(profile.id)}>
                {tr('Borrar', 'Delete')}
              </button>
            )}
          </div>
          {(profile || reference) && (
            <div className="cmp-row">
              <label className="cmp-label" htmlFor="cmp-influence">{tr('Influencia', 'Influence')}</label>
              <Slider
                id="cmp-influence"
                label={tr('Influencia', 'Influence')}
                min={0}
                max={1}
                step={0.05}
                factory={0.5}
                value={form.influence}
                format={(v) => formatPercent(v)}
                onChange={(influence) => updateForm({ influence })}
                classic={{ input: 'cmp-range', after: <span className="cmp-value">{formatPercent(form.influence)}</span> }}
              />
            </div>
          )}
          <div className="cmp-row cmp-actions-left">
            <button className="cmp-btn" disabled={working} onClick={() => void onTrainFolder()}>
              {tr('Entrenar con una carpeta…', 'Train from a folder…')}
            </button>
            {profile && (
              <button
                className="cmp-btn"
                disabled={working}
                onClick={() => void trainFromFolderInto(profile.id)}
              >
                {tr(`Añadir pistas a «${profile.name}»…`, `Add tracks to “${profile.name}”…`)}
              </button>
            )}
          </div>
          <div className="cmp-drops">
            <div className={`cmp-drop${dropTarget === 'train' ? ' over' : ''}`} {...dragProps('train')}>
              {tr('Suelta aquí tus beats para entrenar un perfil', 'Drop your beats here to train a profile')}
            </div>
            <div className={`cmp-drop${dropTarget === 'reference' ? ' over' : ''}`} {...dragProps('reference')}>
              {ref ? (
                <span>
                  {tr('Referencia:', 'Reference:')} <strong>{ref.name}</strong>
                  {ref.bpm !== null ? ` · ${Math.round(ref.bpm)} BPM` : ''}
                  {ref.keyRoot !== null ? ` · ${spanishKeyName(ref.keyRoot, ref.keyMode === 'major' ? 'major' : 'minor')}` : ''}
                  {tr(
                    ` · suena a ${GENRE_PRESETS[guessGenre(ref)].name}`,
                    ` · sounds like ${GENRE_PRESETS[guessGenre(ref)].name}`,
                  )}
                  <button className="cmp-link" onClick={() => clearReference()}>
                    {tr('Quitar', 'Remove')}
                  </button>
                </span>
              ) : (
                tr('Suelta una pista para sacar beats con su temática', 'Drop a track to get beats with its vibe')
              )}
            </div>
          </div>
          {ref && guessGenre(ref) !== form.genre && (
            <button className="cmp-link" onClick={() => updateForm({ genre: guessGenre(ref), variant: null })}>
              {tr(
                `Usar el género que sugiere la referencia (${GENRE_PRESETS[guessGenre(ref)].name})`,
                `Use the genre the reference suggests (${GENRE_PRESETS[guessGenre(ref)].name})`,
              )}
            </button>
          )}
        </section>

        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Ajustes', 'Settings')}</h3>
          <div className="cmp-grid">
            <label className="cmp-label" htmlFor="cmp-key">{tr('Tonalidad', 'Key')}</label>
            <div className="cmp-pair">
              <PopupButton
                id="cmp-key"
                label={tr('Tonalidad', 'Key')}
                wide
                classic="cmp-select"
                value={form.keyRoot ?? -1}
                options={[{ value: -1, label: auto.root }, ...KEY_ROOT_NAMES.map((n, i) => ({ value: i, label: n }))]}
                onChange={(root) => updateForm({ keyRoot: root < 0 ? null : root })}
              />
              <PopupButton
                label={tr('Escala', 'Scale')}
                search={tr('Buscar escala', 'Search scales')}
                wide
                classic="cmp-select"
                value={form.scale ?? ''}
                options={[{ value: '', label: auto.scale }, ...Object.keys(SCALES).map((s) => ({ value: s, label: scaleLabel(s) }))]}
                onChange={(scale) => updateForm({ scale: scale || null })}
              />
            </div>

            <label className="cmp-label" htmlFor="cmp-bpm">Tempo</label>
            <input
              id="cmp-bpm"
              className="cmp-input"
              type="number"
              min={40}
              max={250}
              placeholder={`Auto · ${bpmHint(form.genre, form.variant, reference ? null : ctx)}`}
              value={form.bpm ?? ''}
              onChange={(e) => {
                const v = e.target.value === '' ? null : Number(e.target.value);
                updateForm({ bpm: v !== null && Number.isFinite(v) && v >= 40 && v <= 250 ? v : null });
              }}
            />

            <span className="cmp-label">{tr('Forma', 'Form')}</span>
            <div className="cmp-pair">
              <div className="cmp-seg">
                <button className={`cmp-seg-btn${form.shape === 'song' ? ' selected' : ''}`} onClick={() => updateForm({ shape: 'song' })}>
                  {tr('Tema completo', 'Full song')}
                </button>
                <button className={`cmp-seg-btn${form.shape === 'loop' ? ' selected' : ''}`} onClick={() => updateForm({ shape: 'loop' })}>
                  {tr('Bucle', 'Loop')}
                </button>
              </div>
              {form.shape === 'loop' && (
                <PopupButton
                  label={tr('Compases del bucle', 'Loop bars')}
                  classic="cmp-select"
                  value={form.loopBars}
                  options={[2, 4, 8, 16].map((n) => ({ value: n, label: trCount(n, 'compás', 'compases', 'bar', 'bars') }))}
                  onChange={(loopBars) => updateForm({ loopBars })}
                />
              )}
            </div>

            <label className="cmp-label" htmlFor="cmp-complexity">{tr('Densidad', 'Density')}</label>
            <div className="cmp-pair">
              <Slider
                id="cmp-complexity"
                label={tr('Densidad', 'Density')}
                min={0}
                max={1}
                step={0.05}
                factory={0.5}
                value={form.complexity}
                format={(v) => formatPercent(v)}
                onChange={(complexity) => updateForm({ complexity })}
                classic={{ input: 'cmp-range', after: <span className="cmp-value">{formatPercent(form.complexity)}</span> }}
              />
            </div>

            <label className="cmp-label" htmlFor="cmp-variation">{tr('Sonidos nuevos', 'New sounds')}</label>
            <div className="cmp-pair">
              <Slider
                id="cmp-variation"
                label={tr('Sonidos nuevos', 'New sounds')}
                min={0}
                max={1}
                step={0.05}
                factory={0.35}
                value={form.soundVariation}
                format={(v) => formatPercent(v)}
                onChange={(soundVariation) => updateForm({ soundVariation })}
                classic={{ input: 'cmp-range', after: <span className="cmp-value">{formatPercent(form.soundVariation)}</span> }}
              />
            </div>
          </div>
        </section>

        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Partes', 'Parts')}</h3>
          <div className="cmp-roles">
            {COMPOSER_ROLES.map((role) => {
              const off = parts.never.includes(role);
              return (
                <label
                  key={role}
                  className={`cmp-check${off ? ' off' : ''}`}
                  title={off ? tr('Con este género y esta forma no sale', 'Not available with this genre and shape') : undefined}
                >
                  <input
                    type="checkbox"
                    disabled={off}
                    checked={parts.roles.includes(role)}
                    onChange={() => updateForm({ roles: toggledRoles(form, role) })}
                  />
                  {partName(role)}
                </label>
              );
            })}
          </div>
          {parts.note && <p className="cmp-note">{parts.note}</p>}
        </section>

        {last && (
          <section className="cmp-block">
            <h3 className="cmp-heading">{tr('Cambiar una parte del último beat', 'Change one part of the last beat')}</h3>
            <div className="cmp-roles">
              {last.plan.parts.map((p) => (
                <button key={p.role} className="cmp-chip" disabled={working} onClick={() => recomposeLast(p.role, newSound)}>
                  {partName(p.role)}
                </button>
              ))}
            </div>
            <label className="cmp-check">
              <input type="checkbox" checked={newSound} onChange={(e) => setNewSound(e.target.checked)} />
              {tr('Con sonido nuevo', 'With a new sound')}
            </label>
            {melody?.idea && (
              <p className="cmp-note">
                {tr('Melodía:', 'Melody:')} {melody.idea}
              </p>
            )}
          </section>
        )}
      </div>

      {/* El pie no se va con el scroll: «Componer» siempre a la vista (C-02). */}
      <footer className="cmp-footer">
        <div className="cmp-row">
          <label className="cmp-label" htmlFor="cmp-seed">{tr('Semilla', 'Seed')}</label>
          <input
            id="cmp-seed"
            className="cmp-input cmp-seed"
            type="number"
            min={0}
            value={form.seed}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 0) updateForm({ seed: Math.floor(v) >>> 0 });
            }}
          />
          <button className="cmp-btn subtle" title={tr('Otra semilla', 'Another seed')} onClick={() => updateForm({ seed: rollSeed() })}>
            {tr('Dado', 'Dice')}
          </button>
        </div>
        {ctx.hasContent && (
          <div className="cmp-row">
            <span className="cmp-label">{tr('Dónde', 'Where')}</span>
            <div className="cmp-seg" role="radiogroup" aria-label={tr('Dónde montar el beat', 'Where to place the beat')}>
              <button
                role="radio"
                aria-checked={form.placement === 'append'}
                className={`cmp-seg-btn${form.placement === 'append' ? ' selected' : ''}`}
                title={tr('Detrás de lo que ya hay en el arreglo activo', 'After what is already in the active arrangement')}
                onClick={() => updateForm({ placement: 'append' })}
              >
                {tr('Añadir al proyecto', 'Add to the project')}
              </button>
              <button
                role="radio"
                aria-checked={form.placement === 'new-arrangement'}
                className={`cmp-seg-btn${form.placement === 'new-arrangement' ? ' selected' : ''}`}
                title={tr('En un arreglo nuevo: tu trabajo queda intacto en el suyo', 'In a new arrangement: your work stays untouched in its own')}
                onClick={() => updateForm({ placement: 'new-arrangement' })}
              >
                {tr('En un arreglo nuevo', 'In a new arrangement')}
              </button>
            </div>
          </div>
        )}
        {notices.map((n) => (
          <p key={n.text} className="cmp-notice" role="note">
            {n.text}
            {n.choices.map((c) => (
              <button key={c.label} className="cmp-link" onClick={() => resolveNotice(c)}>
                {c.label}
              </button>
            ))}
          </p>
        ))}
        <div className="cmp-row cmp-actions">
          {melody && (
            <button
              className="cmp-btn"
              disabled={working}
              title={tr('Otra melodía sobre el mismo beat: batería, bajo y acordes se quedan', 'Another melody over the same beat: drums, bass and chords stay')}
              onClick={() => recomposeLast('melody', newSound)}
            >
              {tr('Otra melodía', 'Another melody')}
            </button>
          )}
          <button className="cmp-btn" disabled={working} onClick={() => compose(rollSeed())}>
            {tr('Otro beat', 'Another beat')}
          </button>
          <button className="cmp-btn primary" disabled={working} onClick={() => compose()}>
            {tr('Componer', 'Compose')}
          </button>
        </div>
        {training && (
          <p className="cmp-status" role="status">
            {tr(
              `Aprendiendo ${training.done + 1} de ${training.total}: ${training.current}`,
              `Learning ${training.done + 1} of ${training.total}: ${training.current}`,
            )}
          </p>
        )}
        {!training && status && <p className="cmp-status" role="status">{status}</p>}
        {error && <p className="cmp-error" role="alert">{error}</p>}
      </footer>
    </div>
  );
}

/** «Añadir pistas a este perfil»: carpeta nueva, mismo perfil. */
function trainFromFolderInto(profileId: string): Promise<void> {
  const profile = useComposerStore.getState().profiles.find((p) => p.id === profileId);
  return trainFromFolder(profile?.name ?? tr('Mi estilo', 'My style'), profileId);
}
