//@ts-check

const path = require('path');
const { composePlugins, withNx } = require('@nx/next');

const isDemo = process.env.NEXT_PUBLIC_DEMO_MODE === 'true';

/**
 * @type {import('@nx/next/plugins/with-nx').WithNxOptions}
 **/
const nextConfig = {
  // Use this to set Nx-specific options
  // See: https://nx.dev/recipes/next/next-config-setup
  nx: {},

  // Always defined, because Next only inlines variables that are set. Without
  // this the check stays in the bundle and the demo code ships with it.
  env: { NEXT_PUBLIC_DEMO_MODE: String(isDemo) },

  // The demo is static files that the landing site serves under /demo.
  // Build it with `nx run web:build-demo`; see scripts/build-demo.mjs.
  // Everything else gets a self-contained server, which Dockerfile.web copies.
  ...(isDemo
    ? { output: 'export', basePath: '/demo' }
    : { output: 'standalone', outputFileTracingRoot: path.join(__dirname, '../..') }),
};

const plugins = [
  // Add more Next.js plugins to this list if needed.
  withNx,
];

module.exports = composePlugins(...plugins)(nextConfig);
