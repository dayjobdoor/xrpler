# Renders the banner's scene: blender -b -P scripts/render-image.py -- <textures folder> <out.png> <width> <samples>
# scripts/render-images.ts fetches the textures and sets the text over it. Units are decimetres.
import math
import random
import sys

import bpy
from mathutils import Vector

folder, out, width, samples = sys.argv[sys.argv.index("--") + 1 :]
width, samples = int(width), int(samples)
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, emit=0.0, **more):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    s = m.node_tree.nodes["Principled BSDF"]
    values = {"Base Color": (*color, 1), "Roughness": rough, "Metallic": metal, **more}
    if emit:
        values |= {"Emission Color": (*color, 1), "Emission Strength": emit}
    for key, value in values.items():
        next(i for i in s.inputs if i.name == key).default_value = value
    return m


def textured(name, asset, scale, tint=(1, 1, 1), bump=1.0, rough=None, turn=0.0):
    """A Poly Haven texture by object coordinates, so nothing needs unwrapping."""
    m = material(name)
    t, s = m.node_tree, m.node_tree.nodes["Principled BSDF"]
    coords, mapping = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = scale
    mapping.inputs["Rotation"].default_value = (0, 0, turn)
    t.links.new(coords.outputs["Object"], mapping.inputs["Vector"])

    def image(kind, data):
        n = t.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(f"{folder}/{asset}_{kind}.jpg")
        n.projection, n.projection_blend = "BOX", 0.2
        if data:
            n.image.colorspace_settings.name = "Non-Color"
        t.links.new(mapping.outputs["Vector"], n.inputs["Vector"])
        return n

    mix = t.nodes.new("ShaderNodeVectorMath")
    mix.operation = "MULTIPLY"
    mix.inputs[1].default_value = tint
    t.links.new(image("Diffuse", False).outputs["Color"], mix.inputs[0])
    t.links.new(mix.outputs[0], s.inputs["Base Color"])
    if rough is None:
        t.links.new(image("Rough", True).outputs["Color"], s.inputs["Roughness"])
    else:
        s.inputs["Roughness"].default_value = rough
    normal = t.nodes.new("ShaderNodeNormalMap")
    normal.inputs["Strength"].default_value = bump
    t.links.new(image("nor_gl", True).outputs["Color"], normal.inputs["Color"])
    t.links.new(normal.outputs["Normal"], s.inputs["Normal"])
    return m


def add(mesh, mat, smooth=False, bevel=0.0):
    o = bpy.context.object
    o.data.materials.append(mat)
    if bevel:
        b = o.modifiers.new("bevel", "BEVEL")
        b.width, b.segments, b.limit_method = bevel, 4, "ANGLE"
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
    return o


def box(size, at, mat, bevel=0.03, turn=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at, rotation=(0, 0, turn))
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return add(None, mat, bevel=bevel)


def lathe(profile, at, mat, steps=128, reeds=0.0):
    """A solid of revolution from (radius, height) points; `reeds` cuts every other pair of steps that deep into the outermost radius."""
    outer = max(r for r, _ in profile)
    cut = lambda r, i: r - reeds if r == outer and i % 4 > 1 else r
    verts = [(cut(r, i) * math.cos(2 * math.pi * i / steps), cut(r, i) * math.sin(2 * math.pi * i / steps), z) for r, z in profile for i in range(steps)]
    faces = [(j * steps + i, j * steps + (i + 1) % steps, (j + 1) * steps + (i + 1) % steps, (j + 1) * steps + i) for j in range(len(profile) - 1) for i in range(steps)]
    mesh = bpy.data.meshes.new("lathe")
    mesh.from_pydata(verts, [], faces)
    o = bpy.data.objects.new("lathe", mesh)
    scene.collection.objects.link(o)
    o.location = at
    mesh.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.set_sharp_from_angle(angle=0.7)
    return o


