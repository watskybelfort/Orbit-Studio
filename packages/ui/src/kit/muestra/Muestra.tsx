/**
 * Todas las piezas en todos sus estados, en una página. Se mira en desarrollo y no
 * entra en el paquete: `npm run dev` y, en el navegador, `/piezas.html` del mismo
 * servidor. `?tema=light` y `?idioma=en` la abren ya así.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatDb, formatPercent, formatUnit } from '@orbit/core';
import { IconHeadphones, IconMic, IconPlus, IconSearch, IconSun, IconTrash, IconWave, IconWindow } from '../../icons';
import {
  Button, Chips, Choices, EmptyState, Field, Form, IconButton, ListButton, ListGroup, ListRow, More, Notice, PopupButton, Progress, SearchField,
  SearchList, Segmented, Sheet, Slider, Switch, SwitchRow, Tile,
  type ButtonLook,
} from '../index';
import { installOverlays } from '../overlay/host';
import { searchRows } from '../search';
import { ValueBubble } from '../ValueBubble';
import { mirrorStates } from './estados';
import './muestra.css';

const TEMAS = [
  { value: 'dark', label: 'Oscuro' },
  { value: 'light', label: 'Claro' },
  { value: 'acrylic', label: 'Acrílico' },
] as const;
type Tema = (typeof TEMAS)[number]['value'];

const ESTADOS = [
  { nombre: 'Reposo', ver: '' },
  { nombre: 'Encima', ver: 'encima' },
  { nombre: 'Pulsado', ver: 'encima pulsado' },
  { nombre: 'Con foco', ver: 'foco' },
  { nombre: 'Apagado', ver: '' },
] as const;

/** Una pieza en un estado: `en` dice a qué elementos de dentro se les pone. */
function Vista({ ver, en, children }: { ver: string; en: string; children: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ver) for (const el of caja.current!.querySelectorAll(en)) el.setAttribute('data-ver', ver);
  });
  return <div ref={caja}>{children}</div>;
}

/** Una fila: la misma pieza en los cinco estados. */
function Fila({ nombre, en, children }: { nombre: string; en: string; children: (apagado: boolean, estado: number) => ReactNode }) {
  return (
    <div className="ve__fila">
      <span>{nombre}</span>
      {ESTADOS.map((e, i) => (
        <Vista key={e.nombre} ver={e.ver} en={en}>
          {children(i === 4, i)}
        </Vista>
      ))}
    </div>
  );
}

function Hoja({ titulo, estados = false, children }: { titulo: string; estados?: boolean; children: ReactNode }) {
  return (
    <section className="ve__hoja">
      <h2>{titulo}</h2>
      {estados && (
        <div className="ve__fila ve__cabeza" aria-hidden="true">
          <span />
          {ESTADOS.map((e) => <span key={e.nombre}>{e.nombre}</span>)}
        </div>
      )}
      {children}
    </section>
  );
}

const LOOKS: readonly [ButtonLook, string, string][] = [
  ['fill', 'Lleno', 'Exportar'],
  ['tint', 'Teñido', 'Escuchar'],
  ['gray', 'Gris', 'Cancelar'],
  ['plain', 'Sin fondo', 'Más tarde'],
  ['danger', 'Borrar', 'Borrar canal'],
];

const DOS = [{ value: 'uno', label: 'Todo' }, { value: 'dos', label: 'Loop' }];

const DIVISION = [
  { value: '1/4', label: '1/4' },
  { value: '1/8', label: '1/8' },
  { value: '1/16', label: '1/16' },
  { value: '1/32', label: '1/32', disabled: true },
] as const;

const MODOS = [{ value: 'menor', label: 'Menor' }, { value: 'mayor', label: 'Mayor' }];

const ESCALAS = [
  { value: 'menor', label: 'Menor natural' },
  { value: 'armonica', label: 'Menor armónica' },
  { value: 'frigia', label: 'Frigia' },
  { value: 'mayor', label: 'Mayor' },
] as const;
const PISTAS = Array.from({ length: 24 }, (_, i) => ({ value: i, label: i === 0 ? 'Master' : `Pista ${i}` }));
const FILAS = ESCALAS.map((e, i) => ({ id: e.value, label: e.label, group: i < 3 ? 'Las de siempre' : 'Más escalas' }));

