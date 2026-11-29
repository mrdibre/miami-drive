"""Build the player GLB from a Mixamo-rigged character, its clips and the source model's material.

blender -b --factory-startup --python tools/player/build_player.py -- <mixamo dir> <source.glb> <out.glb>

The Mixamo dir holds `character.fbx` (downloaded with skin, T-pose) and one `<clip>.fbx` per clip
(downloaded without skin); each clip is exported under its file name. The rig comes from Mixamo's
auto-rigger, which drops the source's textures, so the source model's material is copied back
(Mixamo keeps the UVs). Mixamo's FBX is in centimetres, so the armature is scaled down to metres.
The clips' skeletons rest in a T-pose while the character's rests in its scan's A-pose, so each clip
is retargeted by baking world-space bone rotations onto the character. The hips copy only their
height: the game moves the character, so any travel baked into a clip would drag the mesh off its
collider. The car clips are the exception; the game anchors them to the car instead.
"""
import os
import sys

import bpy

TEXTURE_SIZE = {'base': 2048, 'normal': 1024}
ROUGHNESS = 0.75
HIPS = 'mixamorig:Hips'
CM_TO_M = 0.01
# Getting in and out of a car moves the character relative to the car, so these clips keep the hips' travel.
TRAVEL_CLIPS = {'enterLeft', 'enterRight', 'exitLeft', 'exitRight'}

mixamo_dir, source_glb, out_glb = sys.argv[sys.argv.index('--') + 1:][:3]
bpy.ops.wm.read_factory_settings(use_empty=True)


def imported(op, **kw):
    before = set(bpy.data.objects)
    op(**kw)
    return [o for o in bpy.data.objects if o not in before]


bpy.ops.import_scene.gltf(filepath=source_glb)
material = bpy.data.materials[0]
for obj in list(bpy.data.objects):
    bpy.data.objects.remove(obj)
material.use_fake_user = True
material.surface_render_method = 'DITHERED'
material.use_backface_culling = True
bsdf = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
bsdf.inputs['Roughness'].default_value = ROUGHNESS
bsdf.inputs['Alpha'].default_value = 1.0
for node in material.node_tree.nodes:
    if node.type != 'TEX_IMAGE':
        continue
    is_normal = any(link.to_node.type == 'NORMAL_MAP' for link in node.outputs[0].links)
    size = TEXTURE_SIZE['normal' if is_normal else 'base']
    node.image.scale(size, size)
    for link in list(node.outputs['Alpha'].links):
        material.node_tree.links.remove(link)

character = imported(bpy.ops.import_scene.fbx, filepath=os.path.join(mixamo_dir, 'character.fbx'))
armature = next(o for o in character if o.type == 'ARMATURE')
armature.name = 'player'
for obj in character:
    if obj.type == 'MESH':
        obj.name = 'body'
        obj.data.materials.clear()
        obj.data.materials.append(material)
if armature.animation_data and armature.animation_data.action:
    bpy.data.actions.remove(armature.animation_data.action)
armature.animation_data_create()
bpy.context.view_layer.objects.active = armature
armature.select_set(True)


def bake(clip):
    objs = imported(bpy.ops.import_scene.fbx, filepath=os.path.join(mixamo_dir, f'{clip}.fbx'))
    source = next(o for o in objs if o.type == 'ARMATURE')
    start, end = (int(f) for f in source.animation_data.action.frame_range)
    for bone in armature.pose.bones:
        rotation = bone.constraints.new('COPY_ROTATION')
        rotation.target, rotation.subtarget = source, bone.name
        if bone.name == HIPS:
            location = bone.constraints.new('COPY_LOCATION')
            location.target, location.subtarget = source, bone.name
            location.use_x = location.use_y = clip in TRAVEL_CLIPS
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode='POSE')
    bpy.ops.pose.select_all(action='SELECT')
    bpy.ops.nla.bake(frame_start=start, frame_end=end, visual_keying=True, clear_constraints=True, use_current_action=False, bake_types={'POSE'})
    bpy.ops.object.mode_set(mode='OBJECT')
    action = armature.animation_data.action
    action.name = clip
    action.use_fake_user = True
    armature.animation_data.action = None
    for bone in armature.pose.bones:
        bone.location = (0.0, 0.0, 0.0)
        bone.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
    source_action = source.animation_data.action
    for obj in objs:
        bpy.data.objects.remove(obj)
    bpy.data.actions.remove(source_action)
    print('CLIP', clip, (start, end))


clips = sorted(f[:-4] for f in os.listdir(mixamo_dir) if f.endswith('.fbx') and f != 'character.fbx')
for clip in clips:
    bake(clip)
armature.scale *= CM_TO_M

for clip in clips:
    action = bpy.data.actions[clip]
    track = armature.animation_data.nla_tracks.new()
    track.name = clip
    track.strips.new(clip, int(action.frame_range[0]), action)
    track.mute = True

bpy.ops.export_scene.gltf(
    filepath=out_glb,
    export_format='GLB',
    export_animation_mode='NLA_TRACKS',
    export_anim_slide_to_zero=True,
    export_force_sampling=True,
    export_image_format='JPEG',
    export_jpeg_quality=88,
    export_draco_mesh_compression_enable=True,
    export_def_bones=True,
    export_yup=True,
)
print('WROTE', out_glb, os.path.getsize(out_glb))
