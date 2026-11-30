import { vocabularyOf } from '@mathtwin/work';
import type { ProblemSpec } from '@mathtwin/core';
import type { Session } from './types.js';

/** Retain every supplied page of question text across OCR and regrading. */
export function sessionVocabulary(session: Pick<Session, 'problemRead' | 'workLines'>, spec: ProblemSpec) {
  return vocabularyOf(spec, [
    ...(session.problemRead?.drafts.flatMap(draft => draft.question?.rawText ? [draft.question.rawText] : []) ?? []),
    ...session.workLines.filter(line => line.region === 'question').map(line => line.text),
  ]);
}