export function Muestra() {
  const query = new URLSearchParams(location.search);
  const [tema, setTema] = useState<Tema>(() => TEMAS.find((t) => t.value === query.get('tema'))?.value ?? 'dark');
  const [segmento, setSegmento] = useState<string>('uno');
  const [puesto, setPuesto] = useState(true);
  const [ganancia, setGanancia] = useState(-6);
  const [balance, setBalance] = useState(-0.3);
  const [busca, setBusca] = useState('bombo');
  const [nombre, setNombre] = useState('Antes del drop');
  const [escala, setEscala] = useState<(typeof ESCALAS)[number]['value']>('menor');
  const [pista, setPista] = useState(3);
  const [hoja, setHoja] = useState(false);
  const [aviso, setAviso] = useState(false);

  useLayoutEffect(() => {
    document.documentElement.dataset['theme'] = tema;
  }, [tema]);
  useEffect(() => {
    installOverlays(window);
    mirrorStates(document);
  }, []);

  const nada = () => undefined;
  return (
    <div className="ve">
      <header className="ve__barra">
        <h1>Piezas</h1>
        <Segmented label="Tema" value={tema} options={TEMAS} onChange={setTema} />
      </header>
      <div className="ve__hojas">
        <Hoja titulo="Botón" estados>
          {LOOKS.map(([look, title, text]) => (
            <Fila key={look} nombre={title} en=".o-btn">
              {(off) => <Button look={look} disabled={off} icon={look === 'danger' ? <IconTrash size={14} /> : undefined}>{text}</Button>}
            </Fila>
          ))}
          <div className="ve__suelto" style={{ alignItems: 'center' }}>
            <Button size="sm" icon={<IconPlus size={14} />}>Añadir</Button>
            <Button size="md">De 28</Button>
            <Button size="lg" look="fill">De 32</Button>
            <Button size="xl" look="fill">De 40</Button>
          </div>
        </Hoja>

        <Hoja titulo="Botón de icono" estados>
          <Fila nombre="Suelto" en=".o-ib">
            {(off) => <IconButton label="Buscar" disabled={off}><IconSearch /></IconButton>}
          </Fila>
          <Fila nombre="Encendido" en=".o-ib">
            {(off) => <IconButton label="Escucharme" on disabled={off}><IconHeadphones /></IconButton>}
          </Fila>
          <Fila nombre="De 24" en=".o-ib">
            {(off) => <IconButton label="Borrar" size="sm" disabled={off}><IconTrash size={14} /></IconButton>}
          </Fila>
        </Hoja>

        <Hoja titulo="Segmentado" estados>
          <Fila nombre="La otra celda" en=".o-seg > button:nth-child(2)">
            {(off) => (
              <Segmented
                label="Qué exportar"
                value="uno"
                disabled={off}
                onChange={nada}
                options={DOS}
              />
            )}
          </Fila>
          <Fila nombre="La elegida" en=".o-seg > button:nth-child(1)">
            {(off) => (
              <Segmented
                label="Qué exportar"
                value="uno"
                disabled={off}
                onChange={nada}
                options={DOS}
              />
            )}
          </Fila>
          <div className="ve__suelto">
            <Segmented
              label="Pestañas"
              kind="tabs"
              value={segmento}
              onChange={setSegmento}
              options={[
                { value: 'uno', label: 'Sonido' },
                { value: 'dos', label: 'Efectos' },
                { value: 'tres', label: 'Mezcla' },
                { value: 'cuatro', label: 'LFO', disabled: true },
              ]}
            />
            <Segmented
              label="Ninguna elegida"
              value={null}
              onChange={nada}
              options={[{ value: 'a', label: '100 %' }, { value: 'b', label: '125 %' }, { value: 'c', label: '150 %' }]}
            />
            <span className="o-cap">
              <Segmented label="Dentro de una cápsula" value="a" onChange={nada} options={[{ value: 'a', label: 'Patrón' }, { value: 'b', label: 'Canción' }]} />
              <IconButton label="Escucharme" size="sm"><IconHeadphones size={14} /></IconButton>
            </span>
          </div>
        </Hoja>

        <Hoja titulo="Interruptor" estados>
          <Fila nombre="Apagado" en=".o-sw">
            {(off) => <Switch label="Orbit Tune al grabar" checked={false} onChange={nada} disabled={off} />}
          </Fila>
          <Fila nombre="Encendido" en=".o-sw">
            {(off) => <Switch label="Orbit Tune al grabar" checked onChange={nada} disabled={off} />}
          </Fila>
          <div className="ve__suelto">
            <Switch label="De verdad" checked={puesto} onChange={setPuesto} />
          </div>
        </Hoja>

        <Hoja titulo="Deslizador" estados>
          <Fila nombre="Desde el principio" en=".o-sl">
            {(off) => <Slider label="Ganancia" min={0} max={1} value={0.6} format={formatPercent} onChange={nada} disabled={off} />}
          </Fila>
          <Fila nombre="Desde el centro" en=".o-sl">
            {(off) => <Slider label="Balance" min={-1} max={1} origin={0} value={-0.4} format={formatPercent} onChange={nada} disabled={off} />}
          </Fila>
          <Slider label="Ganancia de entrada" min={-24} max={12} step={0.5} factory={0} value={ganancia} format={(v) => formatDb(v)} onChange={setGanancia} />
          <Slider label="Balance" min={-1} max={1} factory={0} origin={0} value={balance} format={formatPercent} onChange={setBalance} />
        </Hoja>

        <Hoja titulo="Campo" estados>
          <Fila nombre="Vacío" en=".o-fld, .o-fld > input">
            {(off, i) => <Field key={i} label="Nombre" placeholder="Nombre" disabled={off} />}
          </Fila>
          <Fila nombre="Escrito" en=".o-fld > input">
            {(off) => <Field label="Nombre" defaultValue="Coro" disabled={off} />}
          </Fila>
          <div className="ve__suelto">
            <SearchField label="Buscar sonido" placeholder="Buscar sonido…" value={busca} onChange={setBusca} />
            <Field label="Nombre del marcador" value={nombre} onChange={(e) => setNombre(e.target.value)} />
            <Field label="Dirección" defaultValue="htp://sala" error="Le falta una «t»: empieza por http://" />
          </div>
        </Hoja>

        <Hoja titulo="Selector" estados>
          <Fila nombre="De 28" en=".o-sel">
            {(off) => <PopupButton label="Escala" value="menor" options={MODOS} onChange={nada} disabled={off} />}
          </Fila>
          <Fila nombre="De 24" en=".o-sel">
            {(off) => <PopupButton label="Rejilla" size="sm" value="1/16" options={DIVISION} onChange={nada} disabled={off} />}
          </Fila>
          <div className="ve__suelto">
            <PopupButton label="Escala" value={escala} options={ESCALAS} onChange={setEscala} />
            <PopupButton label="Pista" search="Buscar pista" value={pista} options={PISTAS} onChange={setPista} />
          </div>
        </Hoja>

        <Hoja titulo="Lista con buscador">
          <div className="ve__suelto">
            <div className="ov-surface popup" style={{ opacity: 1, padding: 5, height: 280, display: 'flex' }}>
              <SearchList label="Buscar escala" current={escala} find={(q) => searchRows(FILAS, q)} onPick={(f) => setEscala(f.id)} empty="Ninguna escala se llama así" />
            </div>
          </div>
        </Hoja>

        <Hoja titulo="Lista agrupada">
          <div className="ve__suelto">
            <ListGroup title="Grabación" note="El click de la cuenta atrás no se graba: se oye solo en tus auriculares.">
              <ListRow label="Entrada">
                <PopupButton label="Entrada" value="1" options={[{ value: '1', label: 'Micro del sistema' }, { value: '2', label: 'Interfaz USB 1-2' }]} onChange={nada} />
              </ListRow>
              <ListRow label="Orbit Tune al grabar" detail="Se oye afinado y se graba limpio">
                <Switch label="Orbit Tune al grabar" checked onChange={nada} />
              </ListRow>
              <ListRow label="Ganancia">
                <Slider label="Ganancia" min={-24} max={12} value={-6} factory={0} format={(v) => formatDb(v)} onChange={nada} />
              </ListRow>
              <ListRow label="Escucharme" detail="Solo con auriculares" disabled>
                <Switch label="Escucharme" checked={false} onChange={nada} disabled />
              </ListRow>
            </ListGroup>
            <ListGroup title="Secciones" error="No se pudo abrir el micro: revisa el permiso de Windows.">
              <ListButton label="Apariencia" tile={<Tile color={1}><IconSun size={15} /></Tile>} aria-current="true" />
              <ListButton label="Espacio de trabajo" tile={<Tile color={6}><IconWindow size={15} /></Tile>} />
              <ListButton label="Audio y MIDI" tile={<Tile color={2}><IconWave size={15} /></Tile>} value="48 kHz" chevron />
              <ListButton label="Grabación" tile={<Tile color={3}><IconMic size={15} /></Tile>} chevron />
            </ListGroup>
          </div>
          <Fila nombre="Fila" en=".o-cell">
            {(off) => <div className="o-list"><ListButton label="Fila" value={formatUnit(12, 'ms')} disabled={off} /></div>}
          </Fila>
        </Hoja>

        <Hoja titulo="Tarjetas y fichas" estados>
          <Fila nombre="La otra" en=".o-card:nth-child(2)">
            {(off) => <Choices label="Destino" columns={2} value="uno" options={DOS} onChange={nada} disabled={off} />}
          </Fila>
          <Fila nombre="Ficha" en=".o-chip">
            {(off) => <Chips label="Partes" value={['uno']} options={DOS} onToggle={nada} disabled={off} />}
          </Fila>
        </Hoja>

        <Hoja titulo="Hoja de trabajo">
          <div className="ve__suelto">
            <div className="o-list" style={{ width: 460, height: 330, background: 'var(--surface)' }}>
              <Form
                classic={{ panel: '', body: '' }}
                above={<Progress label="Exportando" value={0.4} />}
                start={<Button>Repetir</Button>}
                end={<Button look="fill" size="lg">Exportar…</Button>}
              >
                <Choices
                  label="Destino"
                  value="uno"
                  onChange={nada}
                  options={[
                    { value: 'uno', label: 'Para streaming', detail: 'WAV de 24 bits y MP3', icon: <IconWave size={20} /> },
                    { value: 'dos', label: 'Demo', detail: 'MP3 a 192 kbps', icon: <IconHeadphones size={20} /> },
                    { value: 'tres', label: 'Voz', detail: 'Solo la toma', icon: <IconMic size={20} /> },
                  ]}
                />
                <More label="Más opciones" open>
                  <ListGroup>
                    <SwitchRow label="Normalizar" detail="A −14 LUFS" checked onChange={nada} />
                  </ListGroup>
                </More>
              </Form>
            </div>
          </div>
        </Hoja>

        <Hoja titulo="Aviso">
          <div className="ve__suelto" style={{ alignItems: 'center' }}>
            <Notice text="Tempo cambiado a 92 BPM" onClose={nada} lasts={0} />
            <Notice kind="success" text="Tema exportado" action={{ label: 'Abrir carpeta', run: nada }} onClose={nada} lasts={0} />
            <Notice kind="warning" text="El micro entra muy alto: baja la ganancia." onClose={nada} lasts={0} />
            <Notice kind="error" text="No se pudo guardar: el disco está lleno. Libera espacio y vuelve a guardar; el proyecto sigue abierto." onClose={nada} />
          </div>
          <div className="ve__suelto">
            <Button onClick={() => setAviso(true)}>Enseñar un aviso de 4 s</Button>
            {aviso && <Notice kind="success" text="Se va solo; con el puntero encima, espera" onClose={() => setAviso(false)} />}
          </div>
        </Hoja>

        <Hoja titulo="Estado vacío">
          <div className="o-list">
            <EmptyState icon={<IconMic size={32} />} title="Todavía no hay tomas" actions={<Button look="tint">Grabar una toma</Button>}>
              Elige un micro y pulsa R: cada toma se guarda aquí.
            </EmptyState>
          </div>
        </Hoja>

        <Hoja titulo="Hoja">
          <div className="ve__suelto">
            <Button onClick={() => setHoja(true)}>Abrir una hoja…</Button>
          </div>
          <Sheet
            open={hoja}
            onClose={() => setHoja(false)}
            title="¿Guardar los cambios?"
            detail="«Neón mojado» tiene cambios sin guardar."
            width={360}
            actions={
              <>
                <Button look="danger" size="lg" onClick={() => setHoja(false)}>No guardar</Button>
                <Button size="lg" onClick={() => setHoja(false)} data-autofocus>Cancelar</Button>
                <Button look="fill" size="lg" onClick={() => setHoja(false)}>Guardar</Button>
              </>
            }
          >
            <PopupButton label="Formato" value="wav" options={[{ value: 'wav', label: 'WAV de 24 bits' }, { value: 'mp3', label: 'MP3 de 320 kbps' }]} onChange={nada} />
          </Sheet>
        </Hoja>
      </div>
      <ValueBubble />
    </div>
  );
}
