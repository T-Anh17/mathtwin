import { fold } from './text.js';

/** Parentheses are subordinate clauses; function arguments remain in place. */
export function subordinateNotes(input: string): { main: string; notes: string[] } | undefined {
  let main = '', start = -1, depth = 0;
  const notes: string[] = [];
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if (char === '(') {
      if (!depth && /(?:\b(?:d|deg|n|l|w))\s*$/iu.test(input.slice(0, i))) {
        const end = input.indexOf(')', i);
        if (end < 0) return undefined;
        main += input.slice(i, end + 1); i = end; continue;
      }
      if (!depth) start = i;
      depth++;
    } else if (char === ')') {
      if (!depth) return undefined;
      if (!--depth) { notes.push(input.slice(start + 1, i)); main += ' '; }
    } else if (!depth) main += char;
  }
  return depth ? undefined : { main: main.trim(), notes };
}

/** Split independent predicates, never commas inside label lists or notation. */
export function assertionClauses(input: string): string[] {
  const pieces: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input[i]!;
    if ('([{'.includes(char)) depth++;
    if (')]}'.includes(char)) depth--;
    if (depth) continue;
    const sentence = char === '.' && /\s/u.test(input[i + 1] ?? '');
    const clause = char === ',' && /^\s*(?:(?:cac )?dinh\s+[^.;]+?\s+(?:deu\s+)?(?:co\s+)?bac\b|(?:cac )?canh\s+di\s+lap|(?:ta\s+)?di\s+lap)/u.test(fold(input.slice(i + 1)));
    if (!sentence && !clause) continue;
    pieces.push(input.slice(start, i).trim()); start = i + 1;
  }
  pieces.push(input.slice(start).trim());
  return pieces.filter(Boolean);
}

/** List separators outside parenthesized pairs; (X, Y) remains one item. */
export function listItems(input: string): string[] {
  const pieces: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] === '(') depth++;
    if (input[i] === ')') depth--;
    if (depth) continue;
    const separator = input.slice(i).match(/^(?:,|\s+(?:va|voi)\s+)/u);
    if (!separator) continue;
    pieces.push(input.slice(start, i).trim());
    i += separator[0].length - 1; start = i + 1;
  }
  pieces.push(input.slice(start).trim());
  return pieces;
}
