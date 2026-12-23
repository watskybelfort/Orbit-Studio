/**
 * La burbuja de valor, pintada: una cápsula con la cifra y, para escribirla, un
 * campo en su sitio. Se monta UNA vez (`shell/OverlayHosts.tsx`) y enseña la del
 * control que toque; las reglas están en `bubble.ts`.
 *
 * Va en la capa superior del navegador (`popover`) y dentro del documento del
 * control: así no la recorta ninguna ventana interna, sale por encima de un
 * diálogo modal y vale también en una ventana suelta.
 */

import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { bubble, placeBubble, type BubbleContent, type BubbleOwner } from './bubble';
import { elementsAt } from './elements-at';
import './value-bubble.css';

export function ValueBubble() {
  const { phase, owner, draft, settled } = useSyncExternalStore(bubble.subscribe, bubble.snapshot);
  const anchor = owner?.anchor();
  if (phase === 'closed' || !owner || !anchor) return null;
  const host = anchor.closest('dialog') ?? anchor.ownerDocument.body;
  if (phase === 'editing') return createPortal(<Field key="campo" owner={owner} draft={draft} />, host);
  const content = owner.content(phase);
  // La clave: entre el globo y la cifra viva cambia lo que lleva, y su ancho empieza de cero.
  return content && createPortal(<Capsule key={phase} owner={owner} content={content} settled={settled === true} />, host);
}

/** Se mueve con `translate`: ni recoloca la página ni espera a que lo haga. */
function place(el: HTMLElement, owner: BubbleOwner): void {
  const over = el.dataset['campo'] !== undefined ? owner.field?.() : null;
  const view = el.ownerDocument.defaultView;
  if (!view) return;
  const { x, y } = placeBubble(
    over ?? owner.box(),
    { w: el.offsetWidth, h: el.offsetHeight },
    { w: view.innerWidth, h: view.innerHeight },
    over ? 'over' : 'around',
  );
  el.style.translate = `${x}px ${y}px`;
}

function Capsule({ owner, content, settled }: { owner: BubbleOwner; content: BubbleContent; settled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  /** Lo más ancha que ha sido: con «−9,9» y «−10,0» alternando, no tiembla. */
  const widest = useRef(0);
  const [clickable, setClickable] = useState(false);

  useLayoutEffect(() => ref.current?.showPopover(), []);
  // En cada render: la cifra cambia de ancho y el pulgar del fader, de sitio.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.offsetWidth > widest.current) {
      widest.current = el.offsetWidth;
      el.style.minWidth = `${widest.current}px`;
    }
    place(el, owner);
  });
  // Recién soltado el control se puede pulsar para escribir, salvo que debajo
  // haya otro: el clic era para él.
  useLayoutEffect(() => {
    const el = ref.current;
    setClickable(settled && el !== null && !owner.readOnly && !coversAControl(el));
  }, [settled, owner]);

  return (
    <div
      ref={ref}
      popover="manual"
      aria-hidden="true"
      className={`popup value-bubble${clickable ? ' value-bubble--live' : ''}`}
      onPointerEnter={() => bubble.hold()}
      onPointerLeave={() => bubble.unhold()}
      onClick={() => bubble.edit(owner)}
    >
      {content.name && <span className="value-bubble__name">{content.name}</span>}
      {content.text && <span>{content.text}</span>}
    </div>
  );
}

const CONTROL = 'button, a, input, select, textarea, canvas, [role="slider"], [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])';

function coversAControl(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const y = (r.top + r.bottom) / 2;
  return [r.left + 4, (r.left + r.right) / 2, r.right - 4].some((x) => {
    const under = elementsAt(el.ownerDocument, x, y).find((e) => !el.contains(e));
    return under?.closest(CONTROL) != null;
  });
}

function Field({ owner, draft }: { owner: BubbleOwner; draft: string | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [was] = useState(() => owner.full());
  const [text, setText] = useState(draft ?? was.text);
  const [wrong, setWrong] = useState(false);
  /** Al quitarlo, Chromium dispara `blur`: lo ya cerrado no se confirma otra vez. */
  const closed = useRef(false);

  useLayoutEffect(() => {
    ref.current?.showPopover();
    if (ref.current) place(ref.current, owner);
    input.current?.focus({ preventScroll: true });
    // Con el texto de antes, elegido entero: lo primero que se teclea lo cambia.
    if (draft === undefined) input.current?.select();
  }, [owner, draft]);

  /** Lo que ya ponía no se toca: volver a leerlo lo redondearía a lo que se ve. */
  const apply = () => text.trim() === was.text || text.trim() === '' || owner.commit(text);
  const close = (focus: boolean) => {
    closed.current = true;
    bubble.done(owner);
    if (focus) owner.focus();
  };

  return (
    <div ref={ref} popover="manual" className="popup value-bubble value-bubble--campo" data-campo="">
      <input
        ref={input}
        className="value-bubble__input"
        value={text}
        inputMode="decimal"
        spellCheck={false}
        autoComplete="off"
        aria-label={was.name}
        aria-invalid={wrong}
        onChange={(e) => {
          setText(e.target.value);
          setWrong(false);
        }}
        onBlur={() => {
          if (closed.current) return;
          apply();
          close(false);
        }}
        onKeyDown={(e) => {
          // Mientras se escribe, ni Espacio arranca la canción ni las letras tocan notas.
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            close(true);
          } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (apply()) {
              // Con Tab, el foco vuelve al control y de ahí pasa al siguiente.
              close(true);
              if (e.key === 'Enter') bubble.nudge(owner);
            } else if (e.key === 'Enter') {
              setWrong(true);
              input.current?.select();
            }
            if (e.key === 'Enter') e.preventDefault();
          }
        }}
        onKeyUp={(e) => e.stopPropagation()}
      />
    </div>
  );
}
