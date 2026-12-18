/**
 * `npm run ci:status` con las Actions desactivadas (auditoría 05-H16): dice
 * que la CI está apagada y la verificación es local, en vez de culpar a `gh`.
 */

import { describe, expect, it } from 'vitest';
import { CI_DISABLED_MESSAGE, ciWorkflowDisabled, looksLikeMissingWorkflow } from './ci-status';

describe('ci-status sin Actions', () => {
  it('lee el estado del workflow CI de `gh workflow list`', () => {
    expect(ciWorkflowDisabled('[{"name":"CI","state":"disabled_manually"},{"name":"Release","state":"active"}]')).toBe(true);
    expect(ciWorkflowDisabled('[{"name":"CI","state":"active"}]')).toBe(false);
    expect(ciWorkflowDisabled('[]')).toBe(false);
    expect(ciWorkflowDisabled('no es json')).toBe(false);
  });

  it('reconoce el error de gh run list con el workflow ausente', () => {
    expect(looksLikeMissingWorkflow('Command failed — could not find any workflows named CI')).toBe(true);
    expect(looksLikeMissingWorkflow('gh: To get started with GitHub CLI, please run: gh auth login')).toBe(false);
  });

  it('el mensaje manda a la verificación local', () => {
    expect(CI_DISABLED_MESSAGE).toContain('npm run typecheck && npm run test');
  });
});
