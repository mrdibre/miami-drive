"""Re-cut a downloaded car model into the game's car GLB.

blender -b --python tools/cars/prepare_car.py -- <source.glb> <out.glb> tools/cars/configs/<car>.json [preview prefix]

Scales and orients the model, finds the wheels, splits the body into named parts (hood, trunk, door_L/door_R,
bumper_F/bumper_R, wheels and calipers) with their hinge pivots, and adds two lighter levels of detail with merged
materials. The config's region boxes decide which piece goes to which part. With a preview prefix it also renders
check images.
"""
import bpy, bmesh, sys, json, math, mathutils
from collections import defaultdict

V = mathutils.Vector
args = sys.argv[sys.argv.index("--") + 1:]
src, out, cfg = args[0], args[1], json.loads(open(args[2]).read())
preview = args[3] if len(args) > 3 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene

def kw(name, keys):
    n = (name or "").lower()
    return any(k.lower() in n for k in keys)

meshes = [o for o in sc.objects if o.type == "MESH"]
for o in meshes:
    if kw(o.name, cfg.get("drop_objects", [])) or any(kw(m.name if m else "", cfg.get("drop_materials", [])) for m in o.data.materials) and len(o.data.materials) == 1:
        bpy.data.objects.remove(o, do_unlink=True)
meshes = [o for o in sc.objects if o.type == "MESH"]

for o in meshes:
    if o.data.users > 1: o.data = o.data.copy()
    o.data.transform(o.matrix_world)
for o in meshes:
    o.parent = None; o.matrix_world = mathutils.Matrix.Identity(4)
for o in list(sc.objects):
    if o.type != "MESH": bpy.data.objects.remove(o, do_unlink=True)
for o in meshes:
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(o.data); bm.free()

def all_bbox(objs):
    lo = V((1e9,) * 3); hi = V((-1e9,) * 3)
    for o in objs:
        for v in o.data.vertices:
            for i in range(3):
                lo[i] = min(lo[i], v.co[i]); hi[i] = max(hi[i], v.co[i])
    return lo, hi

lo, hi = all_bbox(meshes); size = hi - lo
long_axis = 0 if size.x > size.y else 1
M = mathutils.Matrix.Translation(-V(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)))
M = mathutils.Matrix.Scale(cfg["length"] / size[long_axis], 4) @ M
if long_axis == 0: M = mathutils.Matrix.Rotation(math.pi / 2, 4, "Z") @ M
if cfg["front"] == "-Y": M = mathutils.Matrix.Rotation(math.pi, 4, "Z") @ M
for o in meshes: o.data.transform(M)

def pre_decimate(o, ratio):
    m = o.modifiers.new("Dec", "DECIMATE"); m.ratio = ratio; m.use_collapse_triangulate = True
    with bpy.context.temp_override(object=o, active_object=o): bpy.ops.object.modifier_apply(modifier="Dec")
for o in meshes:
    names = [m.name for m in o.data.materials if m] + [o.name]
    for key, ratio in cfg.get("lod0_material_ratio", {}).items():
        if any(kw(n, [key]) for n in names):
            pre_decimate(o, ratio); break

def islands(o):
    me = o.data; parent = list(range(len(me.polygons)))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]; i = parent[i]
        return i
    owner = {}
    co = [v.co for v in me.vertices]
    for p in me.polygons:
        for vi in p.vertices:
            c = co[vi]; k = (round(c.x * 2000), round(c.y * 2000), round(c.z * 2000))
            q = owner.setdefault(k, p.index)
            if q != p.index:
                ra, rb = find(q), find(p.index)
                if ra != rb: parent[ra] = rb
    groups = defaultdict(list)
    for p in me.polygons: groups[find(p.index)].append(p.index)
    out = []
    for ids in groups.values():
        pts = [co[vi] for i in ids for vi in me.polygons[i].vertices]
        l = V([min(p[k] for p in pts) for k in range(3)]); h = V([max(p[k] for p in pts) for k in range(3)])
        out.append({"faces": ids, "lo": l, "hi": h, "c": (l + h) / 2, "mats": {me.polygons[i].material_index for i in ids}})
    return out