# --- materials --------------------------------------------------------------------------------------------------------
desk = textured("desk", "wood_table_001", (0.07, 0.07, 0.07), (0.78, 0.86, 0.74), 0.8, turn=math.pi / 2)
frame = textured("frame", "black_walnut_veneer_01", (0.12, 0.12, 0.12), (0.5, 0.4, 0.33), 0.6, 0.45)
linen = textured("linen", "rough_linen", (0.5, 0.5, 0.5), (1.0, 0.82, 0.6), 0.5, 0.95)
ceramic = material("ceramic", (0.62, 0.55, 0.45), 0.32, **{"Coat Weight": 0.5, "Coat Roughness": 0.12})
milk = material("milk", (0.95, 0.9, 0.8), 0.18, **{"Subsurface Weight": 0.6, "Subsurface Radius": (0.3, 0.2, 0.15)})
silver = material("silver", (0.9, 0.91, 0.94), 0.17, 1.0)
field = material("field", (0.022, 0.035, 0.08), 0.38, 1.0)
cloth = material("cloth", (0.02, 0.055, 0.17), 0.5, **{"Sheen Weight": 0.3})
page = material("page", (0.82, 0.74, 0.58), 0.85)
gold = material("gold", (0.95, 0.66, 0.28), 0.25, 1.0)
ink = material("ink", (0.05, 0.05, 0.1), 0.6)

# speckles in the glaze
t = ceramic.node_tree
noise, ramp = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeValToRGB")
coords = t.nodes.new("ShaderNodeTexCoord")
noise.inputs["Scale"].default_value = 26
ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.33, (0.16, 0.11, 0.07, 1)
ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.39, (0.66, 0.59, 0.49, 1)
t.links.new(coords.outputs["Object"], noise.inputs["Vector"])
t.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
t.links.new(ramp.outputs["Color"], t.nodes["Principled BSDF"].inputs["Base Color"])

# --- room --------------------------------------------------------------------------------------------------------------
box((40, 9, 0.5), (0, -2.6, -0.25), desk, 0.06)
box((40, 0.9, 0.55), (0, 2.2, 0.05), frame, 0.08)
for x, w in ((-11.9, 1.1), (11.9, 1.1)):
    box((w, 0.8, 16), (x, 2.3, 7), frame, 0.09)
    box((w * 0.45, 0.5, 16), (x - math.copysign(0.72, x), 2.45, 7), frame, 0.06)


def curtain(x0, x1):
    nx, nz = 160, 24
    verts, faces = [], []
    for j in range(nz + 1):
        for i in range(nx + 1):
            u, v = i / nx, j / nz
            fold = 0.24 * math.sin(u * 27 + 0.7 * math.sin(v * 3)) + 0.09 * math.sin(u * 61 + v * 2)
            verts.append((x0 + (x1 - x0) * u + 0.14 * math.sin(v * 4 + x0), 1.45 + fold * (0.7 + 0.3 * v), 0.15 + v * 13))
    for j in range(nz):
        for i in range(nx):
            a = j * (nx + 1) + i
            faces.append((a, a + 1, a + nx + 2, a + nx + 1))
    mesh = bpy.data.meshes.new("curtain")
    mesh.from_pydata(verts, [], faces)
    o = bpy.data.objects.new("curtain", mesh)
    scene.collection.objects.link(o)
    mesh.materials.append(linen)
    for p in mesh.polygons:
        p.use_smooth = True


curtain(-14.5, -9.7)
curtain(10.3, 14.5)

# --- sea, moon, stars ---------------------------------------------------------------------------------------------------
sea = material("sea", (0.004, 0.012, 0.035), 0.12, **{"IOR": 1.33})
t = sea.node_tree
coords, mapping = t.nodes.new("ShaderNodeNewGeometry"), t.nodes.new("ShaderNodeMapping")
mapping.inputs["Scale"].default_value = (0.03, 0.11, 1)
waves, bump = t.nodes.new("ShaderNodeTexNoise"), t.nodes.new("ShaderNodeBump")
waves.inputs["Scale"].default_value, waves.inputs["Detail"].default_value = 1, 6
bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 1.0, 9
t.links.new(coords.outputs["Position"], mapping.inputs["Vector"])
t.links.new(mapping.outputs["Vector"], waves.inputs["Vector"])
t.links.new(waves.outputs["Fac"], bump.inputs["Height"])
t.links.new(bump.outputs["Normal"], t.nodes["Principled BSDF"].inputs["Normal"])
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 1510, -18))
bpy.context.object.scale = (4000, 3000, 1)
add(None, sea)

