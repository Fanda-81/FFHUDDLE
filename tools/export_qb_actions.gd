extends SceneTree
## Offline adapter only. The browser ships GLB + JSON, never the Godot runtime.
const OUT := "C:/Users/fanda/.codex/worktrees/codex-logic/FFHUDDLE/public/assets/qb/"
const SOURCE_OUT := "res://three-demo/source-assets/"
func _initialize() -> void: call_deferred("run")
func _attach_male_hairs(model: Node3D, rig: Skeleton3D) -> void:
	var head_idx := rig.find_bone("mixamorig_Head")
	if head_idx < 0: head_idx = rig.find_bone("mixamorig:Head")
	if head_idx < 0: return
	var src_node: Node3D = load("res://assets/models/characters/new_male_player.glb").instantiate()
	var head_attach := BoneAttachment3D.new()
	head_attach.name = "WD_MaleHairMount"
	head_attach.bone_name = rig.get_bone_name(head_idx)
	rig.add_child(head_attach)
	head_attach.owner = model
	var head_rest: Transform3D = rig.get_bone_global_rest(head_idx)
	var hair_map := {
		"发型1": "WD_MaleHair1",
		"头发01": "WD_MaleHair2",
		"发型3": "WD_MaleHair3",
		"发型4": "WD_MaleHair4",
		"hair07": "WD_MaleHair5",
		"hair11": "WD_MaleHair6"
	}
	for src_mesh: MeshInstance3D in src_node.find_children("*", "MeshInstance3D", true, false):
		var src_name := str(src_mesh.name)
		if not hair_map.has(src_name) or src_mesh.mesh == null: continue
		var mi := MeshInstance3D.new()
		mi.name = hair_map[src_name]
		mi.mesh = src_mesh.mesh.duplicate()
		mi.transform = head_rest.affine_inverse()
		head_attach.add_child(mi)
		mi.owner = model
	src_node.free()

