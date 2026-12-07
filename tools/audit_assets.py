"""Read-only source audit; only reports under three-demo/docs are written."""
import collections, hashlib, json, os, pathlib, re, struct

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'three-demo/docs'

def glb(path):
    with path.open('rb') as f:
        magic, version, total = struct.unpack('<III', f.read(12))
        assert magic == 0x46546c67 and version == 2
        size, kind = struct.unpack('<II', f.read(8))
        d = json.loads(f.read(size))
    nodes, accessors = d.get('nodes', []), d.get('accessors', [])
    joints = sorted({j for s in d.get('skins', []) for j in s['joints']})
    parents = {child: i for i, n in enumerate(nodes) for child in n.get('children', [])}
    return {'path': path.relative_to(ROOT).as_posix(), 'bytes': total,
            'generator': d.get('asset', {}).get('generator'), 'format_up': '+Y', 'format_unit': 'meter; actual transforms require verification',
            'root_transforms': [{k: nodes[i].get(k) for k in ['name','translation','rotation','scale']} for s in d.get('scenes',[]) for i in s.get('nodes',[])],
            'skeleton': [{'name': nodes[i].get('name'), 'parent': nodes[parents[i]].get('name') if i in parents else None, 'translation': nodes[i].get('translation'), 'rotation': nodes[i].get('rotation'), 'scale': nodes[i].get('scale')} for i in joints],
            'skins': [len(s['joints']) for s in d.get('skins',[])],
            'meshes': len(d.get('meshes',[])), 'triangles_all_options': sum(accessors[p['indices']]['count']//3 if 'indices' in p else accessors[p['attributes']['POSITION']]['count']//3 for m in d.get('meshes',[]) for p in m['primitives'] if p.get('mode',4)==4),
            'materials': [{'name': m.get('name'), 'alpha_mode': m.get('alphaMode','OPAQUE'), 'double_sided': m.get('doubleSided',False), 'base_texture': m.get('pbrMetallicRoughness',{}).get('baseColorTexture')} for m in d.get('materials',[])],
            'uv_sets': sorted({k for m in d.get('meshes',[]) for p in m['primitives'] for k in p['attributes'] if k.startswith('TEXCOORD')}),
            'images': [{'name':i.get('name'), 'uri':i.get('uri'), 'mime':i.get('mimeType')} for i in d.get('images',[])],
            'animations': [{'name':a.get('name'), 'channels':len(a['channels']), 'duration':max((accessors[s['input']].get('max',[0])[0] for s in a['samplers']),default=0)} for a in d.get('animations',[])]}

def fbx(path):
    """FBX binary metadata, no geometry arrays decoded and no external importer needed."""
    b = path.read_bytes()
    if not b.startswith(b'Kaydara FBX Binary'):
        return {'format':'FBX ASCII', 'detail':'requires offline importer'}
    version = struct.unpack_from('<I',b,23)[0]; wide = version >= 7500
    fmt = '<QQQB' if wide else '<IIIB'; header = struct.calcsize(fmt)
    globals_, bones, takes = {}, [], []
    connections=[];model_names={}
    def prop(pos):
        code=chr(b[pos]);pos+=1
        sizes={'Y':('h',2),'C':('?',1),'I':('i',4),'F':('f',4),'D':('d',8),'L':('q',8)}
        if code in sizes:
            form,size=sizes[code];return struct.unpack_from('<'+form,b,pos)[0],pos+size
        if code in 'SR':
            n=struct.unpack_from('<I',b,pos)[0];pos+=4
            return (b[pos:pos+n].decode('utf-8','replace') if code=='S' else None),pos+n
        if code in 'fdlibc':
            count,encoding,n=struct.unpack_from('<III',b,pos);return None,pos+12+n
        raise ValueError('Unknown FBX property '+code)
    def walk(start,end,context='',take=None,model=None):
        pos=start
        while pos+header<=end:
            stop,count,props_len,name_len=struct.unpack_from(fmt,b,pos)
            if not stop:break
            q=pos+header;name=b[q:q+name_len].decode('utf-8','replace');q+=name_len
            values=[]
            for _ in range(count):
                value,q=prop(q);values.append(value)
            child_take=take;child_model=model
            if name=='AnimationStack':
                child_take={'name':str(values[1]).split('\x00')[0] if len(values)>1 else '', 'time_properties':{}};takes.append(child_take)
            if name=='Model' and len(values)>2:
                child_model={'id':values[0],'name':str(values[1]).split('\x00')[0],'transforms':{}}
                model_names[values[0]]=child_model['name']
                if values[2]=='LimbNode':bones.append(child_model)
            if name=='C' and len(values)>2 and values[0]=='OO':connections.append((values[1],values[2]))
            if name=='P' and len(values)>4:
                if 'GlobalSettings' in context:globals_[values[0]]=values[4:]
                if take is not None and values[0] in ['LocalStart','LocalStop','ReferenceStart','ReferenceStop']:take['time_properties'][values[0]]=values[-1]
                if model is not None and values[0] in ['Lcl Translation','Lcl Rotation','Lcl Scaling','PreRotation','PostRotation','RotationOrder']:model['transforms'][values[0]]=values[4:]
            if q<stop-header:walk(q,stop,context+'/'+name,child_take,child_model)
            if stop<=pos:break
            pos=stop
    walk(27,len(b))
    parents=dict(connections)
    for bone in bones:bone['parent']=model_names.get(parents.get(bone['id']))
    for take in takes:
        props=take['time_properties'];take['duration_seconds']=(props.get('LocalStop',0)-props.get('LocalStart',0))/46186158000
    return {'format':'FBX binary','version':version,'global_settings':globals_,'limb_nodes':bones,'takes':takes,'sha256':hashlib.sha256(b).hexdigest()}

def main():
    OUT.mkdir(exist_ok=True)
    counts=collections.Counter();sizes=collections.Counter();models=[]
    skip={'.git','.godot','build','node_modules','dist','web-demo'}
    for current,dirs,files in os.walk(ROOT):
        dirs[:]=[d for d in dirs if d not in skip and not (pathlib.Path(current)==ROOT and d=='three-demo')]
        for name in files:
            p=pathlib.Path(current)/name;ext=p.suffix.lower()
            if ext not in {'.glb','.gltf','.fbx','.blend','.scn','.obj'}:continue
            counts[ext]+=1;sizes[ext]+=p.stat().st_size
            if ext=='.glb':
                try:
                    entry=glb(p);entry['classification']='retired' if 'retired_motion_' in str(p) else 'lab_or_editing' if p.parts[len(ROOT.parts)] in ['art','tools'] else 'runtime_source';models.append(entry)
                except Exception as e:models.append({'path':str(p),'error':str(e)})
    data=(ROOT/'scripts/football_motion_data.gd').read_text(encoding='utf-8')
    active=[]
    for clip,body in re.findall(r'"(FB_[a-f0-9]+)": \{(.*?)\n\t\}',data,re.S):
        entry={'id':clip}
        for key,value in re.findall(r'"(\w+)": ("[^"]*"|[0-9.]+)',body):entry[key]=json.loads(value)
        p=pathlib.Path(entry['source']);entry['exists']=p.exists()
        if p.exists():
            entry['fbx']=fbx(p);entry['fingerprint_matches']=entry['sha256']==entry['fbx']['sha256']
        active.append(entry)
    result={'scope':'Workspace excluding engine cache, build output, previous web export and new prototype; plus registered external FBX sources', 'formats':dict(counts),'bytes_by_format':dict(sizes),'models':models,'active_football_clips':active,'runtime_adapter':glb(ROOT/'three-demo/public/assets/player-runtime.glb')}
    (OUT/'asset-audit.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    lines=['FF / FIRST STEP ASSET AUDIT','Generated from actual files. Geometry totals include mutually exclusive options.','', 'Formats: '+str(dict(counts)),f'Active football clips: {len(active)}; source files present: {sum(e["exists"] for e in active)}; matching hashes: {sum(e.get("fingerprint_matches",False) for e in active)}','', 'ACTIVE CLIP LIST: id | label | duration | selected take | root policy | event frame (0=estimated)']
    lines += [f'{e["id"]} | {e["label"]} | {e["length"]:.3f}s | {e["take"]} | {e["policy"]} | {e["event_frame"]}' for e in active]
    lines += ['', 'MODEL SUMMARY: path | skin joints | triangles (all options) | materials | embedded clips']
    lines += [f'{e["path"]} | {e.get("skins")} | {e.get("triangles_all_options")} | {[m["name"] for m in e.get("materials",[])]} | {[a["name"] for a in e.get("animations",[])]}' for e in models if e.get('classification')=='runtime_source']
    (OUT/'asset-audit.txt').write_text('\n'.join(lines),encoding='utf-8')
    print(f'AUDIT_OK models={len(models)} active={len(active)} hashes={sum(e.get("fingerprint_matches",False) for e in active)}')
if __name__=='__main__':main()
