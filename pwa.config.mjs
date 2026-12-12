/** Build adapter: npx vite build --config pwa.config.mjs.
 * Input: existing Vite config + root manifest/worker/icons. Output: dist PWA files + injected HTML metadata.
 * Keeps the shared index.html, main.ts and vite.config.ts untouched; Gemini opts in at build integration.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig, mergeConfig } from 'vite';
import baseConfig from './vite.config.ts';
const source = (path) => readFileSync(new URL(path,import.meta.url));
const pwa = {
  name:'ffhuddle-pwa',
  transformIndexHtml: {
    order:'post',
    handler: (html, context) => {
      if (context.path.endsWith("live.html")) return [];
      const rewritten = html
        .replaceAll('href="/manifest.json"', 'href="./manifest.json"')
        .replaceAll('href="/pwa-icon-180.png"', 'href="./pwa-icon-180.png"')
        .replaceAll('href="/pwa-icon-192.png"', 'href="./pwa-icon-192.png"');
      const tags = [];
      if (!rewritten.includes('rel="icon"')) tags.push({tag:'link',attrs:{rel:'icon',type:'image/png',sizes:'192x192',href:'./pwa-icon-192.png'},injectTo:'head'});
      if (!rewritten.includes('rel="manifest"')) tags.push({tag:'link',attrs:{rel:'manifest',href:'./manifest.json'},injectTo:'head'});
      if (!rewritten.includes('rel="apple-touch-icon"')) tags.push({tag:'link',attrs:{rel:'apple-touch-icon',href:'./pwa-icon-180.png'},injectTo:'head'});
      if (!rewritten.includes('apple-mobile-web-app-capable')) tags.push({tag:'meta',attrs:{name:'apple-mobile-web-app-capable',content:'yes'},injectTo:'head'});
      if (!rewritten.includes('apple-mobile-web-app-status-bar-style')) tags.push({tag:'meta',attrs:{name:'apple-mobile-web-app-status-bar-style',content:'black-translucent'},injectTo:'head'});
      return { html: rewritten, tags };
    },
  },
  generateBundle(_options,bundle) {
    const index = Object.values(bundle).find(item=>item.type==='chunk'&&item.isEntry&&item.facadeModuleId?.replaceAll('\\','/').endsWith('/index.html'));
    const assets=new Set();
    const include=name=>{
      if(assets.has(name))return;
      assets.add(name);
      const chunk=bundle[name];
      if(chunk?.type==='chunk'){
        for(const css of chunk.viteMetadata?.importedCss??[])assets.add(css);
        for(const dependency of [...chunk.imports,...chunk.dynamicImports])include(dependency);
      }
    };
    if(!index)throw new Error('Missing game entry for PWA precache');
    include(index.fileName);
    const shell = ['index.html','manifest.json','pwa-icon-192.png','pwa-icon-512.png',...assets];
    const manifest = source('./manifest.json'), worker = source('./sw.js');
    const digest = createHash('sha256').update(manifest).update(worker);
    for (const name of Object.keys(bundle).sort()) {
      const item = bundle[name];
      digest.update(name).update(item.type === 'chunk' ? item.code : item.source);
    }
    for (const size of [180,192,512]) digest.update(source('./pwa-icon-'+size+'.png'));
    const version = digest.digest('hex').slice(0,16);
    this.emitFile({type:'asset',fileName:'manifest.json',source:manifest});
    this.emitFile({type:'asset',fileName:'sw.js',source:worker.toString().replace('__PWA_VERSION__',version).replace('/*__PWA_PRECACHE__*/ []',JSON.stringify(shell))});
    for (const size of [180,192,512]) this.emitFile({type:'asset',fileName:'pwa-icon-'+size+'.png',source:source('./pwa-icon-'+size+'.png')});
  },
};
export default mergeConfig(baseConfig,defineConfig({plugins:[pwa]}));