MOON = Vector((47, 420, 62))
bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=31, location=MOON, rotation=(0.1, 0.25, math.radians(180)))
moon = bpy.context.object
m = bpy.data.materials.new("moon")
m.use_nodes = True
t = m.node_tree
t.nodes.clear()
tex, emit, power = t.nodes.new("ShaderNodeTexImage"), t.nodes.new("ShaderNodeEmission"), t.nodes.new("ShaderNodeVectorMath")
tex.image = bpy.data.images.load(f"{folder}/moon.jpg")
power.operation = "MULTIPLY"
power.inputs[1].default_value = (1.25, 1.12, 0.9)
emit.inputs["Strength"].default_value = 1.7
t.links.new(tex.outputs["Color"], power.inputs[0])
t.links.new(power.outputs[0], emit.inputs["Color"])
t.links.new(emit.outputs[0], t.nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
add(None, m, smooth=True)

star = material("star", (1, 0.93, 0.8), emit=3.0)
verts, faces = [], []
for _ in range(230):
    x, z, r = random.uniform(-420, 420), random.uniform(20, 420), random.choice((0.3, 0.3, 0.4, 0.55, 0.8))
    words = x < 5 and z < 190
    if not words and (Vector((x, 900, z)) * (MOON.y / 900) - MOON).length > 42:
        faces.append(tuple(range(len(verts), len(verts) + 8)))
        verts += [(x + r * math.cos(k * math.pi / 4), 900, z + r * math.sin(k * math.pi / 4)) for k in range(8)]
mesh = bpy.data.meshes.new("stars")
mesh.from_pydata(verts, [], faces)
mesh.materials.append(star)
scene.collection.objects.link(bpy.data.objects.new("stars", mesh))

world = bpy.data.worlds.new("night")
scene.world = world
world.use_nodes = True
t = world.node_tree
coords, split, ramp = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeSeparateXYZ"), t.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].color = (0.013, 0.03, 0.085, 1)
ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.45, (0.0015, 0.0035, 0.015, 1)
t.links.new(coords.outputs["Generated"], split.inputs[0])
t.links.new(split.outputs["Z"], ramp.inputs["Fac"])
t.links.new(ramp.outputs["Color"], t.nodes["Background"].inputs["Color"])


# --- coins ------------------------------------------------------------------------------------------------------------
THICK = 0.16


def coin_parts():
    """A dark coin with a silver rim and the XRP symbol in relief on its face (+z), of radius 1."""
    parts = [lathe([(0, 0.022), (0.86, 0.022), (0.86, THICK - 0.022), (0, THICK - 0.022)], (0, 0, 0), field, 192)]
    rim = [(0.85, 0.02), (0.87, 0.0), (0.985, 0.0), (1, 0.015), (1, THICK - 0.015), (0.985, THICK), (0.87, THICK), (0.85, THICK - 0.02)]
    parts.append(lathe(rim, (0, 0, 0), silver, 480, 0.012))
    before = set(bpy.data.objects)
    bpy.ops.import_curve.svg(filepath=f"{folder}/xrp.svg")
    curves = [o for o in bpy.data.objects if o not in before and o.type == "CURVE"]
    bpy.context.view_layer.update()
    points = [o.matrix_world @ Vector(c) for o in curves for c in o.bound_box]
    low, high = Vector((min(p.x for p in points), min(p.y for p in points), 0)), Vector((max(p.x for p in points), max(p.y for p in points), 0))
    scale = 1.12 / (high.x - low.x)
    for o in curves:
        o.data.extrude = 0.02 / scale
        o.data.bevel_depth, o.data.bevel_resolution = 0.012 / scale, 4
        o.data.materials.clear()
        o.data.materials.append(silver)
        o.scale = tuple(s * scale for s in o.scale)
        o.location = (o.location - (low + high) / 2) * scale + Vector((0, 0, THICK - 0.012))
        parts.append(o)
    coins = bpy.data.collections.new("coin")
    for p in parts:
        for c in list(p.users_collection):
            c.objects.unlink(p)
        coins.objects.link(p)
    return coins


COIN = coin_parts()


def coin(at, rotation, radius=1.0):
    o = bpy.data.objects.new("coin", None)
    o.instance_type, o.instance_collection = "COLLECTION", COIN
    o.location, o.rotation_euler, o.scale = at, rotation, [radius] * 3
    scene.collection.objects.link(o)


# two closed ledgers, and the large coin leaning on them
def ledger(size, at, turn):
    w, d, h = size
    c, s = math.cos(turn), math.sin(turn)
    put = lambda x, y, z: (at[0] + x * c - y * s, at[1] + x * s + y * c, at[2] + z)
    box((w, d, 0.07), put(0, 0, 0.035), cloth, 0.025, turn)
    box((w, d, 0.07), put(0, 0, h - 0.035), cloth, 0.025, turn)
    box((w - 0.14, 0.09, h), put(0, -d / 2 + 0.045, h / 2), cloth, 0.04, turn)
    box((w - 0.12, d - 0.16, h - 0.14), put(0, 0.02, h / 2), page, 0.01, turn)
    for x in (-w / 2 + 0.45, w / 2 - 0.45):
        box((0.07, 0.02, h * 0.98), put(x, -d / 2 - 0.004, h / 2), gold, 0.004, turn)


ledger((5.0, 3.0, 0.72), (3.3, -0.3, 0.0), math.pi + 0.05)
ledger((4.5, 2.7, 0.56), (3.45, -0.3, 0.72), -0.05)
coin((2.95, -2.15, 1.52), (math.radians(73), 0, math.radians(-9)), 1.55)
for i, (x, y, z, turn) in enumerate(((0.55, -2.55, 0, 0.4), (0.62, -2.5, 0.15, 1.3), (0.52, -2.56, 0.3, 2.2), (0.6, -2.52, 0.45, 0.15))):
    coin((x, y, z), (0, 0, turn), 0.92)
coin((-0.95, -3.1, 0), (0, 0, -0.3), 0.92)

# an open ledger: two pages that rise towards the spine, printed from page.png
def open_ledger(at, turn):
    half, depth, steps = 2.35, 3.3, 24
    root = bpy.data.objects.new("open ledger", None)
    scene.collection.objects.link(root)
    m = material("print", rough=0.85)
    t = m.node_tree
    image = t.nodes.new("ShaderNodeTexImage")
    image.image = bpy.data.images.load(f"{folder}/page.png")
    t.links.new(image.outputs["Color"], t.nodes["Principled BSDF"].inputs["Base Color"])
    for side in (-1, 1):
        for layer in range(4):
            reach = half - layer * 0.03
            height = lambda u: 0.34 * math.sqrt(math.sin(math.pi * min(1, 0.04 + u * 0.96) ** 0.55)) * (1 - 0.35 * u) + 0.12 - layer * 0.035
            verts = [(side * u * reach, y * depth / 2, height(u)) for u in (i / steps for i in range(steps + 1)) for y in (-1, 1)]
            faces = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1)[:: side] for i in range(steps)]
            mesh = bpy.data.meshes.new("page")
            mesh.from_pydata(verts, [], faces)
            uv = mesh.uv_layers.new()
            for loop in mesh.loops:
                i, y = divmod(loop.vertex_index, 2)
                uv.data[loop.index].uv = (0.5 + side * i / steps / 2, y)
            for p in mesh.polygons:
                p.use_smooth = True
            mesh.materials.append(m if layer == 0 else page)
            o = bpy.data.objects.new("page", mesh)
            o.parent = root
            scene.collection.objects.link(o)
    cover = box((half * 2 + 0.16, depth + 0.16, 0.08), (0, 0, 0.04), cloth, 0.03)
    cover.parent = root
    root.location, root.rotation_euler = at, (0, 0, turn)


