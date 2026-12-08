import{readFileSync}from'node:fs';import{createHash}from'node:crypto';import{spawnSync}from'node:child_process';
const manifest=JSON.parse(readFileSync('public/assets/mobile-assets.json','utf8'));
for(const item of manifest.files){for(const [path,expected]of [[item.source,item.sourceSha256],[item.output,item.sha256]]){const bytes=readFileSync(path);if(createHash('sha256').update(bytes).digest('hex')!==expected)throw new Error('Mobile compression stale: '+path);}}
const r=spawnSync(process.execPath,['--import','tsx','tools/prepare_runtime.ts'],{stdio:'inherit',env:{...process.env,FF_MOBILE_ASSETS:'1'}});if(r.status!==0)process.exit(r.status??1);