ISL = {o.name: islands(o) for o in meshes}

def matname(o, idx):
    m = o.data.materials[idx] if idx < len(o.data.materials) else None
    return m.name if m else ""

cands = []
for o in meshes:
    for isl in ISL[o.name]:
        d = isl["hi"] - isl["lo"]
        if .5 < d.y < .9 and .5 < d.z < .9 and abs(d.y - d.z) < .08 and .12 < d.x < .5 and abs(isl["c"].z - d.z / 2) < .08:
            cands.append(isl)
wheels = {}
for q in ("FL", "FR", "RL", "RR"):
    sx = -1 if q[1] == "L" else 1; sy = 1 if q[0] == "F" else -1
    qs = [c for c in cands if c["c"].x * sx > 0 and c["c"].y * sy > 0]
    if qs:
        best = max(qs, key=lambda c: (c["hi"] - c["lo"]).z)
        d = best["hi"] - best["lo"]
        wheels[q] = {"c": best["c"].copy(), "r": max(d.y, d.z) / 2, "w": d.x}
        continue
    ws = []
    for o in meshes:
        for isl in ISL[o.name]:
            if any(kw(matname(o, m), cfg.get("wheel_mats", ["wheel"])) for m in isl["mats"]) and isl["c"].x * sx > 0 and isl["c"].y * sy > 0 and isl["c"].z < .6:
                ws.append(isl)
    if not ws: raise SystemExit("no wheel found for " + q)
    l = V([min(i["lo"][k] for i in ws) for k in range(3)]); h = V([max(i["hi"][k] for i in ws) for k in range(3)])
    c = (l + h) / 2; c.z = (l.z + h.z) / 2
    wheels[q] = {"c": c, "r": c.z, "w": max(h.x - l.x, .25)}

yF = (wheels["FL"]["c"].y + wheels["FR"]["c"].y) / 2; yR = (wheels["RL"]["c"].y + wheels["RR"]["c"].y) / 2
mid = (yF + yR) / 2
for o in meshes: o.data.transform(mathutils.Matrix.Translation(V((0, -mid, 0))))
for w in wheels.values(): w["c"].y -= mid
for isls in ISL.values():
    for i in isls:
        for k in ("lo", "hi", "c"): i[k].y -= mid
yF -= mid; yR -= mid
lo, hi = all_bbox(meshes)
R = sum(w["r"] for w in wheels.values()) / 4
print("WHEELS", {k: ([round(x, 3) for x in w["c"]], round(w["r"], 3), round(w["w"], 3)) for k, w in wheels.items()})
print("BBOX", [round(x, 3) for x in lo], [round(x, 3) for x in hi])

reg = cfg["regions"]
half_w = hi.x
def region(c, ext, glass):
    x, y, z = c; ax = abs(x)
    yfront, yrear = hi.y, lo.y
    r = reg
    if y > yfront - r["bumperF_depth"] and z < r["bumperF_top"] and ext.y < r["bumperF_depth"] * 1.6: return "bumper_F"
    if y < yrear + r["bumperR_depth"] and z < r["bumperR_top"] and ext.y < r["bumperR_depth"] * 1.6: return "bumper_R"
    door_y = (yR + R + r["door_rear_off"], yF - R - r["door_front_off"])
    if door_y[0] < y < door_y[1] and r["door_z"][0] < z < r["door_z"][1] and ax > half_w * (r["door_glass_x"] if glass else r["door_x"]) and ext.y < (door_y[1] - door_y[0]) * 1.15:
        return "door_L" if x < 0 else "door_R"
    if r["hood_y"][0] < y < r["hood_y"][1] and ax < half_w * r["hood_x"] and z > r["hood_z"] and not glass: return "hood"
    if r["trunk_y"][0] < y < r["trunk_y"][1] and ax < half_w * r["trunk_x"] and z > r["trunk_z"] and not glass: return "trunk"
    return "body"

