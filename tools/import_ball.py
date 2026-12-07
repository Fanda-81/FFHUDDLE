import bpy, os, json, hashlib
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
src=r'D:\3D资产合集\nfl ball\source\NFL ball.fbx'
out=r'C:\Users\fanda\.codex\worktrees\codex-logic\FFHUDDLE\public\assets\football'
os.makedirs(out,exist_ok=True)
bpy.ops.import_scene.fbx(filepath=src)
meshes=[o for o in bpy.context.scene.objects if o.type=='MESH']
print('BALL_MESHES',[(o.name,len(o.data.vertices),list(o.dimensions)) for o in meshes])
for o in meshes:
 o.data.materials.clear()
bpy.ops.export_scene.gltf(filepath=out+'/nfl_ball.glb',export_format='GLB',export_animations=False,export_materials='NONE')
tex=r'D:\3D资产合集\nfl ball\textures'
for name,key in [('American_Soccer_Ball_lambert1_BaseColor.10.png','basecolor'),('American_Soccer_Ball_lambert1_Normal.1001.png','normal'),('American_Soccer_Ball_lambert1_Roughness.10.png','roughness')]:
 im=bpy.data.images.load(os.path.join(tex,name));im.scale(1024,1024);im.filepath_raw=out+'/'+key+'.png';im.file_format='PNG';im.save()
json.dump({'source':src,'sha256':hashlib.sha256(open(src,'rb').read()).hexdigest(),'lengthMetres':0.285},open(out+'/source.json','w'),indent=2)
