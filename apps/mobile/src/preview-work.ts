import type { TextLine } from '@mathtwin/reader';
import { previewVi } from './preview.vi.js';

export type PreviewWork = 'sai' | 'dung';
export function previewWorkVariant(search: string): PreviewWork {
  return new URLSearchParams(search).get('bl') === 'dung' ? 'dung' : 'sai';
}

/** Image and transcription share measured row geometry; never mark unrelated sample ink. */
export function previewWorkLines(variant: PreviewWork): TextLine[] {
  return previewVi.work(variant === 'dung').map((text, i) => ({ text, conf: 1, alternatives: [], struck: false,
    region: 'solution', regionConf: 1, box: [40, (100 + i * 64 - 30) / .9, 960, (100 + i * 64 + 10) / .9] }));
}

export function previewWorkImage(variant: PreviewWork): string {
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const rows = previewWorkLines(variant).map((line, i) => `<text x="48" y="${100 + i * 64}">${escape(line.text)}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="900" viewBox="0 0 1000 900"><rect width="1000" height="900" fill="white"/><g font-family="Arial, sans-serif" fill="#171717"><text x="48" y="38" font-size="20">${escape(previewVi.title)}</text><g font-size="28">${rows}</g></g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Capture a PNG so the normal photo validation/storage path remains in use. */
export async function capturePreviewWork(variant: PreviewWork): Promise<string> {
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve(); image.onerror = () => reject({ code: 'image_invalid' }); image.src = previewWorkImage(variant);
  });
  const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 900;
  const context = canvas.getContext('2d'); if (!context) throw { code: 'image_invalid' };
  context.drawImage(image, 0, 0);
  return canvas.toDataURL('image/png');
}