def wheel_of(isl):
    ext = isl["hi"] - isl["lo"]
    for q, w in wheels.items():
        c = w["c"]
        if abs(isl["c"].x - c.x) > w["w"] * .9 + .05 or ext.x > w["w"] + .15: continue
        reach = math.hypot(isl["c"].y - c.y, isl["c"].z - c.z) + max(ext.y, ext.z) / 2
        if reach <= w["r"] + .03: return q
    return None

labels = {}
for o in meshes:
    lab = [None] * len(o.data.polygons)
    for isl in ISL[o.name]:
        mn = [matname(o, m) for m in isl["mats"]]
        glass = any(kw(n, cfg["glass"]) for n in mn)
        q = wheel_of(isl)
        if q:
            part = ("caliper_" if any(kw(n, cfg.get("caliper", ["calip"])) for n in mn) else "wheel_") + q
            for f in isl["faces"]: lab[f] = part
            continue
        ext = isl["hi"] - isl["lo"]
        if ext.y > cfg.get("split_faces_over", 1.3):
            for f in isl["faces"]:
                p = o.data.polygons[f]; pc = p.center; wq = None
                for q2, w2 in wheels.items():
                    if abs(pc.x - w2["c"].x) < w2["w"] / 2 + .06 and (pc.y - w2["c"].y) ** 2 + (pc.z - w2["c"].z) ** 2 < (w2["r"] + .015) ** 2: wq = q2
                lab[f] = ("wheel_" + wq) if wq else region(pc, V((0, 0, 0)), glass)
        else:
            part = region(isl["c"], ext, glass)
            for f in isl["faces"]: lab[f] = part
    labels[o.name] = lab

def split(o, lab):
    parts = sorted(set(lab)); res = []
    for p in parts:
        n = o.copy(); n.data = o.data.copy(); sc.collection.objects.link(n)
        bm = bmesh.new(); bm.from_mesh(n.data); bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if lab[f.index] != p], context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        bm.to_mesh(n.data); bm.free(); n["part"] = p; res.append(n)
    bpy.data.objects.remove(o, do_unlink=True)
    return res

pieces = []
for o in list(meshes): pieces += split(o, labels[o.name])

paint = bpy.data.materials.new("paint")
src_paint = None
for o in pieces:
    for i, m in enumerate(o.data.materials):
        if m and kw(m.name, cfg["paint"]):
            src_paint = src_paint or m; o.data.materials[i] = paint
if src_paint:
    paint.use_nodes = True
    b = paint.node_tree.nodes["Principled BSDF"]
    sb = next((n for n in src_paint.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if src_paint.use_nodes else None
    b.inputs["Base Color"].default_value = sb.inputs["Base Color"].default_value[:] if sb else (.6, .02, .02, 1)
b = paint.node_tree.nodes["Principled BSDF"]
b.inputs["Metallic"].default_value = .4; b.inputs["Roughness"].default_value = .3
b.inputs["Coat Weight"].default_value = 1; b.inputs["Coat Roughness"].default_value = .03
for o in pieces:
    for i, m in enumerate(o.data.materials):
        if m and kw(m.name, cfg["glass"]) and not m.name.startswith("glass"):
            m.name = "glass_" + m.name

def join(objs, name):
    objs = [o for o in objs if o.data.polygons]
    if not objs: return None
    t = objs[0]
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=t, object=t, selected_editable_objects=objs):
            bpy.ops.object.join()
    t.name = name; t.data.name = name
    return t

def opaque_alpha(b):
    if not b.inputs["Alpha"].links: return b.inputs["Alpha"].default_value >= .99
    src = b.inputs["Alpha"].links[0].from_node
    if src.type != "TEX_IMAGE" or not src.image or src.image.channels < 4: return False
    px = [0.] * (src.image.size[0] * src.image.size[1] * 4); src.image.pixels.foreach_get(px)
    return min(px[3::4]) >= .99

for m in bpy.data.materials:
    if not m.node_tree or m.name.startswith("glass"): continue
    b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if b and opaque_alpha(b):
        for l in list(b.inputs["Alpha"].links): m.node_tree.links.remove(l)
        if hasattr(m, "blend_method"): m.blend_method = "OPAQUE"
        if hasattr(m, "surface_render_method"): m.surface_render_method = "DITHERED"

byp = defaultdict(list)
for o in pieces: byp[o["part"]].append(o)
parts = {p: join(os_, p) for p, os_ in byp.items()}
parts = {k: v for k, v in parts.items() if v}

def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)
def decimate(o, ratio):
    if ratio >= .999: return
    m = o.modifiers.new("Dec", "DECIMATE"); m.ratio = max(ratio, .02); m.use_collapse_triangulate = True
    with bpy.context.temp_override(object=o, active_object=o): bpy.ops.object.modifier_apply(modifier="Dec")

