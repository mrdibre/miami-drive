"""Build the pedestrian GLBs from Microsoft Rocketbox avatars, Rocketbox clips and Mixamo clips.

blender -b --factory-startup --python tools/pedestrians/build_pedestrians.py -- <avatars dir> <rocketbox clips dir> <mixamo dir> <out dir>

The avatars dir holds one folder per avatar with its `Export/<name>.fbx` saved as `<name>.fbx` and its
`*_color.tga` textures. The Rocketbox clips dir holds the motion-extracted clip FBXs named as in ROCKETBOX_CLIPS,
and the Mixamo dir the player's Mixamo downloads: `character.fbx`, whose T-pose bind anchors the retarget, and the
clips in MIXAMO_CLIPS (downloaded without skin).

`pedestrians.glb` gets every avatar as its own skinned mesh and armature, its materials packed into one texture
atlas. `pedestrian-clips.glb` gets one bare armature carrying every clip, which the game applies to any avatar:
every Rocketbox avatar shares the Biped skeleton, so a clip's bone rotations fit them all and only the pelvis height
is rescaled. The face bones are folded into the head since nothing animates them, which keeps the skeleton small
enough for the game to pose every pedestrian on the CPU.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.kdtree import KDTree

REFERENCE = 'Male_Adult_01'
FEMALE_REFERENCE = 'Female_Adult_01'
PELVIS = 'Bip01 Pelvis'
HEAD = 'Bip01 Head'
CLIP_FPS = 30
# Clip name -> frame range kept (inclusive), or None for the whole file. Loops drop their last frame, which repeats the first.
ROCKETBOX_CLIPS = {
    'f_walk_neutral_01': None, 'f_walk_neutral_02': None, 'f_walk_stroll_01': None, 'f_walk_cool_01': None,
    'f_walk_fast_01': None, 'f_run_fast_01': None, 'f_idle_neutral_01': (1, 150), 'f_idle_look_around_01': None,
    'm_walk_neutral_01': None, 'm_walk_neutral_02': None, 'm_walk_stroll_01': None, 'm_walk_cool_01': None,
    'm_walk_fast_01': None, 'm_run_fast_01': None, 'm_idle_neutral_01': (1, 150), 'm_idle_look_around_01': None,
}
# The get-up clip lies still for its first two seconds and stands idle after it is up; the game only wants the rise.
MIXAMO_CLIPS = {'fallBack': None, 'getUp': (60, 185)}
ATLAS = (1536, 1024)
ROUGHNESS = 0.8

SIDES = {'Left': 'L', 'Right': 'R'}
FINGERS = {'Thumb': 0, 'Index': 1, 'Middle': 2, 'Ring': 3, 'Pinky': 4}
MIXAMO_BONES = {
    'mixamorig:Hips': PELVIS, 'mixamorig:Spine': 'Bip01 Spine', 'mixamorig:Spine1': 'Bip01 Spine1',
    'mixamorig:Spine2': 'Bip01 Spine2', 'mixamorig:Neck': 'Bip01 Neck', 'mixamorig:Head': HEAD,
}
for side, s in SIDES.items():
    for mixamo, biped in {'Shoulder': 'Clavicle', 'Arm': 'UpperArm', 'ForeArm': 'Forearm', 'Hand': 'Hand',
                          'UpLeg': 'Thigh', 'Leg': 'Calf', 'Foot': 'Foot', 'ToeBase': 'Toe0'}.items():
        MIXAMO_BONES[f'mixamorig:{side}{mixamo}'] = f'Bip01 {s} {biped}'
    for finger, n in FINGERS.items():
        for joint, suffix in ((1, ''), (2, '1'), (3, '2')):
            MIXAMO_BONES[f'mixamorig:{side}Hand{finger}{joint}'] = f'Bip01 {s} Finger{n}{suffix}'

# The child whose joint each Biped bone points at.
AIM = {'Bip01 Spine': 'Bip01 Spine1', 'Bip01 Spine1': 'Bip01 Spine2', 'Bip01 Spine2': 'Bip01 Neck', 'Bip01 Neck': HEAD}
for s in SIDES.values():
    AIM.update({f'Bip01 {s} Clavicle': f'Bip01 {s} UpperArm', f'Bip01 {s} UpperArm': f'Bip01 {s} Forearm',
                f'Bip01 {s} Forearm': f'Bip01 {s} Hand', f'Bip01 {s} Hand': f'Bip01 {s} Finger2',
                f'Bip01 {s} Thigh': f'Bip01 {s} Calf', f'Bip01 {s} Calf': f'Bip01 {s} Foot', f'Bip01 {s} Foot': f'Bip01 {s} Toe0'})
    for n in range(5):
        AIM.update({f'Bip01 {s} Finger{n}': f'Bip01 {s} Finger{n}1', f'Bip01 {s} Finger{n}1': f'Bip01 {s} Finger{n}2'})

avatars_dir, rocketbox_dir, mixamo_dir, out_dir = sys.argv[sys.argv.index('--') + 1:][:4]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = CLIP_FPS


def imported(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def select_only(objs, active):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def drop_action(obj):
    if obj.animation_data and obj.animation_data.action:
        action = obj.animation_data.action
        obj.animation_data.action = None
        bpy.data.actions.remove(action)


def normalized_avatar(name):
    """Import an avatar standing on the origin in metres, its object transforms applied and its face bones folded away."""
    objs = imported(os.path.join(avatars_dir, name, f'{name}.fbx'))
    armature = next(o for o in objs if o.type == 'ARMATURE')
    mesh = next(o for o in objs if o.type == 'MESH')
    for obj in objs:
        if obj.type == 'EMPTY':
            bpy.data.objects.remove(obj)
    drop_action(armature)
    for bone in armature.pose.bones:
        bone.matrix_basis = Matrix()
    select_only([armature, mesh], armature)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    fold_face(armature, mesh)
    adopt_unweighted(mesh)
    return armature, mesh


def adopt_unweighted(mesh):
    """A few avatars have vertices no bone moves, which the glTF exporter would pin to an extra root bone."""
    vertices = mesh.data.vertices
    weighted = [v for v in vertices if any(g.weight > 0 for g in v.groups)]
    orphans = [v for v in vertices if not any(g.weight > 0 for g in v.groups)]
    if not orphans:
        return
    tree = KDTree(len(weighted))
    for i, v in enumerate(weighted):
        tree.insert(v.co, i)
    tree.balance()
    for v in orphans:
        _, nearest, _ = tree.find(v.co)
        for g in weighted[nearest].groups:
            mesh.vertex_groups[g.group].add([v.index], g.weight, 'REPLACE')
    print('ADOPTED', mesh.name, len(orphans))


def fold_face(armature, mesh):
    face = [bone.name for bone in armature.data.bones[HEAD].children_recursive]
    head = mesh.vertex_groups.get(HEAD) or mesh.vertex_groups.new(name=HEAD)
    folded = {mesh.vertex_groups[name].index for name in face if name in mesh.vertex_groups}
    for vertex in mesh.data.vertices:
        weight = sum(g.weight for g in vertex.groups if g.group in folded)
        if weight > 0:
            head.add([vertex.index], weight, 'ADD')
    for name in face:
        if name in mesh.vertex_groups:
            mesh.vertex_groups.remove(mesh.vertex_groups[name])
    select_only([armature], armature)
    bpy.ops.object.mode_set(mode='EDIT')
    for name in face:
        armature.data.edit_bones.remove(armature.data.edit_bones[name])
    bpy.ops.object.mode_set(mode='OBJECT')


def texture_for(material, folder):
    stem = material.name.split('.')[0]
    for file in sorted(os.listdir(folder)):
        if file.startswith(f'{stem}_') and file.endswith('color.tga'):
            return os.path.join(folder, file)
    raise RuntimeError(f'No texture for {material.name} in {folder}')


def atlas_regions(materials):
    """Body on the left half-plus, head top right, cut-out parts (hair, glasses) sharing the bottom right."""
    width, height = ATLAS
    body = next(m for m in materials if m.name.split('.')[0].endswith('_body'))
    head = next(m for m in materials if m.name.split('.')[0].endswith('_head'))
    cutouts = [m for m in materials if m not in (body, head)]
    regions = {body.name: (0, 0, height, height), head.name: (height, height // 2, width - height, height // 2)}
    if cutouts:
        slice_height = (height // 2) // len(cutouts)
        for i, material in enumerate(cutouts):
            regions[material.name] = (height, i * slice_height, width - height, slice_height)
    return regions, {m.name for m in cutouts}


def packed_atlas(name, mesh, folder):
    width, height = ATLAS
    materials = list(mesh.data.materials)
    regions, cutouts = atlas_regions(materials)
    pixels = np.zeros((height, width, 4), dtype=np.float32)
    pixels[..., 3] = 1
    for material in materials:
        x, y, w, h = regions[material.name]
        image = bpy.data.images.load(texture_for(material, folder))
        image.scale(w, h)
        part = np.empty(w * h * 4, dtype=np.float32)
        image.pixels.foreach_get(part)
        part = part.reshape(h, w, 4)
        if material.name in cutouts:
            # Transparent texels keep the opaque texels' mean colour so filtering never bleeds the source's magenta.
            clear = part[..., 3] < 0.5
            if (~clear).any():
                part[clear, :3] = part[~clear, :3].mean(axis=0)
        else:
            part[..., 3] = 1
        pixels[y:y + h, x:x + w] = part
        bpy.data.images.remove(image)
    uv = mesh.data.uv_layers.active.data
    for polygon in mesh.data.polygons:
        x, y, w, h = regions[materials[polygon.material_index].name]
        for loop in polygon.loop_indices:
            u, v = uv[loop].uv
            uv[loop].uv = ((x + (u % 1.0) * w) / width, (y + (v % 1.0) * h) / height)
    atlas = bpy.data.images.new(f'{name}_atlas', width, height, alpha=True)
    atlas.pixels.foreach_set(pixels.ravel())
    atlas.pack()
    return atlas


def atlas_material(name, atlas):
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.surface_render_method = 'DITHERED'
    nodes = material.node_tree.nodes
    bsdf = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = ROUGHNESS
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = atlas
    material.node_tree.links.new(texture.outputs['Color'], bsdf.inputs['Base Color'])
    material.node_tree.links.new(texture.outputs['Alpha'], bsdf.inputs['Alpha'])
    return material


def build_avatar(name):
    armature, mesh = normalized_avatar(name)
    atlas = packed_atlas(name, mesh, os.path.join(avatars_dir, name))
    material = atlas_material(name, atlas)
    mesh.data.materials.clear()
    mesh.data.materials.append(material)
    for polygon in mesh.data.polygons:
        polygon.material_index = 0
    armature.name = f'{name}_rig'
    mesh.name = name
    lowest = min(v.co.z for v in mesh.data.vertices)
    print('AVATAR', name, 'bones', len(armature.data.bones), 'tris', sum(len(p.vertices) - 2 for p in mesh.data.polygons), 'feet', round(lowest, 3))
    return [armature, mesh]


def parents_first(armature):
    order = []

    def visit(bone):
        order.append(bone.name)
        for child in bone.children:
            visit(child)

    for bone in armature.data.bones:
        if bone.parent is None:
            visit(bone)
    return order


def rotation3(matrix):
    return matrix.to_3x3().normalized()


def pelvis_rest_height(armature):
    return armature.data.bones[PELVIS].head_local.z


def bake(rig, name, source, mapping, offsets, align, frames, height_ratio):
    """Key the rig so each mapped bone takes its source bone's world rotation; unmapped bones stay at rest."""
    order = parents_first(rig)
    rest = {b: rig.data.bones[b].matrix_local.copy() for b in order}
    parent = {b: (rig.data.bones[b].parent.name if rig.data.bones[b].parent else None) for b in order}
    targets = {t: s for s, t in mapping.items()}
    rig.animation_data_create()
    action = bpy.data.actions.new(name)
    rig.animation_data.action = action
    for key, frame in enumerate(frames):
        scene.frame_set(frame)
        pose = {}
        for b in order:
            p = parent[b]
            base = pose[p] @ rest[p].inverted() @ rest[b] if p else rest[b].copy()
            src = targets.get(b)
            if src:
                world = source.matrix_world @ source.pose.bones[src].matrix
                matrix = (align @ rotation3(world) @ offsets.get(b, Matrix.Identity(3))).to_4x4()
                matrix.translation = base.translation
                if b == PELVIS:
                    matrix.translation = Vector((rest[b].translation.x, rest[b].translation.y, world.translation.z * height_ratio))
            else:
                matrix = base
            pose[b] = matrix
            bone = rig.pose.bones[b]
            bone.matrix_basis = base.inverted() @ matrix
            bone.keyframe_insert('rotation_quaternion', frame=key)
            if b == PELVIS:
                bone.keyframe_insert('location', frame=key)
    action.use_fake_user = True
    rig.animation_data.action = None
    for bone in rig.pose.bones:
        bone.matrix_basis = Matrix()
    return action


