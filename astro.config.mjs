import { defineConfig } from 'astro/config';

// SITE and BASE are set in CI for GitHub Pages (https://<user>.github.io/<repo>/).
export default defineConfig({
  site: process.env.SITE ?? 'http://localhost:4321',
  base: process.env.BASE ?? '/',
  output: 'static',
});