def fit_budget(objs, budget, protect=1500):
    total = sum(tris(o) for o in objs)
    if total <= budget: return
    small = sum(tris(o) for o in objs if tris(o) <= protect)
    ratio = max(.05, (budget - small) / max(1, total - small))
    for o in objs:
        if tris(o) > protect: decimate(o, ratio)

def bbox_of(o):
    cs = [v.co for v in o.data.vertices]
    return V([min(c[i] for c in cs) for i in range(3)]), V([max(c[i] for c in cs) for i in range(3)])

def set_pivot(o, p):
    o.data.transform(mathutils.Matrix.Translation(-V(p))); o.location = V(p)

for q, w in wheels.items():
    for pre in ("wheel_", "caliper_"):
        if pre + q in parts: set_pivot(parts[pre + q], w["c"])
for s in ("L", "R"):
    d = parts.get("door_" + s)
    if d:
        l, h = bbox_of(d); set_pivot(d, (h.x if s == "R" else l.x, h.y, (l.z + h.z) / 2))
if "hood" in parts:
    l, h = bbox_of(parts["hood"]); set_pivot(parts["hood"], (0, l.y if cfg.get("hood_hinge", "rear") == "rear" else h.y, h.z))
if "trunk" in parts:
    l, h = bbox_of(parts["trunk"]); set_pivot(parts["trunk"], (0, h.y, h.z))
for b_ in ("bumper_F", "bumper_R"):
    if b_ in parts:
        l, h = bbox_of(parts[b_]); set_pivot(parts[b_], (l + h) / 2)

lod0 = bpy.data.objects.new("lod0", None); sc.collection.objects.link(lod0)
for o in parts.values(): o.parent = lod0
fit_budget(list(parts.values()), cfg.get("lod0_tris", 110000), protect=4000)

def drop_small(o, min_diag, drop_mats):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.002)
    bm.faces.ensure_lookup_table()
    seen = set(); kill = []
    for f in bm.faces:
        if f.index in seen: continue
        stack = [f]; seen.add(f.index); fs = []
        while stack:
            g = stack.pop(); fs.append(g)
            for e in g.edges:
                for h in e.link_faces:
                    if h.index not in seen: seen.add(h.index); stack.append(h)
        pts = [v.co for g in fs for v in g.verts]
        d = V([max(p[k] for p in pts) - min(p[k] for p in pts) for k in range(3)])
        mname = matname(o, fs[0].material_index)
        if d.length < min_diag or kw(mname, drop_mats): kill += fs
    bmesh.ops.delete(bm, geom=kill, context="FACES"); bm.to_mesh(o.data); bm.free()

