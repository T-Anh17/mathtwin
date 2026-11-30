/** Orthographic normalization only. Never repair numbers or labels. */
export function symbols(text: string): string {
  return text.normalize('NFC').replace(/[₀-₉]/gu, (s) => String(s.charCodeAt(0) - 0x2080))
    .replace(/⟶|⟹|->|[–—]/gu, '→').replace(/−/gu, '-').replace(/\+?∞|vô cùng/giu, '∞')
    .replace(/×|\*/gu, '×').replace(/(?<=\d)\s+[x.]\s+(?=\d)/gu, ' × ').replace(/\s+/gu, ' ').trim();
}
const foldCache = new Map<string, string>();
export function fold(text: string): string {
  const cached = foldCache.get(text);
  if (cached !== undefined) return cached;
  const result = symbols(text).normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/gu, 'd').toLowerCase();
  if (foldCache.size >= 8192) foldCache.clear();
  foldCache.set(text, result);
  return result;
}
export function labelKey(text: string): string { return symbols(text).toLowerCase(); }
export function escapeRegex(text: string): string { return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'); }
export function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1]! + 1, previous[j]! + 1, previous[j - 1]! + Number(a[i - 1] !== b[j - 1]));
    previous = row;
  }
  return previous[b.length]!;
}
const keywords = ('khac khoi tao doi qua tai thanh buoc duoc chon do thi co so dinh canh khuyen cac la gom tap rong khong bac cua bang tong le thanh phan lien thong '
  + 'chu trinh duong di euler hamilton ve duoc mot net theo thoa dieu kien dirac ore nen ly do bat buoc da tim thay '
  + 'do dai quang ngan nhat tu den ket qua vay kl dap an chon phuong dung sai nhan khoanh tron gan cap nhat lap lai them '
  + 'nguoi du lich hanh trinh dua thu em dem duoc liet ke '
  + 'toi minh chung ta ban nhan xet rang thay quan sat tinh ghi viet xac dinh '
  + 'da dang se vua van tat ca nhung nay tren hinh thanh chia nhu sau lan luot '
  + 'thu tim suy ra do vay kiem tra thong ke moi cuoi cung luong nhom hop khoang cach chua biet hoac hon kem chac luan' ).split(' ');
// Valid prose words must not be repaired into a different mathematical subject.
const proseWords = new Set(['chuyen']);
const keywordSet = new Set(keywords);
const spellingCache = new Map<string, string>();
/** Exact one-edit decision in linear time; full edit-distance matrices are
 * unnecessary for the spelling vocabulary's fixed distance-one rule. */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, differences = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++differences > 1) return false;
    if (a.length >= b.length) i++;
    if (b.length >= a.length) j++;
  }
  return differences + Number(i < a.length || j < b.length) === 1;
}
function correctedWord(token: string): string {
  if (keywordSet.has(token) || proseWords.has(token) || token.length < 4 || /\d/u.test(token)) return token;
  const cached = spellingCache.get(token);
  if (cached !== undefined) return cached;
  const close = [...keywordSet].filter(key => key.length >= 4 && oneEdit(token, key));
  const result = close.length === 1 ? close[0]! : token;
  if (spellingCache.size >= 2048) spellingCache.clear();
  spellingCache.set(token, result);
  return result;
}
const languageCache = new Map<string, string>();
export function language(text: string, labels: string[]): string {
  const key = JSON.stringify([text, labels]);
  const cached = languageCache.get(key);
  if (cached !== undefined) return cached;
  const protectedLabels = new Set(labels.map(labelKey));
  const result = symbols(text).replace(/[\p{L}\p{N}_]+/gu, (word) => {
    if (protectedLabels.has(labelKey(word))) return labelKey(word);
    const token = fold(word);
    return correctedWord(token);
  });
  if (languageCache.size >= 8192) languageCache.clear();
  languageCache.set(key, result);
  return result;
}
/** Near question match: folded character edit similarity >= 0.92; short lines exact. */
const questionCache = new Map<string, boolean>();
export function sameQuestion(text: string, question: string): boolean {
  const key = JSON.stringify([text, question]);
  const cached = questionCache.get(key);
  if (cached !== undefined) return cached;
  const result = nearQuestion(text, question);
  if (questionCache.size >= 8192) questionCache.clear();
  questionCache.set(key, result);
  return result;
}
function nearQuestion(text: string, question: string): boolean {
  const clean = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const a = clean(text); const b = clean(question);
  if (a === b) return true;
  const limit = Math.floor(Math.max(a.length, b.length) * 0.08);
  if (Math.min(a.length, b.length) < 20 || Math.abs(a.length - b.length) > limit) return false;
  // Banded Levenshtein, with an early exit when no prefix can reach the limit.
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i <= limit ? i : limit + 1);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(limit + 1);
    row[0] = i;
    let best = limit + 1;
    for (let j = Math.max(1, i - limit); j <= Math.min(b.length, i + limit); j++) {
      row[j] = Math.min(row[j-1]! + 1, previous[j]! + 1, previous[j-1]! + Number(a[i-1] !== b[j-1]));
      best = Math.min(best, row[j]!);
    }
    if (best > limit) return false;
    previous = row;
  }
  return previous[b.length]! <= limit;
}
