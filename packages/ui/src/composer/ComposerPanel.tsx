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

import { Fragment, useEffect, useState, type DragEvent, type ReactNode } from 'react';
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
import { Button, Chips, Choices, Field, Form, ListGroup, ListRow, PopupButton, Progress, Segmented, Slider, SwitchRow } from '../kit';
import { useUiStyle } from '../kit/use-ui-style';
import { IconOpen, IconRefresh, IconWave } from '../icons';
import {
  clearReference,
  composeAnother,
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
  const soft = useUiStyle() === 'soft';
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

  const optionsFor = (seed: number) => toComposeOptions({ ...form, seed }, profiles, reference, ctx);
  const compose = () => composeIntoProject(optionsFor(form.seed), form.placement);
  const another = () => {
    const seed = rollSeed();
    updateForm({ seed });
    void composeAnother(optionsFor(seed), form.placement);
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

  const cell = { row: 'cmp-row', label: 'cmp-label' };
  const heading = { title: 'cmp-heading', note: 'cmp-note', box: 'cmp-block' };
  const chip = { track: 'cmp-genres', option: 'cmp-chip', on: 'selected' };
  const seg = { track: 'cmp-seg', option: 'cmp-seg-btn', on: 'selected' };
  const suggested = ref && guessGenre(ref) !== form.genre ? guessGenre(ref) : null;

  const seedField = (
    <Field
      id="cmp-seed"
      label={tr('Semilla', 'Seed')}
      classic="cmp-input cmp-seed"
      className="cmp-seedfield"
      type="number"
      min={0}
      value={form.seed}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (Number.isFinite(v) && v >= 0) updateForm({ seed: Math.floor(v) >>> 0 });
      }}
    />
  );
  const dice = (
    <Button classic="cmp-btn subtle" icon={<IconRefresh size={14} />} title={tr('Otra semilla', 'Another seed')} onClick={() => updateForm({ seed: rollSeed() })}>
      {tr('Dado', 'Dice')}
    </Button>
  );
  const where = ctx.hasContent && (
    <Segmented
      label={tr('Dónde montar el beat', 'Where to place the beat')}
      wide
      value={form.placement}
      options={[
        {
          value: 'append',
          label: tr('Añadir al proyecto', 'Add to the project'),
          title: tr('Detrás de lo que ya hay en el arreglo activo', 'After what is already in the active arrangement'),
        },
        {
          value: 'new-arrangement',
          label: tr('En un arreglo nuevo', 'In a new arrangement'),
          title: tr('En un arreglo nuevo: tu trabajo queda intacto en el suyo', 'In a new arrangement: your work stays untouched in its own'),
        },
      ]}
      onChange={(placement) => updateForm({ placement })}
      classic={seg}
    />
  );
  const warnings = notices.map((n) => (
    <p key={n.text} className={soft ? 'o-say' : 'cmp-notice'} data-kind="warn" role="note">
      {n.text}
      {n.choices.map((c) => (
        <Button key={c.label} look="plain" size="sm" classic="cmp-link" onClick={() => resolveNotice(c)}>
          {c.label}
        </Button>
      ))}
    </p>
  ));
  const actions = (
    <>
      {melody && (
        <Button
          size="lg"
          classic="cmp-btn"
          disabled={working}
          title={tr('Otra melodía sobre el mismo beat: batería, bajo y acordes se quedan', 'Another melody over the same beat: drums, bass and chords stay')}
          onClick={() => recomposeLast('melody', newSound)}
        >
          {tr('Otra melodía', 'Another melody')}
        </Button>
      )}
      <Button size="lg" classic="cmp-btn" disabled={working} title={tr('Con otra semilla, en el sitio del último beat', 'With another seed, in place of the last beat')} onClick={another}>
        {tr('Otro beat', 'Another beat')}
      </Button>
      <Button look="fill" size="lg" classic="cmp-btn primary" disabled={working} onClick={() => compose()}>
        {tr('Componer', 'Compose')}
      </Button>
    </>
  );
  const said = (
    <>
      {training && (
        <p className={soft ? 'o-say' : 'cmp-status'} role="status">
          {tr(
            `Aprendiendo ${training.done + 1} de ${training.total}: ${training.current}`,
            `Learning ${training.done + 1} of ${training.total}: ${training.current}`,
          )}
        </p>
      )}
      {training && soft && <Progress label={tr('Aprendiendo tu estilo', 'Learning your style')} value={training.done / Math.max(1, training.total)} />}
      {!training && status && <p className={soft ? 'o-say' : 'cmp-status'} role="status">{status}</p>}
      {error && <p className={soft ? 'o-say' : 'cmp-error'} data-kind="error" role="alert">{error}</p>}
    </>
  );

  const profileActions = (
    <>
      <Button classic="cmp-btn" disabled={working} onClick={() => void onTrainFolder()}>
        {tr('Entrenar con una carpeta…', 'Train from a folder…')}
      </Button>
      {profile && (
        <Button classic="cmp-btn" disabled={working} title={profile.name} onClick={() => void trainFromFolderInto(profile.id)}>
          {soft ? tr('Añadirle pistas…', 'Add tracks to it…') : tr(`Añadir pistas a «${profile.name}»…`, `Add tracks to “${profile.name}”…`)}
        </Button>
      )}
    </>
  );
  const drops = (
    <div className="cmp-drops">
      <div className={`cmp-drop${dropTarget === 'train' ? ' over' : ''}`} {...dragProps('train')}>
        {soft && <IconOpen size={18} />}
        <span>{tr('Suelta aquí tus beats para entrenar un perfil', 'Drop your beats here to train a profile')}</span>
      </div>
      <div className={`cmp-drop${dropTarget === 'reference' ? ' over' : ''}`} {...dragProps('reference')}>
        {soft && <IconWave size={18} />}
        {ref ? (
          <span>
            {tr('Referencia:', 'Reference:')} <strong>{ref.name}</strong>
            {ref.bpm !== null ? ` · ${Math.round(ref.bpm)} BPM` : ''}
            {ref.keyRoot !== null ? ` · ${spanishKeyName(ref.keyRoot, ref.keyMode === 'major' ? 'major' : 'minor')}` : ''}
            {tr(
              ` · suena a ${GENRE_PRESETS[guessGenre(ref)].name}`,
              ` · sounds like ${GENRE_PRESETS[guessGenre(ref)].name}`,
            )}
            <Button look="plain" size="sm" classic="cmp-link" onClick={() => clearReference()}>
              {tr('Quitar', 'Remove')}
            </Button>
          </span>
        ) : (
          <span>{tr('Suelta una pista para sacar beats con su temática', 'Drop a track to get beats with its vibe')}</span>
        )}
      </div>
    </div>
  );
  const useSuggested = suggested && (
    <Button look="plain" classic="cmp-link" onClick={() => updateForm({ genre: suggested, variant: null })}>
      {tr(`Usar el género que sugiere la referencia (${GENRE_PRESETS[suggested].name})`, `Use the genre the reference suggests (${GENRE_PRESETS[suggested].name})`)}
    </Button>
  );

  const bpmField = (
    <Field
      id="cmp-bpm"
      label="Tempo"
      classic="cmp-input"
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
  );
  const loopBars = form.shape === 'loop' && (
    <PopupButton
      label={tr('Compases del bucle', 'Loop bars')}
      classic="cmp-select"
      value={form.loopBars}
      options={[2, 4, 8, 16].map((n) => ({ value: n, label: trCount(n, 'compás', 'compases', 'bar', 'bars') }))}
      onChange={(bars) => updateForm({ loopBars: bars })}
    />
  );
  // En «Clásico» son una rejilla de dos columnas; aquí, filas de una lista.
  const settings: { id?: string; name: string; control: ReactNode; pair?: boolean }[] = [
    {
      id: 'cmp-key',
      name: tr('Tonalidad', 'Key'),
      pair: true,
      control: (
        <>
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
        </>
      ),
    },
    { id: 'cmp-bpm', name: 'Tempo', control: bpmField },
    {
      name: tr('Forma', 'Form'),
      pair: true,
      control: (
        <>
          <Segmented
            label={tr('Forma', 'Form')}
            wide
            value={form.shape}
            options={[
              { value: 'song', label: tr('Tema completo', 'Full song') },
              { value: 'loop', label: tr('Bucle', 'Loop') },
            ]}
            onChange={(shape) => updateForm({ shape })}
            classic={seg}
          />
          {loopBars}
        </>
      ),
    },
    {
      id: 'cmp-complexity',
      name: tr('Densidad', 'Density'),
      pair: true,
      control: (
        <>
          {soft && <span className="cmp-end">{tr('Poco', 'Sparse')}</span>}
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
          {soft && <span className="cmp-end">{tr('Lleno', 'Full')}</span>}
        </>
      ),
    },
    {
      id: 'cmp-variation',
      name: tr('Sonidos nuevos', 'New sounds'),
      pair: true,
      control: (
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
      ),
    },
  ];

  return (
    <Form
      above={
        warnings.length > 0 || training || status || error || where ? (
          <>
            {where}
            {warnings}
            {said}
          </>
        ) : undefined
      }
      start={
        <>
          {seedField}
          {dice}
        </>
      }
      end={actions}
      classic={{
        panel: 'composer-panel',
        body: 'cmp-scroll',
        // El pie no se va con el scroll: «Componer» siempre a la vista (C-02).
        foot: (
          <footer className="cmp-footer">
            <div className="cmp-row">
              <label className="cmp-label" htmlFor="cmp-seed">{tr('Semilla', 'Seed')}</label>
              {seedField}
              {dice}
            </div>
            {where && (
              <div className="cmp-row">
                <span className="cmp-label">{tr('Dónde', 'Where')}</span>
                {where}
              </div>
            )}
            {warnings}
            <div className="cmp-row cmp-actions">{actions}</div>
            {said}
          </footer>
        ),
      }}
    >
      <ListGroup bare title={tr('Género', 'Genre')} classic={heading} note={genreDescription(form, ctx, reference !== null)}>
        <Choices
          label={tr('Género', 'Genre')}
          value={form.genre}
          options={COMPOSER_GENRES.map((g) => ({
            value: g,
            label: GENRE_PRESETS[g].name,
            detail: `${GENRE_PRESETS[g].bpm.default} BPM`,
            icon: <BeatIcon kick={GENRE_PRESETS[g].drums.kick[0]} snare={GENRE_PRESETS[g].drums.snare[0]} />,
          }))}
          onChange={(genre) => updateForm({ genre, variant: null })}
          classic={chip}
        />
        {variants.length > 0 && (
          <Segmented
            label={tr('Variante', 'Variant')}
            wide
            value={form.variant ?? ''}
            options={[
              { value: '', label: GENRE_PRESETS[form.genre].variantName ?? tr('Clásico', 'Classic') },
              ...variants.map((v) => ({ value: v.id as string, label: v.name })),
            ]}
            onChange={(id) => updateForm({ variant: variants.find((v) => v.id === id)?.id ?? null })}
            classic={chip}
          />
        )}
      </ListGroup>

      <ListGroup bare title={tr('Carácter', 'Mood')} classic={heading} note={moodText(form.mood).note}>
        <Segmented
          label={tr('Carácter', 'Mood')}
          wide
          value={form.mood}
          options={COMPOSER_MOODS.map((m) => ({ value: m, label: moodText(m).name }))}
          onChange={(mood) => updateForm({ mood })}
          classic={chip}
        />
      </ListGroup>

      <ListGroup title={tr('Tu estilo', 'Your style')} classic={heading}>
        <ListRow label={tr('Perfil', 'Profile')} classic={cell}>
          <PopupButton
            id="cmp-profile"
            label={tr('Perfil', 'Profile')}
            search={tr('Buscar perfil', 'Search profiles')}
            classic="cmp-select"
            value={form.profileId ?? ''}
            options={[
              { value: '', label: tr('Solo el género', 'Genre only') },
              ...profiles.map((p) => ({ value: p.id, label: `${p.name} · ${trCount(p.tracks.length, 'pista', 'pistas', 'track', 'tracks')}` })),
            ]}
            onChange={(id) => updateForm({ profileId: id || null })}
          />
          {profile && (
            <Button look="danger" classic="cmp-btn subtle" title={tr('Borrar este perfil', 'Delete this profile')} onClick={() => void deleteProfile(profile.id)}>
              {tr('Borrar', 'Delete')}
            </Button>
          )}
        </ListRow>
        {(profile || reference) && (
          <ListRow label={tr('Influencia', 'Influence')} wide classic={cell}>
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
          </ListRow>
        )}
        <div className={soft ? 'o-cell cmp-style' : 'cmp-row cmp-actions-left'}>
          {profileActions}
          {soft && drops}
          {soft && useSuggested}
        </div>
        {!soft && drops}
        {!soft && useSuggested}
      </ListGroup>

      {soft ? (
        <ListGroup title={tr('Ajustes', 'Settings')}>
          {settings.map((s) => (
            <ListRow key={s.name} label={s.name} wide>
              <div className="cmp-pair">{s.control}</div>
            </ListRow>
          ))}
        </ListGroup>
      ) : (
        <section className="cmp-block">
          <h3 className="cmp-heading">{tr('Ajustes', 'Settings')}</h3>
          <div className="cmp-grid">
            {settings.map((s) => (
              <Fragment key={s.name}>
                {s.id ? <label className="cmp-label" htmlFor={s.id}>{s.name}</label> : <span className="cmp-label">{s.name}</span>}
                {s.pair ? <div className="cmp-pair">{s.control}</div> : s.control}
              </Fragment>
            ))}
          </div>
        </section>
      )}

      <ListGroup bare title={tr('Partes', 'Parts')} classic={heading} note={parts.note}>
        <Chips
          label={tr('Partes', 'Parts')}
          value={parts.roles}
          options={COMPOSER_ROLES.map((role) => {
            const off = parts.never.includes(role);
            return { value: role, label: partName(role), disabled: off, title: off ? tr('Con este género y esta forma no sale', 'Not available with this genre and shape') : undefined };
          })}
          onToggle={(role) => updateForm({ roles: toggledRoles(form, role) })}
          classic={{ box: 'cmp-roles', option: 'cmp-check', off: 'off' }}
        />
      </ListGroup>

      {last && (
        <ListGroup
          title={tr('Cambiar una parte del último beat', 'Change one part of the last beat')}
          classic={heading}
          note={melody?.idea ? `${tr('Melodía:', 'Melody:')} ${melody.idea}` : undefined}
        >
          <div className={soft ? 'o-cell cmp-style' : 'cmp-roles'}>
            {last.plan.parts.map((p) => (
              <Button key={p.role} size="sm" classic="cmp-chip" disabled={working} onClick={() => recomposeLast(p.role, newSound)}>
                {partName(p.role)}
              </Button>
            ))}
          </div>
          <SwitchRow label={tr('Con sonido nuevo', 'With a new sound')} checked={newSound} onChange={setNewSound} classic={{ row: 'cmp-check' }} />
        </ListGroup>
      )}
    </Form>
  );
}

/** El dibujo de un género: su primer compás de caja y bombo, golpe a golpe. */
function BeatIcon({ kick = '', snare = '' }: { kick?: string; snare?: string }) {
  const hits = (steps: string, y: number) =>
    [...steps.slice(0, 16)].map((c, i) => {
      const hit = c === 'X' || c === 'x';
      return <rect key={`${y}-${i}`} x={i * 4} y={y} width={3} height={6} rx={1} opacity={hit ? 1 : 0.22} />;
    });
  return (
    <svg className="cmp-beat" width={63} height={14} viewBox="0 0 63 14" fill="currentColor" aria-hidden="true">
      {hits(snare, 0)}
      {hits(kick, 8)}
    </svg>
  );
}

/** «Añadir pistas a este perfil»: carpeta nueva, mismo perfil. */
function trainFromFolderInto(profileId: string): Promise<void> {
  const profile = useComposerStore.getState().profiles.find((p) => p.id === profileId);
  return trainFromFolder(profile?.name ?? tr('Mi estilo', 'My style'), profileId);
}