def clip_frames(source, keep, loops):
    start, end = (int(round(f)) for f in source.animation_data.action.frame_range)
    if keep:
        start, end = keep
    return list(range(start, end if loops else end + 1))


def bake_rocketbox(rig, clip, height_ratio):
    objs = imported(os.path.join(rocketbox_dir, f'{clip}.fbx'))
    source = next(o for o in objs if o.type == 'ARMATURE')
    frames = clip_frames(source, ROCKETBOX_CLIPS[clip], loops=True)
    scene.frame_set(frames[0])
    start = source.matrix_world.translation.copy()
    scene.frame_set(frames[-1] + 1)
    travel = (source.matrix_world.translation - start).length
    seconds = len(frames) / CLIP_FPS
    mapping = {b.name: b.name for b in rig.data.bones}
    action = bake(rig, clip, source, mapping, {}, Matrix.Identity(3), frames, height_ratio)
    for obj in objs:
        drop_action(obj)
        bpy.data.objects.remove(obj)
    print('CLIP', clip, len(frames), 'frames', round(travel / seconds, 3), 'm/s')
    return action, travel / seconds


def mixamo_t_pose():
    """World rest matrices of the Mixamo character, whose bind pose is a true T-pose; the clips' own rests are not."""
    objs = imported(os.path.join(mixamo_dir, 'character.fbx'))
    armature = next(o for o in objs if o.type == 'ARMATURE')
    rest = {b.name: armature.matrix_world @ b.matrix_local for b in armature.data.bones}
    for obj in objs:
        drop_action(obj)
        bpy.data.objects.remove(obj)
    return rest


