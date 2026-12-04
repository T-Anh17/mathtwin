import type { WorkLine, WorkVocabulary } from '../types.js';
import { LabelError, splitLabels } from './labels.js';
import { fold } from './text.js';

/** A user-skipped decoration can sit inside an unfinished sentence. Never
 * bridge a skipped operation, quantity, label or doubtful alternative: those
 * may have supplied the missing mathematical context. */
export function transparentSkip(line: WorkLine, vocab: WorkVocabulary): boolean {
  return line.skipped === true && !line.missing && [line.text, ...line.alternatives].every(text => {
    const normalized = fold(text);
    if (/\d|[=+×*/:→<>≥≤?\-]|\b(?:bac|dinh|canh|nhan|chon|khoanh|duong|trinh|tong|dai|thoi|gian|lap|tu|den|toi|ve|khong|chua|sai|dung)\b/u.test(normalized)) return false;
    return (text.match(/[\p{L}\p{N}_]+/gu) ?? []).every(token => {
      if (vocab.edgeNames.some(name => fold(name) === fold(token))) return false;
      try { return splitLabels(token, vocab.vertexLabels).length === 0; }
      catch (error) { return error instanceof LabelError && error.code === 'unknown_label'; }
    });
  });
}