open_ledger((-4.7, -2.5, 0), 0.16)
# a pen lying across it
pen = lathe([(0, 0), (0.02, 0.02), (0.075, 0.42), (0.085, 0.5), (0.095, 1.4), (0.095, 2.5), (0.07, 2.6), (0, 2.62)], (-3.35, -3.75, 0.56), ink, 48)
pen.rotation_euler = (math.radians(90), 0, math.radians(118))
band = lathe([(0.097, 1.38), (0.102, 1.4), (0.102, 1.5), (0.097, 1.52)], (0, 0, 0), gold, 48)
band.parent = pen

# --- hot milk -----------------------------------------------------------------------------------------------------------
cup = (6.75, -1.95, 0.0)
wall = [(0, 0), (0.92, 0), (1.02, 0.05), (1.22, 0.5), (1.33, 1.2), (1.36, 2.15), (1.345, 2.21), (1.31, 2.23), (1.27, 2.2), (1.24, 1.9), (1.2, 1.2), (1.08, 0.5), (0.9, 0.2), (0, 0.18)]
lathe(wall, cup, ceramic)
lathe([(0, 1.96), (1.17, 1.96), (1.225, 1.985), (1.25, 2.02)], cup, milk)
handle = bpy.data.curves.new("handle", "CURVE")
handle.dimensions, handle.bevel_depth, handle.bevel_resolution = "3D", 0.155, 8
spline = handle.splines.new("BEZIER")
spline.bezier_points.add(3)
for p, (x, z) in zip(spline.bezier_points, ((1.25, 1.78), (1.98, 1.72), (2.0, 0.95), (1.2, 0.62))):
    p.co, p.handle_left_type, p.handle_right_type = (x, 0, z), "AUTO", "AUTO"
