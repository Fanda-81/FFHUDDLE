/** Input/output: run this Node self-check AFTER vite build --config pwa.config.mjs.
 * Validates emitted worker precache paths and base-relative install URLs without a browser.
 */
import {readFileSync, existsSync, readdirSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const worker=readFileSync(new URL('./dist/sw.js',import.meta.url),'utf8');
assert.ok(!worker.includes('__PWA_VERSION__') && !worker.includes('__PWA_PRECACHE__'));
const handlers=new Map();
const cacheAdds=[];let cachedEntry;let networkAvailable=false;let activationRequests=0;
runInNewContext(worker,{
  URL,Response,
  self:{skipWaiting:async()=>{activationRequests++;},registration:{scope:'https://example.com/FFHUDDLE/'},addEventListener:(kind,handler)=>handlers.set(kind,handler)},
  caches:{open:async()=>({addAll:async urls=>cacheAdds.push(...urls),match:async()=>cachedEntry})},
  fetch:async()=>{if(networkAvailable)return new Response('network entry');throw new Error('offline');},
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
assert.ok(!existsSync(new URL('./dist/live.html',import.meta.url)), 'Production dist must exclude live.html');
assert.ok(!existsSync(new URL('./dist/live/index.html',import.meta.url)), 'Production dist must exclude live/index.html');
const output = new URL('./dist/', import.meta.url);
for (const file of readdirSync(output,{recursive:true})) {
  const path=file.replaceAll('\\','/');
  assert.doesNotMatch(path,/(^|\/)(live|tests?|src)(\/|$)|\.(?:map|tsx?|test\.js)$/i);
  if (path.endsWith('.js')) {
    const js=readFileSync(new URL(path,output),'utf8');
    assert.doesNotMatch(js,/LiveDirector|OwnerControlDock|TrailerDirector|trailerStage|virtualSnap|setDemoDriver|triggerTestReplay|runDevSwapTest|createOscillator|live\.html/,path);
  }
}
assert.ok(!/assets\/live-[\w-]+\.(?:js|css)/.test(html));
assert.ok(cacheAdds.every(url=>!new URL(url).pathname.includes('/assets/live-')));
assert.ok(html.includes('rel="manifest"') && html.includes('apple-touch-icon'));
console.log('PWA emitted shell, metadata, and subdirectory precache verified ('+cacheAdds.length+' entries).');

assert.equal(activationRequests,1,'ready shell must replace the old broken worker without requiring game startup');
async function navigation(){let pending;handlers.get('fetch')({request:{method:'GET',url:'https://example.com/FFHUDDLE/?quickplay=1',mode:'navigate'},respondWith:value=>pending=value});return await pending;}
cachedEntry=new Response('<html>cached game entry</html>');assert.ok((await (await navigation()).text()).includes('cached game entry'));
cachedEntry=undefined;const recovery=await navigation();assert.equal(recovery.status,503);assert.ok((await recovery.text()).includes('recover.html'));
networkAvailable=true;assert.equal(await(await navigation()).text(),'network entry');
console.log('Worker navigation verified: online, cached offline, and actionable recovery fallback.');