def flat_material(name, color, rough, metal=0., emit=None, alpha=1.):
    m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*emit, 1); b.inputs["Emission Strength"].default_value = 1
    if alpha < 1:
        b.inputs["Alpha"].default_value = alpha
        if hasattr(m, "blend_method"): m.blend_method = "BLEND"
        if hasattr(m, "surface_render_method"): m.surface_render_method = "BLENDED"
    return m

def lod_material(m, wheel):
    n = (m.name if m else "").lower()
    if m and m.name == paint.name: return paint
    if n.startswith("glass"): return flat_material("glass_lod", (.02, .025, .03), .05, 0., None, .55)
    if wheel: return flat_material("wheel_lod", (.09, .09, .095), .55, .3)
    if "light" in n or "lamp" in n: return flat_material("light_lod", (.8, .8, .8), .15, 0., (.2, .2, .2))
    return flat_material("trim_lod", (.035, .035, .038), .5)

def dedupe_slots(o):
    me = o.data; first = {}
    remap = []
    for i, m in enumerate(me.materials):
        key = m.name if m else ""
        first.setdefault(key, len(first)); remap.append(first[key])
    uniq = []
    for i, m in enumerate(me.materials):
        if first[m.name if m else ""] == len(uniq): uniq.append(m)
    idx = [remap[p.material_index] for p in me.polygons]
    me.materials.clear()
    for m in uniq: me.materials.append(m)
    me.polygons.foreach_set("material_index", idx)

def lod_copy(name, budget, min_diag, drop_interior):
    root = bpy.data.objects.new(name, None); sc.collection.objects.link(root)
    body_objs, wheel_objs = [], []
    for p, o in parts.items():
        n = o.copy(); n.data = o.data.copy(); sc.collection.objects.link(n); n.parent = None; n.matrix_world = o.matrix_world.copy()
        n.data.transform(n.matrix_world); n.matrix_world = mathutils.Matrix.Identity(4)
        drop_small(n, min_diag if not p.startswith("wheel_") else min_diag * .5, cfg.get("interior", []) if drop_interior else [])
        (wheel_objs if p.startswith("wheel_") else body_objs).append((p, n))
    before = sum(tris(m) for _, m in body_objs + wheel_objs)
    for _, n in body_objs + wheel_objs:
        decimate(n, max(budget / max(1, before), .04))
        n.data.shade_auto_smooth(angle=math.radians(40)) if hasattr(n.data, "shade_auto_smooth") else None
    for p, n in body_objs + wheel_objs:
        for i, m in enumerate(n.data.materials):
            n.data.materials[i] = lod_material(m, p.startswith("wheel_"))
    body = join([n for _, n in body_objs], name + "_body"); body.parent = root
    for o in [body] + [n for _, n in wheel_objs]: dedupe_slots(o)
    for p, n in wheel_objs:
        n.name = name + "_" + p; set_pivot(n, wheels[p[-2:]]["c"]); n.parent = root
    return root

lod_copy("lod1", cfg.get("lod1_tris", 22000), .10, True)
lod_copy("lod2", cfg.get("lod2_tris", 5000), .30, True)

def lamp_anchor(front):
    acc, wsum, tip = V((0, 0, 0)), 0., None
    for o in parts.values():
        mw = o.matrix_world
        for p in o.data.polygons:
            m = o.data.materials[p.material_index] if p.material_index < len(o.data.materials) else None
            if not m or not kw(m.name, cfg.get("lights", ["light", "lamp", "red_glass"])): continue
            c = mw @ p.center
            if c.x <= .1: continue
            if (front and c.y > hi.y - .7) or (not front and c.y < lo.y + .7):
                acc += c * p.area; wsum += p.area
                tip = c.y if tip is None else (max(tip, c.y) if front else min(tip, c.y))
    if wsum == 0:
        return {"x": round(hi.x * .7, 3), "y": .65, "z": round(-(hi.y if front else lo.y), 3)}
    c = acc / wsum
    return {"x": round(c.x, 3), "y": round(c.z, 3), "z": round(-tip, 3)}