func _build_actor(scene_path: String, keep: Array, mapping: Dictionary, out_path: String, collect_report: bool, add_male_hairs: bool) -> Dictionary:
	var model: Node3D=load(scene_path).instantiate()
	root.add_child(model)
	for mesh in model.find_children("*","MeshInstance3D",true,false):
		if str(mesh.name) not in keep: mesh.free()
	for ap in model.find_children("*","AnimationPlayer",true,false): ap.free()
	for mesh in model.find_children("*","MeshInstance3D",true,false): mesh.material_override=StandardMaterial3D.new()
	var rig: Skeleton3D=MixamoRetarget._find_skeleton(model)
	assert(rig!=null)
	if add_male_hairs: _attach_male_hairs(model, rig)
	var player := AnimationPlayer.new(); model.add_child(player); player.owner=model
	var library := AnimationLibrary.new(); player.add_animation_library("",library)
	var report := {"version":1,"unit":"meter","up":"+Y","forward":"+Z","model_source":scene_path.trim_prefix("res://"),"clips":[]}
	for name in mapping:
		rig.reset_bone_poses()
		var clip: Animation=AnimLibrary.load_clip(mapping[name],rig,str(model.get_path_to(rig)))
		assert(clip!=null,"Missing "+name)
		if name=="snap":
			# Web-only slice: resample source before replacing keys; never mutate a sorted track in place.
			var full: Animation=clip
			clip=Animation.new(); clip.length=full.length-69.0/30.0
			for meta in full.get_meta_list(): clip.set_meta(meta,full.get_meta(meta))
			clip.set_meta("football_roots",full.get_meta("football_roots",[]).slice(138))
			for track in full.get_track_count():
				var type := full.track_get_type(track)
				if type not in [Animation.TYPE_POSITION_3D,Animation.TYPE_ROTATION_3D,Animation.TYPE_SCALE_3D]: continue
				var dest := clip.add_track(type);clip.track_set_path(dest,full.track_get_path(track))
				for frame in ceili(clip.length*60)+1:
					var time := minf(frame/60.0,clip.length)
					var value: Variant
					if type==Animation.TYPE_POSITION_3D: value=full.position_track_interpolate(track,time+69.0/30.0)
					elif type==Animation.TYPE_ROTATION_3D: value=full.rotation_track_interpolate(track,time+69.0/30.0)
					else: value=full.scale_track_interpolate(track,time+69.0/30.0)
					clip.track_insert_key(dest,time,value)
		var roots: Array=clip.get_meta("football_roots",[])
		var root_yaw := []
		var path := []
		for i in roots.size(): path.append([roots[i].x,roots[i].z])
		# In-place bake; retain root path as data, applied once by the numeric sim.
		var hips := rig.find_bone("mixamorig_Hips")
		var inverse := MixamoRetarget._hips_parent_basis(rig,hips).inverse()
		if not roots.is_empty() and clip.get_meta("football_policy","")=="travel":
			for track in clip.get_track_count():
				if clip.track_get_type(track)!=Animation.TYPE_POSITION_3D or not str(clip.track_get_path(track)).ends_with("Hips"): continue
				for key in clip.track_get_key_count(track):
					var sample := clampi(roundi(clip.track_get_key_time(track,key)*60),0,roots.size()-1)
					clip.track_set_key_value(track,key,clip.track_get_key_value(track,key)-inverse*roots[sample])
		# Cuts and BackTurn have one yaw owner, the body. Extract only horizontal rotation.
		if name in ["cut_left","cut_right","back_turn"]:
			var parent_basis := MixamoRetarget._hips_parent_basis(rig,hips)
			for track in clip.get_track_count():
				if clip.track_get_type(track)!=Animation.TYPE_ROTATION_3D or not str(clip.track_get_path(track)).ends_with("Hips"): continue
				var initial := parent_basis*Basis(clip.rotation_track_interpolate(track,0))
				for i in ceili(clip.length*60)+1:
					var current := parent_basis*Basis(clip.rotation_track_interpolate(track,minf(i/60.0,clip.length)))
					var direction := current*initial.inverse()*Vector3.BACK
					root_yaw.append(atan2(direction.x,direction.z))
				for key in clip.track_get_key_count(track):
					var q: Quaternion=clip.track_get_key_value(track,key)
					var sample := clampi(roundi(clip.track_get_key_time(track,key)*60),0,root_yaw.size()-1)
					var corrected := parent_basis.inverse()*Basis(Vector3.UP,-root_yaw[sample])*parent_basis*Basis(q)
					clip.track_set_key_value(track,key,corrected.orthonormalized().get_rotation_quaternion())
		# Selected gameplay slices may retain keys beyond Animation.length; exclude those keys.
		for track in clip.get_track_count():
			for key in range(clip.track_get_key_count(track)-1,-1,-1):
				if clip.track_get_key_time(track,key)>clip.length+0.00001: clip.track_remove_key(track,key)
		clip.loop_mode=Animation.LOOP_LINEAR if name in ["idle","jog","run","backpedal","wr_stance","cb_stance","reveal_1","reveal_2","reveal_3","reveal_4"] else Animation.LOOP_NONE
		library.add_animation(name,clip)
		if collect_report:
			report.clips.append({"name":name,"source_clip":mapping[name],"length":clip.length,"loop":name in ["idle","jog","run","backpedal","wr_stance","cb_stance","reveal_1","reveal_2","reveal_3","reveal_4"],"root_hz":60,"root_path":path,"root_yaw":root_yaw,"source":AnimLibrary.FOOTBALL.entry(mapping[name]),"event_seconds":(10.0/30.0 if name=="snap" else clip.get_meta("football_event",-1)),"event_estimated":clip.get_meta("football_event_estimated",false),"release_yaw":clip.get_meta("football_release_yaw",0.0),"interrupt_after":0.72 if name=="juke" else 0.8})
	player.stop(); rig.reset_bone_poses(); rig.force_update_all_bone_transforms()
	var document := GLTFDocument.new(); var gltf := GLTFState.new()
	var error := document.append_from_scene(model,gltf)
	assert(error==OK,"append GLTF "+str(error))
	error=document.write_to_filesystem(gltf,out_path)
	assert(error==OK,"write GLTF "+str(error))
	print("THREE_EXPORT_MODEL ",out_path," clips=",mapping.size()," bones=",rig.get_bone_count())
	model.free()
	return report


func run() -> void:
	DirAccess.make_dir_recursive_absolute(OUT)
	var state: Dictionary=AnimLibrary.FOOTBALL.state_clips()
	var mapping := {"qb_snap":state.QBIdle,"qb_signal":state.QBSignal,"qb_motion":state.QBMotion,"qb_drop":state.Drop,"pass_left":state.PassLeft,"pass_right":state.PassRight,"lob_pass_2":state.LobPass2}
	var male := _build_actor("res://assets/models/generated/wardrobe/reference_default/wardrobe.glb",["WD_Gloves"],mapping,OUT+"male.glb",true,false)
	_build_actor("res://assets/models/generated/wardrobe/female_reference/wardrobe.glb",["WD_Gloves"],mapping,OUT+"female.glb",false,false)
	var file := FileAccess.open(OUT+"motion.json",FileAccess.WRITE)
	file.store_string(JSON.stringify(male,"  "));file.close()
	print("QB_EXPORT_OK")
	quit()

