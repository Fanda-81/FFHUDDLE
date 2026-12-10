extends SceneTree
## Run from the Godot project root with --headless --script three-demo/tools/export_godot_actions.gd.
## Exports animation tracks only. No duplicate skeleton, meshes, textures or Godot runtime.
const WEB := "res://three-demo/public/assets/"
const OUT := WEB + "godot-motion-v1/"
const FOOTBALL := preload("res://scripts/football_motion_set.gd")
const LAB := preload("res://scripts/motion_lab_library.gd")
const LABELS := preload("res://scripts/motion_review_catalog.gd")
const ACTIVE := {
	"catch_turn": ["接中球转身（5帧接球）", "转身接中球"],
	"catch_low_alt": ["接低球2", "低球接球 2"],
	"catch_jump_alt": ["接高球（39帧接球）", "跳接高球 2"],
	"catch_jump_open": ["空位接高球（21帧接球）", "空位跳接"],
	"catch_one_left": ["单手接高球", "左手接高球", 14, true],
	"catch_dive_left": ["FlatDiveLeft", "左飞身接球", 25],
	"catch_dive_right": ["FlatDiveRight", "右飞身接球", 25],
	"catch_sideline_left": ["边线接球控制", "左边线接球", 21, true],
	"catch_sideline_right": ["边线接球控制", "右边线接球", 21],
	"catch_cut_left": ["向左90度变向接球（最后一帧接球）", "左切接球", -2],
	"catch_cut_right": ["向右90度变向接球（最后一帧接球）", "右切接球", -2],
}
const MODELS := {
	"male": "res://assets/models/generated/wardrobe/reference_default/wardrobe.glb",
	"female": "res://assets/models/generated/wardrobe/female_reference/wardrobe.glb",
}
const HZ := 30.0
var failed := false

func _initialize() -> void:
	call_deferred("run")

func source_id(source: String) -> String:
	return source if AnimLibrary.has_clip(source) else FOOTBALL.id(source)

func run() -> void:
	DirAccess.make_dir_recursive_absolute(OUT)
	var deployed := {}
	for sub in ["motion.json", "qb/motion.json", "mocap-20261208/motion.json"]:
		var manifest: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(WEB + sub))
		for clip: Dictionary in manifest.clips:
			# The runtime aliases catch to the new forward clip. Export the historical turn separately.
			if clip.name != "catch" and not str(clip.name).begins_with("reveal_"):
				deployed[clip.source_clip] = clip.name
	var active := {}
	for name: String in ACTIVE:
		var config: Array = ACTIVE[name]
		active[name] = config.duplicate()
		active[name][0] = source_id(config[0])
		if config.size() < 4 or not config[3]:
			deployed[active[name][0]] = name
	var extras := {}
	var catalogue := []
	for source: String in AnimLibrary.clip_names():
		var meta := FOOTBALL.entry(source)
		var name: String = deployed.get(source, "godot_" + source)
		var label: String = meta.get("label", LABELS.LABELS.get(source, source))
		if not deployed.has(source):
			extras[name] = [source, label]
		catalogue.append({"name": name, "label": label, "source": source})
	for name: String in active:
		if not catalogue.any(func(row: Dictionary): return row.name == name):
			catalogue.append({"name": name, "label": active[name][1], "source": active[name][0]})
	for gender: String in MODELS:
		var model: Node3D = load(MODELS[gender]).instantiate()
		root.add_child(model)
		var rig: Skeleton3D = MixamoRetarget._find_skeleton(model)
		var prefix := str(model.get_path_to(rig))
		var core := write_pack(gender, active, rig, prefix, true)
		var spare := write_pack(gender + "-catalogue", extras, rig, prefix, false)
		if gender == "male":
			FileAccess.open(OUT + "motion.json", FileAccess.WRITE).store_string(JSON.stringify({
				"version": 1, "unit": "meter", "up": "+Y", "forward": "+Z", "clips": specs(core),
			}))
			FileAccess.open(OUT + "catalogue.json", FileAccess.WRITE).store_string(JSON.stringify({"items": catalogue, "clips": specs(spare)}))
		model.free()
	quit(1 if failed else 0)

