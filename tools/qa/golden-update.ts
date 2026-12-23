/**
 * `npm run golden:update` — regenerar la línea base del sonido.
 *
 * Existe para que aceptar un cambio de sonido cueste un gesto y no un
 * descuido. Por eso NO hay un `--update-snapshots`: sin argumentos esto NO
 * escribe nada, solo enseña el diff. Escribir pide `--accept "<motivo>"`, y el
 * motivo acaba dentro del archivo y en el mensaje de commit que el propio
 * comando propone.
 *
 * Uso:
 *   npm run golden:update                      # informe, no toca nada
 *   npm run golden:update -- --only fx-vinyl   # informe de un fixture
 *   npm run golden:update -- --accept "el vinilo ya no da silencio exacto"
 *
 * Recorre los dos bancos: los proyectos construidos (`fixtures.ts`) y los
 * guardados por la v3.24 (`corpus.ts`). Del corpus solo se acepta el SONIDO, con
 * el motivo en la ficha de cada proyecto; sus archivos no se regeneran, y si uno
 * cambió esto se niega a escribir.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { GOLDEN_FIXTURES, GOLDEN_OPUS_FIXTURES } from '../../packages/engine/test/golden/fixtures';
import { CORPUS, CORPUS_BASELINE_URL, corpusFiles, corpusFingerprint, type CorpusBaseline } from '../../packages/engine/test/golden/corpus';
import { compare, METRIC_TOLERANCE_DB, type Fingerprint } from '../../packages/engine/test/golden/fingerprint';
import {
  BASELINE_FORMAT_VERSION,
  encodeFixture,
  renderFixture,
  type Baseline,
} from '../../packages/engine/test/golden/run';
import { textoDeFlag, tieneFlag, valorDeFlag } from './cli-args';
import {
  describeRuntime,
  isBitExactVerified,
  runtimeInfo,
  unverifiedArchWarning,
} from '../../packages/engine/test/golden/platform';

const BASELINE_PATH = fileURLToPath(
  new URL('../../packages/engine/test/golden/baseline.json', import.meta.url),
);
const CORPUS_PATH = fileURLToPath(CORPUS_BASELINE_URL);

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

function orbitVersion(): string {
  const require = createRequire(import.meta.url);
  return (require('../../package.json') as { version: string }).version;
}

function main(): void {
  const only = valorDeFlag(process.argv, 'only');
  const accept = textoDeFlag(process.argv, 'accept');
  const pidioAccept = tieneFlag(process.argv, 'accept');
  const previous = readJson<Baseline>(BASELINE_PATH);
  const corpusPrevious = readJson<CorpusBaseline>(CORPUS_PATH);

  console.log(
    `Golden — banco de ${GOLDEN_FIXTURES.length} renders + ${GOLDEN_OPUS_FIXTURES.length} flujos Opus,` +
      ` y corpus de ${CORPUS.length} proyectos guardados`,
  );
  console.log(`Runtime: ${describeRuntime()}`);
  if (previous) {
    console.log(
      `Línea base actual: v${previous.orbitVersion}, grabada ${previous.recordedAt}` +
        ` en ${previous.recordedOn.platform}/${previous.recordedOn.arch}` +
        ` (Node ${previous.recordedOn.node})`,
    );
  } else {
    console.log('No hay línea base: esto la crearía desde cero.');
  }
  console.log('');

  const fixtures = GOLDEN_FIXTURES.filter((f) => !only || f.name === only);
  const corpus = CORPUS.filter((e) => !only || e.name === only);
  if (only && fixtures.length === 0 && corpus.length === 0 && !GOLDEN_OPUS_FIXTURES.some((f) => f.name === only)) {
    console.error(`No hay ningún fixture "${only}".`);
    process.exit(2);
  }

  const nuevo: Baseline['fixtures'] = {};
  const cambiados: string[] = [];
  const sonoros: string[] = [];
  const soloBits: string[] = [];
  const nuevos: string[] = [];

  /** Compara una huella con la suya de antes, lo cuenta y lo apunta. Devuelve si cambió (o no la había). */
  const revisar = (name: string, antes: Fingerprint | undefined, fp: Fingerprint): boolean => {
    if (!antes) {
      nuevos.push(name);
      console.log('NUEVO (no tenía línea base)');
      return true;
    }
    const cmp = compare(antes, fp);
    if (cmp.hashMatches && cmp.metricDiffs.length === 0) {
      console.log('igual');
      return false;
    }
    cambiados.push(name);
    if (cmp.metricDiffs.length > 0) {
      sonoros.push(name);
      const peor = cmp.worst!;
      console.log(
        `CAMBIÓ EL SONIDO — ${cmp.metricDiffs.length} medida(s) fuera de ${METRIC_TOLERANCE_DB} dB;` +
          ` la peor: ${peor.where} · ${peor.key} ${peor.expected.toFixed(3)} → ${peor.actual.toFixed(3)}` +
          ` (Δ ${peor.delta.toFixed(3)} dB)`,
      );
      for (const d of cmp.metricDiffs.slice(1, 5)) {
        console.log(
          `      ${d.where} · ${d.key}: ${d.expected.toFixed(3)} → ${d.actual.toFixed(3)}` +
            ` (Δ ${d.delta.toFixed(3)} dB)`,
        );
      }
    } else {
      soloBits.push(name);
      console.log('solo el hash — ninguna medida se movió (cambio numérico, no sonoro)');
    }
    return true;
  };

  for (const f of fixtures) {
    process.stdout.write(`  ${f.name} … `);
    const fp = renderFixture(f);
    nuevo[f.name] = { covers: f.covers, ...fp };
    revisar(f.name, previous?.fixtures[f.name], fp);
  }

  // El encoder Opus: bytes, sin tolerancia. `--only` de un fixture de render
  // no toca esta parte (no hay nada que recalcular), pero `--only` de uno de
  // Opus sí, así que se filtra por el mismo nombre.
  const nuevoOpus: Baseline['opus'] = {};
  const opusFixtures = GOLDEN_OPUS_FIXTURES.filter((f) => !only || f.name === only);
  for (const f of opusFixtures) {
    process.stdout.write(`  ${f.name} … `);
    const fp = encodeFixture(f);
    nuevoOpus[f.name] = { covers: f.covers, ...fp };
    const antes = previous?.opus?.[f.name];
    if (!antes) {
      nuevos.push(f.name);
      console.log('NUEVO (no tenía línea base)');
    } else if (antes.hash === fp.hash) {
      console.log('igual');
    } else {
      cambiados.push(f.name);
      sonoros.push(f.name);
      console.log(
        `CAMBIÓ EL FLUJO — ${antes.bytes} → ${fp.bytes} bytes.` +
          ' En un bitstream entrópico no hay «casi igual»: esto es otro archivo.',
      );
    }
  }

  const cambiadosDelBanco = cambiados.length + nuevos.length;

  // El corpus: los mismos números, sobre archivos guardados.
  const corpusFixtures: CorpusBaseline['fixtures'] = { ...corpusPrevious?.fixtures };
  let corpusCambiados = 0;
  for (const e of corpus) {
    process.stdout.write(`  ${e.name} … `);
    const fp = corpusFingerprint(e);
    const antes = corpusPrevious?.fixtures[e.name];
    if (!revisar(e.name, antes, fp)) continue;
    corpusCambiados += 1;
    corpusFixtures[e.name] = {
      covers: e.covers,
      ...fp,
      ...(antes ? { changes: [...(antes.changes ?? []), { version: orbitVersion(), reason: accept ?? '' }] } : null),
    };
  }

  console.log('');
  if (cambiados.length === 0 && nuevos.length === 0) {
    console.log('Nada que actualizar: la línea base ya describe este sonido.');
    return;
  }
  console.log(
    `Resumen: ${sonoros.length} con cambio de SONIDO, ${soloBits.length} solo de bits,` +
      ` ${nuevos.length} nuevo(s).`,
  );

  if (!accept) {
    if (pidioAccept) {
      // Se pidió escribir pero sin motivo utilizable: ni un espacio en blanco ni el
      // flag siguiente sirven. El motivo va DENTRO de la línea base y es lo único
      // que le explica el cambio de sonido a quien lo lea dentro de seis meses.
      console.error('');
      console.error('`--accept` necesita un motivo de verdad, y no lo tiene.');
      console.error('');
      console.error('  npm run golden:update -- --accept "qué cambió y por qué"');
      console.error('');
      console.error('No vale un espacio en blanco, ni dejar que se coma el flag siguiente:');
      console.error('el motivo se guarda dentro de la línea base y sobrevive al commit.');
      process.exitCode = 2;
      return;
    }
    console.log('');
    console.log('No se ha escrito nada. Si este diff de sonido es el que buscabas:');
    console.log('');
    console.log('  npm run golden:update -- --accept "qué cambió y por qué"');
    console.log('');
    console.log('Y el commit tiene que decirlo. Plantilla:');
    console.log('');
    console.log('  golden: <qué cambió de sonido>');
    console.log('');
    for (const n of sonoros) console.log(`  · ${n}: <qué se movió y por qué se acepta>`);
    for (const n of soloBits) console.log(`  · ${n}: solo bits, ninguna medida se movió`);
    for (const n of nuevos) console.log(`  · ${n}: fixture nuevo, se fija por primera vez`);
    process.exitCode = 1;
    return;
  }

  // Una línea base grabada donde la reproducibilidad bit a bit no está medida
  // rompería el hash para toda la CI (que corre en x64). Ver platform.ts.
  if (!isBitExactVerified() && !tieneFlag(process.argv, 'force')) {
    console.error('');
    console.error(unverifiedArchWarning());
    console.error('');
    console.error('Si aun así sabés lo que hacés, repetilo con --force.');
    process.exit(3);
  }

  const stamp = { orbitVersion: orbitVersion(), recordedAt: new Date().toISOString(), recordedOn: runtimeInfo() };

  if (corpusCambiados > 0) {
    const files = corpusFiles();
    const tocados = Object.keys(corpusPrevious?.files ?? {}).filter((f) => files[f] !== corpusPrevious!.files[f]);
    if (tocados.length > 0) {
      console.error('');
      console.error(`El corpus de la v3.24 no se edita ni se regenera, y cambió: ${tocados.join(', ')}.`);
      console.error('Recupéralo de git. Para vigilar algo nuevo, añade otro proyecto.');
      process.exit(4);
    }
    const base: CorpusBaseline = { formatVersion: BASELINE_FORMAT_VERSION, ...stamp, accepted: accept, files, fixtures: corpusFixtures };
    writeFileSync(CORPUS_PATH, `${JSON.stringify(base, null, 2)}\n`, 'utf8');
    console.log('');
    console.log(`Escrito: ${CORPUS_PATH}`);
  }
  if (cambiadosDelBanco === 0) {
    console.log(`Motivo guardado: "${accept}"`);
    return;
  }

  if (only && previous) {
    // Actualizar UN fixture no puede borrar los demás.
    for (const [name, fp] of Object.entries(previous.fixtures)) {
      if (!(name in nuevo)) nuevo[name] = fp;
    }
    for (const [name, fp] of Object.entries(previous.opus ?? {})) {
      if (!(name in nuevoOpus)) nuevoOpus[name] = fp;
    }
  }

  const baseline: Baseline & { accepted: string } = {
    formatVersion: BASELINE_FORMAT_VERSION,
    ...stamp,
    accepted: accept,
    fixtures: nuevo,
    opus: nuevoOpus,
  };
  writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`, 'utf8');
  console.log('');
  console.log(`Escrito: ${BASELINE_PATH}`);
  console.log(`Motivo guardado: "${accept}"`);
  console.log('Revisá el diff del JSON antes de commitear — es un diff de sonido.');
}

main();