def bake_mixamo(rig, clip, t_pose):
    objs = imported(os.path.join(mixamo_dir, f'{clip}.fbx'))
    source = next(o for o in objs if o.type == 'ARMATURE')
    frames = clip_frames(source, MIXAMO_CLIPS[clip], loops=False)
    mapping = {s: t for s, t in MIXAMO_BONES.items() if s in source.data.bones and s in t_pose}
    src_rest = {s: t_pose[s] for s in mapping}
    tgt_rest = {t: rig.data.bones[t].matrix_local for t in mapping.values()}

    def lateral(rest, left, right):
        v = rest[left].translation - rest[right].translation
        return math.atan2(v.y, v.x)

    turn = lateral(tgt_rest, 'Bip01 L Thigh', 'Bip01 R Thigh') - lateral(src_rest, 'mixamorig:LeftUpLeg', 'mixamorig:RightUpLeg')
    align = Matrix.Rotation(turn, 3, 'Z')
    sources = {t: s for s, t in mapping.items()}
    offsets = {}
    for s, t in mapping.items():
        # The Mixamo skeleton rests in a T-pose and the Biped in an A-pose: swing each Biped bone onto its Mixamo
        # counterpart's rest direction, then carry the source's rotation away from that shared pose. Biped bones
        # do not point along their own axis, so a bone's direction is taken from its joint to its child's.
        child = AIM.get(t)
        swing = Matrix.Identity(3)
        if child in sources:
            target_way = rig.data.bones[child].head_local - rig.data.bones[t].head_local
            source_way = src_rest[sources[child]].translation - src_rest[s].translation
            swing = target_way.normalized().rotation_difference((align @ source_way).normalized()).to_matrix()
        offsets[t] = (align @ rotation3(src_rest[s])).inverted() @ swing @ rotation3(tgt_rest[t])
    height_ratio = pelvis_rest_height(rig) / src_rest['mixamorig:Hips'].translation.z
    action = bake(rig, clip, source, mapping, offsets, align, frames, height_ratio)
    for obj in objs:
        drop_action(obj)
        bpy.data.objects.remove(obj)
    print('CLIP', clip, len(frames), 'frames')
    return action


