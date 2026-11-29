"""Re-cut downloaded Sketchfab scenery into the game's palm and street-prop GLBs.

blender -b --factory-startup --python tools/scenery/prepare_scenery.py -- <source dir> <out dir>

The source dir holds `coconut_pack.glb` (Next Spring's palm pack), `hydrant.glb`, `bench.glb` and `trashcan.glb`.
`palms.glb` gets one pair of meshes per chosen palm, `palm<N>_trunk` and `palm<N>_leaf`, plus a decimated
`palm<N>_lod1_*` pair for distance; `props.glb` gets each prop as one mesh per material, `<prop>_<i>`. Every mesh is baked into
world space, standing on the origin in metres with +Y up, so the game can instance its geometry directly.
"""
import os
import sys

import bpy

# Straight or gently leaning trunks only; the pack's S-curved palms look odd lining a street.
PALMS = [1, 2, 3, 4, 5, 6, 15, 30, 31]
# The pack is modelled at roughly three times life size; this brings its trunks near a coconut palm's 0.5 m.
PALM_SCALE = 0.3
PALM_LOD1_RATIO = {'trunk': 0.3, 'leaf': 0.45}
PROP_HEIGHTS = {'hydrant': 0.8, 'bench': 0.82, 'trashcan': 1.0}
TEXTURE_MAX = 1024

source_dir, out_dir = sys.argv[sys.argv.index('--') + 1:][:2]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def import_glb(name):
    bpy.ops.import_scene.gltf(filepath=os.path.join(source_dir, f'{name}.glb'))
    return [o for o in bpy.data.objects if o.type == 'MESH']


def bake_world(obj):
    """Detach a mesh from its parents with its world transform applied to the vertices."""
    world = obj.matrix_world.copy()
    obj.parent = None
    obj.data = obj.data.copy()
    obj.data.transform(world)
    obj.matrix_world.identity()


def shrink_images():
    for image in bpy.data.images:
        w, h = image.size
        if max(w, h) > TEXTURE_MAX:
            factor = TEXTURE_MAX / max(w, h)
            image.scale(max(1, int(w * factor)), max(1, int(h * factor)))


def opaque_unless_cutout(material, cutout):
    material.surface_render_method = 'DITHERED'
    if not material.node_tree:
        return
    bsdf = next((n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf and not cutout:
        for link in list(bsdf.inputs['Alpha'].links):
            material.node_tree.links.remove(link)
        bsdf.inputs['Alpha'].default_value = 1.0


def remove_unlisted(keep):
    for obj in list(bpy.data.objects):
        if obj not in keep:
            bpy.data.objects.remove(obj)


def export(path):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format='GLB',
        export_image_format='JPEG',
        export_jpeg_quality=88,
        export_draco_mesh_compression_enable=True,
        export_yup=True,
        export_apply=True,
    )
    print('WROTE', path, os.path.getsize(path))


def decimate(obj, ratio):
    copy = obj.copy()
    copy.data = obj.data.copy()
    bpy.context.scene.collection.objects.link(copy)
    modifier = copy.modifiers.new('decimate', 'DECIMATE')
    modifier.ratio = ratio
    bpy.context.view_layer.objects.active = copy
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    return copy


def build_palms():
    reset()
    meshes = import_glb('coconut_pack')
    for obj in meshes:
        bake_world(obj)
    keep = []
    for number in PALMS:
        parts = {kind: next(o for o in meshes if o.name.startswith(f'M_Palm_P2_{number}_{kind.capitalize()}')) for kind in ('trunk', 'leaf')}
        trunk = parts['trunk']
        base = min(trunk.data.vertices, key=lambda v: v.co.z).co.copy()
        ground = base.z
        bottom = [v.co for v in trunk.data.vertices if v.co.z < ground + 0.5]
        cx = sum(c.x for c in bottom) / len(bottom)
        cy = sum(c.y for c in bottom) / len(bottom)
        for kind, obj in parts.items():
            for v in obj.data.vertices:
                v.co.x = (v.co.x - cx) * PALM_SCALE
                v.co.y = (v.co.y - cy) * PALM_SCALE
                v.co.z = (v.co.z - ground) * PALM_SCALE
            obj.name = f'palm{number}_{kind}'
            keep.append(obj)
            lod1 = decimate(obj, PALM_LOD1_RATIO[kind])
            lod1.name = f'palm{number}_lod1_{kind}'
            keep.append(lod1)
    remove_unlisted(keep)
    for material in bpy.data.materials:
        opaque_unless_cutout(material, cutout=material.name == 'Leaf')
    shrink_images()
    export(os.path.join(out_dir, 'palms.glb'))


def join_by_material(meshes):
    """One mesh per material, so each prop instances as few draw calls as it has materials."""
    groups = {}
    for obj in meshes:
        groups.setdefault(obj.data.materials[0].name, []).append(obj)
    joined = []
    for objs in groups.values():
        bpy.ops.object.select_all(action='DESELECT')
        for obj in objs:
            obj.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]
        if len(objs) > 1:
            bpy.ops.object.join()
        joined.append(objs[0])
    return joined


def build_props():
    reset()
    keep = []
    for name, height in PROP_HEIGHTS.items():
        before = set(bpy.data.objects)
        meshes = [o for o in import_glb(name) if o not in before]
        for obj in meshes:
            bake_world(obj)
        points = [v.co for o in meshes for v in o.data.vertices]
        low = min(p.z for p in points)
        high = max(p.z for p in points)
        cx = (min(p.x for p in points) + max(p.x for p in points)) / 2
        cy = (min(p.y for p in points) + max(p.y for p in points)) / 2
        scale = height / (high - low)
        for obj in meshes:
            for v in obj.data.vertices:
                v.co.x = (v.co.x - cx) * scale
                v.co.y = (v.co.y - cy) * scale
                v.co.z = (v.co.z - low) * scale
        for i, part in enumerate(join_by_material(meshes)):
            part.name = f'{name}_{i}'
            keep.append(part)
    remove_unlisted(keep)
    for material in bpy.data.materials:
        opaque_unless_cutout(material, cutout=False)
    shrink_images()
    export(os.path.join(out_dir, 'props.glb'))


build_palms()
build_props()
