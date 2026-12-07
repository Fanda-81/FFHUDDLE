"""Lossless primitive batching for the verified uniform only. Source GLB stays read-only.
No decimation, UV changes, weight reduction, texture recompression or skeleton edits.
"""
import copy,hashlib,json,pathlib,struct
BASE=pathlib.Path(__file__).resolve().parents[1]
SOURCE=BASE/'source-assets/player.glb'
OUT=BASE/'public/assets/player-runtime.glb'
blob=SOURCE.read_bytes();json_size=struct.unpack_from('<I',blob,12)[0];d=json.loads(blob[20:20+json_size]);binary=bytearray(blob[28+json_size:])
assert len(d['buffers'])==1 and all('sparse' not in a for a in d['accessors'])
sizes={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};widths={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def raw_accessor(index):
    a=d['accessors'][index];v=d['bufferViews'][a['bufferView']];size=sizes[a['componentType']]*widths[a['type']];start=v.get('byteOffset',0)+a.get('byteOffset',0);stride=v.get('byteStride',size)
    return b''.join(binary[start+i*stride:start+i*stride+size] for i in range(a['count']))
def append_accessor(data,template,count):
    while len(binary)%4:binary.append(0)
    view=len(d['bufferViews']);d['bufferViews'].append({'buffer':0,'byteOffset':len(binary),'byteLength':len(data)});binary.extend(data)
    a={k:copy.deepcopy(v) for k,v in template.items() if k not in ['bufferView','byteOffset','count','min','max','name']};a.update(bufferView=view,count=count)
    index=len(d['accessors']);d['accessors'].append(a);return index
parents={child:i for i,n in enumerate(d['nodes']) for child in n.get('children',[])}
tops=['WD_ShortArmsL','WD_ShortArmsR','WD_ShortCollar']
selected=[(i,n) for i,n in enumerate(d['nodes']) if n.get('name') in tops]
assert len(selected)==3,'Expected the reviewed three-part under-shirt'
assert len({parents[i] for i,_ in selected})==1
assert len({n['skin'] for _,n in selected})==1
assert all(not any(k in n for k in ['matrix','translation','rotation','scale']) for _,n in selected),'Nonidentity mesh transforms need a dedicated bake'
before_primitives=sum(len(m['primitives']) for m in d['meshes']);before_indices=sum(d['accessors'][p['indices']]['count'] for m in d['meshes'] for p in m['primitives'])
groups={}
for _,node in selected:
    for primitive in d['meshes'][node['mesh']]['primitives']:
        assert primitive.get('mode',4)==4 and 'targets' not in primitive
        schema=tuple((name,d['accessors'][index]['componentType'],d['accessors'][index]['type'],d['accessors'][index].get('normalized',False)) for name,index in sorted(primitive['attributes'].items()))
        key=(primitive['material'],schema);groups.setdefault(key,[]).append((node['name'],primitive))
primitives=[];source_ranges=[]
for (material,_),parts in groups.items():
    attributes={};total=sum(d['accessors'][p['attributes']['POSITION']]['count'] for _,p in parts)
    for name in parts[0][1]['attributes']:
        accessors=[p['attributes'][name] for _,p in parts];assert all(d['accessors'][a]['count']==d['accessors'][p['attributes']['POSITION']]['count'] for a,(_,p) in zip(accessors,parts))
        raw=b''.join(raw_accessor(a) for a in accessors);new=append_accessor(raw,d['accessors'][accessors[0]],total)
        for limit,func in [('min',min),('max',max)]:
            if all(limit in d['accessors'][a] for a in accessors):d['accessors'][new][limit]=[func(d['accessors'][a][limit][i] for a in accessors) for i in range(widths[d['accessors'][new]['type']])]
        assert raw_accessor(new)==raw,'Attribute bytes changed';attributes[name]=new
    indices=[];offset=0
    for node,p in parts:
        a=d['accessors'][p['indices']];fmt={5121:'B',5123:'H',5125:'I'}[a['componentType']];old=[v[0] for v in struct.iter_unpack('<'+fmt,raw_accessor(p['indices']))]
        indices.extend(v+offset for v in old);count=d['accessors'][p['attributes']['POSITION']]['count'];source_ranges.append({'material':material,'node':node,'vertexStart':offset,'vertexCount':count,'indexCount':len(old)});offset+=count
    component=5123 if total<65536 else 5125;fmt='H' if component==5123 else 'I';raw=struct.pack('<'+fmt*len(indices),*indices);index=append_accessor(raw,{'componentType':component,'type':'SCALAR'},len(indices))
    primitives.append({'attributes':attributes,'indices':index,'material':material,'mode':4})
target=selected[0][1];target['name']='WD_Uniform';target['mesh']=len(d['meshes']);d['meshes'].append({'name':'WD_Uniform','primitives':primitives})
for _,node in selected[1:]:node.pop('mesh');node.pop('skin',None)
# Drop unused mesh, accessor and buffer view records. Texture and animation data remain exact.
used_meshes=sorted({n['mesh'] for n in d['nodes'] if 'mesh' in n});mesh_map={old:i for i,old in enumerate(used_meshes)}
d['meshes']=[d['meshes'][i] for i in used_meshes]
for n in d['nodes']:
    if 'mesh' in n:n['mesh']=mesh_map[n['mesh']]
used=set()
for m in d['meshes']:
    for p in m['primitives']:used.update(p['attributes'].values());used.add(p['indices'])
for a in d.get('animations',[]):
    for s in a['samplers']:used.update([s['input'],s['output']])
for s in d['skins']:used.add(s['inverseBindMatrices'])
accessor_map={old:i for i,old in enumerate(sorted(used))};d['accessors']=[d['accessors'][i] for i in sorted(used)]
for m in d['meshes']:
    for p in m['primitives']:p['attributes']={name:accessor_map[i] for name,i in p['attributes'].items()};p['indices']=accessor_map[p['indices']]
for a in d.get('animations',[]):
    for s in a['samplers']:s['input']=accessor_map[s['input']];s['output']=accessor_map[s['output']]
for s in d['skins']:s['inverseBindMatrices']=accessor_map[s['inverseBindMatrices']]
views=sorted({a['bufferView'] for a in d['accessors']}|{i['bufferView'] for i in d.get('images',[]) if 'bufferView' in i});view_map={old:i for i,old in enumerate(views)};new_views=[];packed=bytearray()
for old in views:
    v=copy.deepcopy(d['bufferViews'][old]);start=v.get('byteOffset',0);data=binary[start:start+v['byteLength']]
    while len(packed)%4:packed.append(0)
    v['byteOffset']=len(packed);v['buffer']=0;new_views.append(v);packed.extend(data)
d['bufferViews']=new_views
for a in d['accessors']:a['bufferView']=view_map[a['bufferView']]
for i in d.get('images',[]):
    if 'bufferView' in i:i['bufferView']=view_map[i['bufferView']]
d['buffers']=[{'byteLength':len(packed)}]
after_indices=sum(d['accessors'][p['indices']]['count'] for m in d['meshes'] for p in m['primitives']);assert after_indices==before_indices
report={'sourceSha256':hashlib.sha256(blob).hexdigest(),'sourceBytes':len(blob),'beforePrimitives':before_primitives,'afterPrimitives':sum(len(m['primitives']) for m in d['meshes']),'triangles':after_indices//3,'uniformRanges':source_ranges,'note':'Exact attribute concatenation, index offset only; original source, images, skeleton and animation preserved. Shoes and flags remain separate.'}
d.setdefault('asset',{})['extras']={'ffBatchSourceSha256':report['sourceSha256']}
text=json.dumps(d,separators=(',',':'),ensure_ascii=False).encode('utf-8');text+=b' '*((-len(text))%4);packed.extend(b'\x00'*((-len(packed))%4));out=struct.pack('<III',0x46546c67,2,28+len(text)+len(packed))+struct.pack('<II',len(text),0x4e4f534a)+text+struct.pack('<II',len(packed),0x004e4942)+packed
OUT.write_bytes(out);report['runtimeBytes']=len(out);report['runtimeSha256']=hashlib.sha256(out).hexdigest();(BASE/'docs/player-batch-report.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
print('BATCH_OK primitives=%d->%d triangles=%d bytes=%d->%d'%(report['beforePrimitives'],report['afterPrimitives'],report['triangles'],len(blob),len(out)))