def export(path, objs, animations):
    select_only(objs, objs[0])
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        use_selection=True,
        export_animations=animations,
        export_animation_mode='NLA_TRACKS',
        export_anim_slide_to_zero=True,
        export_force_sampling=True,
        export_extras=True,
        export_image_format='WEBP',
        export_image_quality=85,
        export_draco_mesh_compression_enable=True,
        export_def_bones=True,
        export_yup=True,
    )
    print('WROTE', path, os.path.getsize(path))


avatar_names = sorted(d for d in os.listdir(avatars_dir) if os.path.isdir(os.path.join(avatars_dir, d)))
avatars = [obj for name in avatar_names for obj in build_avatar(name)]

female_height = pelvis_rest_height(next(o for o in avatars if o.name == f'{FEMALE_REFERENCE}_rig'))
rig, rig_mesh = normalized_avatar(REFERENCE)
bpy.data.objects.remove(rig_mesh)
rig.name = 'clips'
male_height = pelvis_rest_height(rig)
speeds = {}
for clip in ROCKETBOX_CLIPS:
    ratio = male_height / female_height if clip.startswith('f_') else 1.0
    action, speed = bake_rocketbox(rig, clip, ratio)
    speeds[clip] = round(speed, 4)
t_pose = mixamo_t_pose()
for clip in MIXAMO_CLIPS:
    bake_mixamo(rig, clip, t_pose)
for action in [a for a in bpy.data.actions if a.use_fake_user]:
    track = rig.animation_data.nla_tracks.new()
    track.name = action.name
    track.strips.new(action.name, 0, action)
    track.mute = True
rig['clipSpeeds'] = json.dumps(speeds)

export(os.path.join(out_dir, 'pedestrians.glb'), avatars, animations=False)
export(os.path.join(out_dir, 'pedestrian-clips.glb'), [rig], animations=True)
