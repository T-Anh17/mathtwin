import type { ModelState } from './contracts.js';

/** Product preference only; the developer benchmark always uses the explicit selection. */
export function preferredHandwritingModel(models: ModelState[]): 'h' | 'h2' {
  if (models.some((model) => model.model === 'h2' && model.ready)) return 'h2';
  return models.some((model) => model.model === 'h' && model.ready) ? 'h' : 'h2';
}

/** The handwriting model that is actually usable now, or null when none is ready. */
export function readyHandwritingModel(models: ModelState[]): 'h' | 'h2' | null {
  const ready = (name: 'h' | 'h2') => models.some((model) => model.model === name && model.ready);
  return ready('h2') ? 'h2' : ready('h') ? 'h' : null;
}
