import { existsSync } from 'node:fs';

/** Finds a file that ships with the app, whether we run from source or as one bundled file. */
export function asset(path: string): URL {
  const besideBundle = new URL(`./${path}`, import.meta.url);
  return existsSync(besideBundle) ? besideBundle : new URL(`../${path}`, import.meta.url);
}
