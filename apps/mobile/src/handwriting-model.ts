import type { ModelState } from './contracts.js';

/** Product preference only; the developer benchmark always uses the explicit selection. */
export function preferredHandwritingModel(models: ModelState[]): 'h' | 'h2' {
  if (models.some((model) => model.model === 'h2' && model.ready)) return 'h2';
  return models.some((model) => model.model === 'h' && model.ready) ? 'h' : 'h2';
}
