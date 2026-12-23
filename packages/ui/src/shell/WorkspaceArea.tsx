import { createContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { reflowWorkspace, syncReflowKey } from '../state/layouts';
import { resizeFollowing, watchFirstOpen, windowsFollowingContent } from '../state/window-actions';
import { watchWindowsAway } from '../state/windows-away';
import type { WorkspaceSize } from './window-bounds';

export const WorkspaceAreaContext = createContext<WorkspaceSize | null>(null);

/** Un observador del área útil para todas las ventanas, incluidas escalas UI. */
export function WorkspaceArea({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<WorkspaceSize | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const w = element.clientWidth;
      const h = element.clientHeight;
      setSize((previous) => previous?.w === w && previous.h === h ? previous : { w, h });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Primera apertura de una ventana sin sitio: tamaño y posición pensados para
  // este escritorio (C-02). Solo con escritorio montado: sin él no hay área.
  useEffect(() => watchFirstOpen(), []);
  useEffect(() => watchWindowsAway(document.documentElement), []);

  // El escritorio cambió de tamaño (maximizar Orbit, abrir un panel): el layout
  // activo se recoloca para llenarlo. Va en un efecto del PADRE, así que corre
  // después de que cada ventana maximizada haya reafirmado su caja.
  useEffect(() => {
    if (!size) return;
    const following = windowsFollowingContent();
    if (!reflowWorkspace(size)) return;
    resizeFollowing(following, size);
    syncReflowKey();
  }, [size]);

  return (
    <div className="workspace" ref={ref}>
      <WorkspaceAreaContext.Provider value={size}>{children}</WorkspaceAreaContext.Provider>
    </div>
  );
}
