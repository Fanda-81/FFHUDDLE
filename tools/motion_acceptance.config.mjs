/** Local acceptance server only. Saves bounded, named evidence in docs/motion-acceptance; never included in game build. */
import {defineConfig,mergeConfig} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';
import base from '../vite.config.ts';
const output=new URL('../docs/motion-acceptance/',import.meta.url);
export default mergeConfig(base,defineConfig({plugins:[{
  name:'local-motion-evidence',
  configureServer(server) {
    server.middlewares.use('/__motion_evidence',async(req,res,next)=>{
      if(req.method!=='POST') return next();
      try {
        let body='';for await(const chunk of req){body+=chunk;if(body.length>1200000)throw new Error('Evidence size limit');}
        const data=JSON.parse(body);
        if(!/^[a-z0-9_]+[.](png|json)$/.test(data.name))throw new Error('Invalid evidence filename');
        await mkdir(output,{recursive:true});
        if(data.name.endsWith('.png')) {
          if(!/^data:image\/png;base64,/.test(data.png))throw new Error('Expected PNG');
          await writeFile(new URL(data.name,output),Buffer.from(data.png.split(',')[1],'base64'));
        } else await writeFile(new URL(data.name,output),JSON.stringify(data.report,null,2)+'\n');
        res.setHeader('Content-Type','application/json');res.end('{"ok":true}');
      }catch(error){res.statusCode=400;res.end(String(error));}
    });
  },
}]}));
