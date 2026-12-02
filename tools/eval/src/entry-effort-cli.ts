import { fileURLToPath } from 'node:url';
import { evaluateEntryEffort } from './entry-effort.js';

const args = process.argv.slice(2), at = args.indexOf('--date');
const date = at < 0 ? new Date().toISOString().slice(0, 10) : args[at + 1];
if (!date || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) throw new Error('Ngày phải có dạng YYYY-MM-DD.');
console.log(await evaluateEntryEffort(fileURLToPath(new URL('../../../../../../../', import.meta.url)), date));
