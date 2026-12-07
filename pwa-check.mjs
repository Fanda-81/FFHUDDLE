/** Input/output: run this Node self-check AFTER vite build --config pwa.config.mjs.
 * Validates emitted worker precache paths and base-relative install URLs without a browser.
 */
import {readFileSync, existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const worker=readFileSync(new URL('./dist/sw.js',import.meta.url),'utf8');
assert.ok(!worker.includes('__PWA_VERSION__') && !worker.includes('__PWA_PRECACHE__'));
const handlers=new Map();
const cacheAdds=[];
runInNewContext(worker,{
  URL,Response,
  self:{registration:{scope:'https://example.com/FFHUDDLE/'},addEventListener:(kind,handler)=>handlers.set(kind,handler)},
  caches:{open:async()=>({addAll:async urls=>cacheAdds.push(...urls)})},
});
let installed;
handlers.get('install')({waitUntil:promise=>installed=promise});
await installed;
assert.ok(cacheAdds.length>=6);
for(const url of cacheAdds) {
  const parsed=new URL(url);
  assert.ok(parsed.pathname.startsWith('/FFHUDDLE/'));
  const relative=parsed.pathname.slice('/FFHUDDLE/'.length);
  assert.ok(existsSync(new URL('./dist/'+relative,import.meta.url)), 'Missing precache '+relative);
}
assert.ok(cacheAdds.some(url=>url.endsWith('.js')));
assert.ok(cacheAdds.every(url=>!url.endsWith('.glb')));
const html=readFileSync(new URL('./dist/index.html',import.meta.url),'utf8');
assert.ok(html.includes('rel="manifest"') && html.includes('apple-touch-icon'));
console.log('PWA emitted shell, metadata, and subdirectory precache verified ('+cacheAdds.length+' entries).');