meta = {
    "headlight": lamp_anchor(True), "taillight": lamp_anchor(False),
    "name": cfg["name"], "length": round(hi.y - lo.y, 3), "width": round(hi.x - lo.x, 3), "height": round(hi.z, 3),
    "wheelbase": round(yF - yR, 3), "trackFront": round(wheels["FR"]["c"].x - wheels["FL"]["c"].x, 3), "trackRear": round(wheels["RR"]["c"].x - wheels["RL"]["c"].x, 3),
    "wheelRadius": round(R, 3), "wheelCenterHeight": round(sum(w["c"].z for w in wheels.values()) / 4, 3),
}
sc["car"] = json.dumps(meta)
print("META", json.dumps(meta))
print("PARTS", {p: tris(o) for p, o in sorted(parts.items())})
print("LODS", {r.name: sum(tris(c) for c in r.children) for r in sc.objects if r.name in ("lod0", "lod1", "lod2")})

if preview:
    for n in ("lod1", "lod2"): bpy.data.objects[n].location.x = 99
    O = bpy.data.objects
    w = bpy.data.worlds.new("W"); sc.world = w
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN")); sun.data.energy = 3.5; sc.collection.objects.link(sun); sun.rotation_euler = (.8, .2, 2.3)
    cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); sc.collection.objects.link(cam); sc.camera = cam
    sc.render.engine = "BLENDER_EEVEE"; sc.render.resolution_x, sc.render.resolution_y = 960, 540
    def shot(nm, loc, tgt=(0, 0, .5)):
        cam.location = loc; cam.rotation_euler = (V(tgt) - cam.location).to_track_quat("-Z", "Y").to_euler()
        sc.render.filepath = preview + nm + ".png"; bpy.ops.render.render(write_still=True)
    shot("front", (4.8, 6.0, 1.6))
    if "door_R" in parts: parts["door_R"].rotation_euler.z = math.radians(-60)
    if "hood" in parts: parts["hood"].rotation_euler.x = math.radians(-45 if cfg.get("hood_hinge", "rear") == "rear" else 45)
    if "trunk" in parts: parts["trunk"].rotation_euler.x = math.radians(40)
    if "bumper_F" in parts: parts["bumper_F"].location.y += .6
    if "bumper_R" in parts: parts["bumper_R"].location.y -= .6
    if "door_L" in parts: parts["door_L"].location.x -= .5
    shot("exploded", (5.2, 6.5, 3.0))
    shot("exploded_rear", (-5.2, -6.5, 3.0))
    for p in parts.values(): p.rotation_euler = (0, 0, 0)
    if "bumper_F" in parts: parts["bumper_F"].location.y -= .6
    if "bumper_R" in parts: parts["bumper_R"].location.y += .6
    if "door_L" in parts: parts["door_L"].location.x += .5
    for n in ("lod1", "lod2"): bpy.data.objects[n].location.x = 0
    lod0.location.x = 99; bpy.data.objects["lod2"].location.x = 99
    shot("lod1", (4.8, 6.0, 1.6))
    bpy.data.objects["lod1"].location.x = 99; bpy.data.objects["lod2"].location.x = 0
    shot("lod2", (4.8, 6.0, 1.6))
    lod0.location.x = 0; bpy.data.objects["lod1"].location.x = 0
    for o in (sun, cam): bpy.data.objects.remove(o, do_unlink=True)

for img in bpy.data.images:
    if img.size[0] > 1024 or img.size[1] > 1024:
        f = 1024 / max(img.size[0], img.size[1]); img.scale(max(1, int(img.size[0] * f)), max(1, int(img.size[1] * f)))
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_extras=True, export_apply=True, export_image_format="AUTO",
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
                          export_draco_position_quantization=14, export_draco_normal_quantization=10, export_draco_texcoord_quantization=12,
                          export_cameras=False, export_lights=False, export_yup=True)
print("EXPORTED", out)
