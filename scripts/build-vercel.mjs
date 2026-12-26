/** Builds the console and the server into the layout Vercel deploys (Build Output API). */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { build as bundle } from 'esbuild';
import { build as buildConsole } from 'vite';

await buildConsole();
const out = '.vercel/output', fn = `${out}/functions/server.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync('dist/console', `${out}/static`, { recursive: true });
await bundle({
  entryPoints: ['src/vercel.ts'], outfile: `${fn}/index.mjs`, bundle: true, platform: 'node', format: 'esm', target: 'node24',
  external: ['@electric-sql/pglite', 'pg-native'], // the built-in database is for local work only
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f } from 'node:url'; import { dirname as __d } from 'node:path'; const require = __cr(import.meta.url), __filename = __f(import.meta.url), __dirname = __d(__filename);" },
});
for (const dir of ['evals/data', 'evals/results']) cpSync(dir, `${fn}/${dir}`, { recursive: true });
writeFileSync(`${fn}/package.json`, '{"type":"module"}');
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ['iad1'] /* beside the database: a reply needs many queries but only one trip from the customer */ }));
// The function isn't called "index", which would take over the home page. Files first (the console), then everything else goes to the app.
writeFileSync(`${out}/config.json`, JSON.stringify({ version: 3, routes: [{ handle: 'filesystem' }, { src: '/(.*)', dest: '/server' }] }));
console.log('Vercel build ready');
