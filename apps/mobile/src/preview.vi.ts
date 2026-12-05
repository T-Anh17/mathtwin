/** Synthetic preview transcription, matching the Dijkstra A → D sample question. */
export const previewVi = {
  title: 'Bản xem thử · Dijkstra A → D',
  work: (correct: boolean) => [
    'Khoanh tròn A.',
    'n(B) = 1 (qua A).',
    'n(C) = 1 (qua A).',
    'Khoanh tròn B.',
    `n(D) = n(B) + w(BD) = 1 + 3 = ${correct ? 4 : 5}`,
    'Khoanh tròn C.',
    'n(D) = 4 (qua C).',
    'Khoanh tròn D.',
    'Đường đi A → B → D có độ dài 4.',
    'Đáp số: 4.',
  ],
};
