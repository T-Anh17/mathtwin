// Preserve the repository's tests and settings; relocate all test caches to D:.
import { join, resolve } from 'node:path';
import config from '../../vitest.config.ts';

const root = resolve(process.env.MATHTWIN_TRAIN_ROOT ?? 'D:/work_place/mathtwin-train');
if (!/^D:\\/iu.test(root)) throw new Error('Test caches must stay on D:');
export default {
  ...config,
  cacheDir: join(root, 'cache', 'vite'),
  test: { ...config.test, fsModuleCachePath: join(root, 'cache', 'vitest-modules') },
};