o = bpy.data.objects.new("handle", handle)
o.location, o.rotation_euler = cup, (0, 0, math.radians(-28))
handle.materials.append(ceramic)
scene.collection.objects.link(o)

# steam: noise in a box, thinner towards its edge and top
bpy.ops.mesh.primitive_cube_add(size=1, location=(cup[0], cup[1], 4.0))
bpy.context.object.scale = (2.6, 2.0, 4.0)
steam = bpy.data.materials.new("steam")
steam.use_nodes = True
t = steam.node_tree
t.nodes.clear()
coords, mapping, noise = t.nodes.new("ShaderNodeTexCoord"), t.nodes.new("ShaderNodeMapping"), t.nodes.new("ShaderNodeTexNoise")
mapping.inputs["Scale"].default_value = (2.3, 2.3, 1.15)
noise.inputs["Scale"].default_value, noise.inputs["Detail"].default_value, noise.inputs["Distortion"].default_value = 1.9, 3, 1.5
t.links.new(coords.outputs["Object"], mapping.inputs["Vector"])
t.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
split = t.nodes.new("ShaderNodeSeparateXYZ")
t.links.new(coords.outputs["Object"], split.inputs[0])


def math_node(operation, a, b):
    n = t.nodes.new("ShaderNodeMath")
    n.operation = operation
    for socket, value in zip(n.inputs, (a, b)):
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            t.links.new(value, socket)
    return n.outputs[0]


radius = math_node("SQRT", math_node("ADD", math_node("MULTIPLY", split.outputs["X"], split.outputs["X"]), math_node("MULTIPLY", split.outputs["Y"], split.outputs["Y"])), 0)
edge = math_node("MAXIMUM", math_node("SUBTRACT", 1, math_node("MULTIPLY", radius, 2.7)), 0)
top = math_node("MAXIMUM", math_node("SUBTRACT", 0.5, split.outputs["Z"]), 0)
wisps = math_node("MAXIMUM", math_node("SUBTRACT", noise.outputs["Fac"], 0.53), 0)
density = math_node("MULTIPLY", math_node("MULTIPLY", math_node("MULTIPLY", wisps, edge), top), 30)
volume, end = t.nodes.new("ShaderNodeVolumePrincipled"), t.nodes.new("ShaderNodeOutputMaterial")
volume.inputs["Color"].default_value = (1, 0.97, 0.92, 1)
volume.inputs["Anisotropy"].default_value = 0.35
t.links.new(density, volume.inputs["Density"])
t.links.new(volume.outputs[0], end.inputs["Volume"])
bpy.context.object.data.materials.append(steam)


# --- light and camera ----------------------------------------------------------------------------------------------------
def light(kind, at, target, energy, color, size):
    data = bpy.data.lights.new(kind, kind)
    data.energy, data.color = energy, color
    if kind == "AREA":
        data.size = size
    else:
        data.angle = size
    o = bpy.data.objects.new(kind, data)
    o.location = at
    o.rotation_euler = (Vector(target) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(o)


light("SUN", MOON, (2, -2, 0), 1.5, (0.72, 0.82, 1.0), 0.03)
light("AREA", (-8, -9, 8), (3, -1.5, 0.8), 1900, (1.0, 0.62, 0.32), 2.5)
light("AREA", (-1.5, -14, 12), (3, -2, 1.4), 900, (1.0, 0.82, 0.62), 4.0)

camera = bpy.data.cameras.new("camera")
camera.lens, camera.clip_end = 29, 5000
camera.dof.use_dof, camera.dof.focus_distance, camera.dof.aperture_fstop = True, 15.6, 1.1
o = bpy.data.objects.new("camera", camera)
o.location = (0, -18, 5.3)
o.rotation_euler = (Vector((0, 0, 3.75)) - o.location).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(o)
scene.camera = o

scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "METAL"
prefs.get_devices()
for device in prefs.devices:
    device.use = True
scene.cycles.device = "GPU"
scene.cycles.samples, scene.cycles.use_denoising = samples, True
scene.cycles.volume_step_rate = 0.5
scene.cycles.caustics_reflective = False
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = 0.35
scene.render.resolution_x, scene.render.resolution_y, scene.render.resolution_percentage = width, width // 2, 100
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
