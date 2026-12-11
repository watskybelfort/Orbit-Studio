/**
 * Los avisos sueltos que quedaban fuera de la cola (`state/toasts.ts`) ya
 * salen por ella. Se comprueba sobre el código fuente, como
 * `drop-handlers-sync.test.ts`: la regla vive en el JSX y en los imports.
 */
import { describe, expect, it } from 'vitest';
import { readSource as src } from './read-source';

describe('avisos heredados fuera de la cola', () => {
  it('«Escritorio guardado» va por toast con la clave de los layouts, sin portal propio', () => {
    const nav = src('shell/StudioNavigation.tsx');
    expect(nav).toMatch(/toast\(\{ text: tr\(`Escritorio .*dedupeKey: LAYOUT_TOAST_KEY \}\)/);
    expect(nav).not.toContain('useLayoutNotice');
    expect(nav).not.toContain('createPortal');
    expect(src('state/layouts.ts')).not.toContain('useLayoutNotice');
  });

  it('Simplificar automatización avisa por la cola, no por useBounceStore', () => {
    const auto = src('editors/automation/AutomationEditor.tsx');
    expect(auto).not.toContain('useBounceStore');
    expect(auto).toContain('toastWithUndo(');
  });

  it('el Historial no repite en línea el aviso de versiones (ya sale como toast)', () => {
    expect(src('editors/history/VersionList.tsx')).not.toContain('ver-notice');
  });

  it('App ya no tiende el puente de avisos heredados ni lee el aviso del grabador', () => {
    const app = src('App.tsx');
    expect(app).not.toContain('offLegacyNotice');
    expect(app).not.toContain('recorderNotice');
    expect(app).not.toContain('dismissRecorderNotice');
  });

  it('los campos @deprecated de aviso ya no existen en los stores', () => {
    expect(src('state/bounce.ts')).not.toMatch(/\bnotice: string \| null/);
    expect(src('state/bounce.ts')).not.toMatch(/recoveryNotice/);
    expect(src('state/project-file.ts')).not.toMatch(/\bnotice: string \| null/);
    expect(src('state/recorder.ts')).not.toMatch(/^\s*notice: string \| null/m);
  });
});
