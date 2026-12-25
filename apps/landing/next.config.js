//@ts-check

const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const { composePlugins, withNx } = require('@nx/next');
const { PHASE_PRODUCTION_BUILD } = require('next/constants');

/**
 * Nx builds the demo before this app ("dependsOn" in project.json). When
 * `next build` runs directly in this folder, as a host may do, nothing has
 * built it yet, so do that here. Next.js lists public/ after loading the config.
 *
 * @param {string} phase
 */
function ensureDemo(phase) {
  const isDirectBuild = phase === PHASE_PRODUCTION_BUILD && !process.env.NX_TASK_TARGET_TARGET;
  if (!isDirectBuild || existsSync(join(__dirname, 'public/demo/index.html'))) return;
  execFileSync(process.execPath, [join(__dirname, '../web/scripts/build-demo.mjs')], {
    stdio: 'inherit',
  });
}

/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  // Use this to set Nx-specific options
  // See: https://nx.dev/recipes/next/next-config-setup
  nx: {},

  // public/demo holds the exported dashboard: one .html file per page.
  async rewrites() {
    return {
      beforeFiles: [],
      // Checked after public files, so scripts and page data are served as they are.
      afterFiles: [
        { source: '/demo', destination: '/demo/index.html' },
        { source: '/demo/:path*', destination: '/demo/:path*.html' },
      ],
      // Records made during a demo have no file; this page explains they are gone.
      fallback: ['orders', 'products'].map((section) => ({
        source: `/demo/dashboard/${section}/:id`,
        destination: `/demo/dashboard/${section}/view.html`,
      })),
    };
  },

  async headers() {
    return [
      {
        source: '/demo/_next/static/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

/** @param {string} phase @param {any} context */
module.exports = async (phase, context) => {
  ensureDemo(phase);
  return composePlugins(...plugins)(nextConfig)(phase, context);
};
