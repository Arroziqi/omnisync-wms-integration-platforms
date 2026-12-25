/**
 * Builds the static demo of the dashboard into apps/landing/public/demo.
 *
 * `next build` with output "export" always works in ".next", whatever distDir
 * says, so building in place would overwrite the regular web build. The sources
 * are copied to a sibling folder and built there. Same depth, so relative paths
 * in the configs still resolve.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const stage = resolve(web, `../.web-demo-${process.pid}`);
const target = resolve(web, '../landing/public/demo');

// Not copied: build output, and project.json so Nx never sees a second "web".
const skip = new Set(['.next', 'out', 'node_modules', 'project.json', 'scripts']);

mkdirSync(stage, { recursive: true });
cpSync(web, stage, { recursive: true, filter: (src) => src === web || !skip.has(basename(src)) });

// The app's tsconfig also includes the generated types of the regular build.
const tsconfigPath = join(stage, 'tsconfig.json');
const tsconfig = JSON.parse(readFileSync(tsconfigPath, 'utf8'));
tsconfig.include = tsconfig.include.filter((/** @type {string} */ p) => !p.startsWith('../'));
writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2));

const env = { ...process.env, NEXT_PUBLIC_DEMO_MODE: 'true', NODE_ENV: 'production' };
// Outside an Nx task, withNx leaves the config alone instead of looking up the project.
for (const name of Object.keys(env)) if (name.startsWith('NX_TASK_')) delete env[name];

const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
const { status } = spawnSync(process.execPath, [next, 'build'], { cwd: stage, env, stdio: 'inherit' });

if (status === 0 && existsSync(join(stage, 'out', 'index.html'))) {
  rmSync(target, { recursive: true, force: true });
  renameSync(join(stage, 'out'), target);
}
rmSync(stage, { recursive: true, force: true });
process.exit(status ?? 1);
