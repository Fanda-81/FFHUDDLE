import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [{
    name: 'live-studio-entry',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url && /^\/live\/?(?:\?|$)/.test(request.url))
          request.url = request.url.replace(/^\/live\/?/, '/live.html');
        next();
      });
    },
    generateBundle: {
      order:'post',
      handler(_options, bundle) {
        const page = bundle['live.html'];
        if (page?.type === 'asset') this.emitFile({type:'asset',fileName:'live/index.html',source:page.source});
      },
    },
  }],
  build: {
    chunkSizeWarningLimit:700,
    rollupOptions:{
      input:{
        index:fileURLToPath(new URL('./index.html',import.meta.url)),
        live:fileURLToPath(new URL('./live.html',import.meta.url)),
      },
      output:{manualChunks(id){if(id.includes('node_modules/three/'))return 'three';}},
    },
  },
});