func specs(clips: Array) -> Array:
	return clips.map(func(row: Dictionary):
		var spec := row.duplicate()
		spec.erase("tracks")
		return spec
	)

func write_pack(name: String, mapping: Dictionary, rig: Skeleton3D, prefix: String, gameplay: bool) -> Array:
	var file := FileAccess.open(OUT + name + ".bin", FileAccess.WRITE)
	var clips := []
	for kind: String in mapping:
		var config: Array = mapping[kind]
		var source: String = config[0]
		rig.reset_bone_poses()
		var clip := AnimLibrary.load_clip(source, rig, prefix)
		if clip == null or clip.length <= 0:
			push_error("Unavailable animation: " + source)
			failed = true
			continue
		if config.size() == 4 and config[3]:
			clip = LAB.mirror(clip, rig, prefix)
		var event: float = clip.get_meta("football_event", -1.0)
		var estimated: bool = clip.get_meta("football_event_estimated", event < 0)
		if config.size() >= 3:
			event = clip.length - 0.02 if config[2] == -2 else (float(config[2]) - 1.0) / 30.0
			estimated = false
		var tracks := write_tracks(file, clip, rig, gameplay)
		clips.append({"name": kind, "label": config[1], "source_clip": source, "length": clip.length,
			"loop": not gameplay, "root_hz": 30, "root_path": [], "event_seconds": event,
			"event_estimated": estimated, "interrupt_after": 0.8, "tracks": tracks})
	file.close()
	FileAccess.open(OUT + name + ".json", FileAccess.WRITE).store_string(JSON.stringify(
		clips.map(func(row: Dictionary): return {"name": row.name, "tracks": row.tracks})
	))
	print("GODOT_MOTION_PACK ", name, ": ", clips.size(), " clips")
	return clips

func write_tracks(file: FileAccess, clip: Animation, rig: Skeleton3D, gameplay: bool) -> Array:
	var tracks := []
	var hips := rig.find_bone("mixamorig_Hips")
	var parent_basis := MixamoRetarget._hips_parent_basis(rig, hips)
	var inv := parent_basis.inverse()
	for track in clip.get_track_count():
		var type := clip.track_get_type(track)
		if type not in [Animation.TYPE_POSITION_3D, Animation.TYPE_ROTATION_3D, Animation.TYPE_SCALE_3D]:
			continue
		var path := clip.track_get_path(track)
		if path.get_subname_count() != 1 or clip.track_get_key_count(track) == 0:
			continue
		var bone := str(path.get_subname(0))
		var count := ceili(clip.length * HZ) + 1
		var samples := []
		for frame in count:
			var t := minf(frame / HZ, clip.length)
			if type == Animation.TYPE_ROTATION_3D:
				var q := clip.rotation_track_interpolate(track, t).normalized()
				if not samples.is_empty() and q.dot(samples.back()) < 0:
					q = -q
				samples.append(q)
			elif type == Animation.TYPE_POSITION_3D:
				var point := clip.position_track_interpolate(track, t)
				if gameplay and rig.find_bone(bone) == hips:
					var delta := parent_basis * (point - clip.position_track_interpolate(track, 0))
					point -= inv * Vector3(delta.x, 0, delta.z)
				samples.append(point)
			else:
				samples.append(clip.scale_track_interpolate(track, t))
		if samples.all(func(value: Variant): return value.is_equal_approx(samples[0])):
			samples.resize(1)
		var property := "quaternion" if type == Animation.TYPE_ROTATION_3D else ("position" if type == Animation.TYPE_POSITION_3D else "scale")
		tracks.append({"target": bone + "." + property, "offset": file.get_position(), "count": samples.size()})
		for value in samples:
			if property == "quaternion":
				for component in 4:
					file.store_16(roundi(clampf(value[component], -1, 1) * 32767.0) & 0xffff)
			else:
				for component in 3:
					file.store_float(value[component])
	return tracks
