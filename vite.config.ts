import { existsSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Legacy giant character GLBs replaced at runtime by /models/characters/{animations,player-*-field,player-*-hq}.glb */
const LEGACY_CHARACTER_GLBS = [
  'assets/player-runtime.glb',
  'assets/player-runtime.opt.glb',
  'assets/player-female-runtime.glb',
  'assets/player-female-runtime.opt.glb',
  'assets/qb/male.glb',
  'assets/qb/male.opt.glb',
  'assets/qb/female.glb',
  'assets/qb/female.opt.glb',
  'assets/mocap-20261208/male.glb',
  'assets/mocap-20261208/female.glb',
];

export default defineConfig({
  plugins: [
    {
      name: 'exclude-studio-and-test-hooks',
      apply: 'build',
      enforce: 'pre',
      transform(code, id) {
        if (!id.endsWith('.ts') || !code.includes('// @studio-start')) return;
        const clean = code.replace(/^[ \t]*\/\/ @studio-start[\s\S]*?^\/\/ @studio-end\r?\n/gm, '');
        if (clean.includes('// @studio-')) this.error('Unpaired studio-only block: ' + id);
        return { code: clean, map: null };
      },
      generateBundle(_, bundle) {
        for (const entry of Object.values(bundle)) {
          if (entry.type !== 'chunk') continue;
          for (const id of Object.keys(entry.modules)) {
            if (/\/(?:src\/live|tests)\//.test(id.replaceAll('\\', '/'))) this.error('Non-game module: ' + id);
          }
        }
      },
    },
    {
      name: 'live-studio-dev-only',
      // Local dev server only: serves /live and /live.html for OBS Browser Source
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          if (request.url && /^\/live\/?(?:\?|$)/.test(request.url)) {
            request.url = request.url.replace(/^\/live\/?/, '/live.html');
          }
          next();
        });
      },
    },
    {
      name: 'exclude-legacy-character-glbs',
      apply: 'build',
      closeBundle() {
        const distDir = fileURLToPath(new URL('./dist', import.meta.url));
        for (const rel of LEGACY_CHARACTER_GLBS) {
          const full = resolve(distDir, rel);
          if (existsSync(full)) unlinkSync(full);
        }
      },
    },
  ],
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      // Production release bundle ONLY includes the main game (excludes live.html & src/live/**)
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/')) return 'three';
        },
      },
    },
  },
});
