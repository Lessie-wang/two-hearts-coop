"""
Blender 5.2 headless 3D asset pipeline for 《双人成旅 3D · Two Hearts》
v7 Fluffy Plush (*Human: Fall Flat* / *Party Animals* / Jellycat) Bean-Eyed Cuties!

Key visual signature:
  - Tiny, wide-set glossy dark button/bean eyes (NO sclera whites, NO eyelashes, NO brows!)
    with ONE tiny crisp pinpoint sparkle, rosy plush cheek blush & minimal sweet smile!
  - Squishy chubby marshmallow onesie / kigurumi silhouettes with chunky paws & booties!
  - Real 3D cotton-cloud sherpa fleece tufts + uniform triplanar UVs paired with single-pass
    Three.js MeshPhysicalMaterial `sheen` + micro-wool `bumpMap` (`Plush_*` materials)!
  - Preserves exact KayKit Armature, handslot.r socket, and all 15 skeletal animations!

  - public/models/cody.glb -> 星凛 (雾蓝毛绒兜帽斗篷软萌豆豆眼 + 蓝白星芒钉枪)
  - public/models/may.glb  -> 小梅 (草莓粉毛绒小熊连体衣豆豆眼 + 爱心玩具巨锤)
"""
import bmesh
import bpy
import math
import numpy as np
import os
from mathutils import Euler, Matrix, Vector

OUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

RIG_BASE = os.path.abspath(os.path.join(os.path.dirname(__file__), "rig_base"))

KEEP_ANIMS = {
    "Idle",
    "Running_A",
    "Walking_A",
    "Jump_Start",
    "Jump_Idle",
    "Jump_Land",
    "1H_Ranged_Shoot",
    "2H_Ranged_Shoot",
    "1H_Melee_Attack_Chop",
    "2H_Melee_Attack_Chop",
    "2H_Melee_Attack_Spin",
    "Dodge_Forward",
    "Spellcasting",
    "Cheer",
    "Hit_A",
}

# Soft chubby marshmallow head ellipsoid center & radii (Blender Z-up, facing -Y)
HEAD_CX, HEAD_CY, HEAD_CZ = 0.0, -0.015, 1.54
HEAD_RX, HEAD_RY, HEAD_RZ = 0.45, 0.42, 0.40


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, rgba, rough=0.88, metal=0.0, emit_rgba=None, emit_str=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit_rgba and emit_str > 0 and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emit_rgba
        bsdf.inputs["Emission Strength"].default_value = emit_str
    return mat


def set_smooth(obj):
    if obj.type != "MESH" or not obj.data.polygons:
        return
    obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
    obj.data.update()


def assign_mat(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def add_solidify(obj, thickness=0.044, offset=-1.0):
    mod = obj.modifiers.new("Solidify", "SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    mod.use_even_offset = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)


def recalc_normals_out(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def apply_box_uvs(bm, scale=2.4):
    """Triplanar box-projected UVs so Three.js fleece micro-bump maps cleanly with zero distortion."""
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv_layer].uv = (co.x * scale, co.z * scale)


def tag_weights(obj, weights_dict):
    obj.vertex_groups.clear()
    vgs = {}

    def get_vg(name):
        if name not in vgs:
            vgs[name] = obj.vertex_groups.new(name=name)
        return vgs[name]

    if callable(weights_dict):
        for v in obj.data.vertices:
            for bname, w in weights_dict(v.co).items():
                if w > 0.001:
                    get_vg(bname).add([v.index], float(w), "REPLACE")
    else:
        all_idx = [v.index for v in obj.data.vertices]
        for bname, w in weights_dict.items():
            if w > 0.001:
                get_vg(bname).add(all_idx, float(w), "REPLACE")


def create_mesh_obj(name, bm, mat, weights, smooth=True, uv_scale=2.4):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    apply_box_uvs(bm, uv_scale)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if smooth:
        set_smooth(obj)
    tag_weights(obj, weights)
    return obj


def head_surface_y_front(x, z):
    nx = (x - HEAD_CX) / HEAD_RX
    nz = (z - HEAD_CZ) / HEAD_RZ
    rem = max(0.02, 1.0 - nx * nx - nz * nz)
    ny = -math.sqrt(rem)
    cheek = 0.032 * math.exp(-((z - (HEAD_CZ - 0.10)) / 0.15) ** 2) * (1.0 - min(1.0, abs(nx)))
    return HEAD_CY + ny * HEAD_RY - cheek * 0.35


def build_marshmallow_head(skin_mat):
    """Squishy rounded Human-Fall-Flat / Jellycat marshmallow head with soft plump cheeks."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=24, radius=1.0)
    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        cheek_band = math.exp(-((z + 0.24) / 0.44) ** 2)
        sx = HEAD_RX * (1.0 + 0.08 * cheek_band)
        sy = HEAD_RY * (1.0 + 0.03 * cheek_band)
        sz = HEAD_RZ * (0.96 if z < 0 else 1.02)
        px = HEAD_CX + x * sx
        py = HEAD_CY + y * sy
        pz = HEAD_CZ + z * sz
        if y < -0.1:
            cheek_f = 0.032 * math.exp(-((pz - (HEAD_CZ - 0.10)) / 0.15) ** 2) * (1.0 - min(1.0, abs(x)))
            py -= cheek_f * 0.35
        v.co = Vector((px, py, pz))
    parts = [create_mesh_obj("MarshmallowHead", bm, skin_mat, {"head": 1.0})]

    # Tiny soft button nose bump
    bm_n = bmesh.new()
    bmesh.ops.create_uvsphere(bm_n, u_segments=12, v_segments=8, radius=0.015)
    ny = head_surface_y_front(0.0, HEAD_CZ - 0.08)
    for v in bm_n.verts:
        v.co.x *= 1.15
        v.co.y *= 0.65
        v.co.z *= 0.80
        v.co += Vector((0.0, ny - 0.005, HEAD_CZ - 0.08))
    parts.append(create_mesh_obj("TinyNose", bm_n, skin_mat, {"head": 1.0}))
    return parts


def make_face_oval(name, mat, cx, cz, rx, rz, offset=0.005, segs=18, thickness=0.004):
    bm = bmesh.new()
    cy_f = head_surface_y_front(cx, cz) - offset
    vc_f = bm.verts.new((cx, cy_f, cz))
    ring_f, ring_b = [], []
    for i in range(segs):
        a = (i / segs) * math.tau
        wx = cx + math.cos(a) * rx
        wz = cz + math.sin(a) * rz
        wy = head_surface_y_front(wx, wz) - offset
        ring_f.append(bm.verts.new((wx, wy, wz)))
        ring_b.append(bm.verts.new((wx, wy + thickness, wz)))
    for i in range(segs):
        ni = (i + 1) % segs
        bm.faces.new((vc_f, ring_f[i], ring_f[ni]))
        bm.faces.new((ring_f[i], ring_b[i], ring_b[ni], ring_f[ni]))
    return create_mesh_obj(name, bm, mat, {"head": 1.0})


def make_face_smile(name, mat, cx, cz, half_w=0.036, curve_drop=0.016, width=0.011, offset=0.008):
    bm = bmesh.new()
    pts = []
    for k in range(9):
        t = k / 8.0
        px = cx + (t * 2.0 - 1.0) * half_w
        pz = cz + curve_drop * ((t * 2.0 - 1.0) ** 2)
        pts.append((px, pz))
    top_f, bot_f, top_b, bot_b = [], [], [], []
    n = len(pts)
    for i, (px, pz) in enumerate(pts):
        t = i / (n - 1)
        if i == 0:
            dx, dz = pts[1][0] - px, pts[1][1] - pz
        elif i == n - 1:
            dx, dz = px - pts[i - 1][0], pz - pts[i - 1][1]
        else:
            dx, dz = pts[i + 1][0] - pts[i - 1][0], pts[i + 1][1] - pts[i - 1][1]
        tl = math.hypot(dx, dz) or 1.0
        nx, nz = -dz / tl, dx / tl
        hw = width * (0.45 + 0.55 * math.sin(t * math.pi)) * 0.5
        tx, tz = px + nx * hw, pz + nz * hw
        bx, bz = px - nx * hw, pz - nz * hw
        ty = head_surface_y_front(tx, tz) - offset
        by = head_surface_y_front(bx, bz) - offset
        top_f.append(bm.verts.new((tx, ty, tz)))
        bot_f.append(bm.verts.new((bx, by, bz)))
        top_b.append(bm.verts.new((tx, ty + 0.008, tz)))
        bot_b.append(bm.verts.new((bx, by + 0.008, bz)))
    for i in range(n - 1):
        bm.faces.new((top_f[i], bot_f[i], bot_f[i + 1], top_f[i + 1]))
        bm.faces.new((top_b[i + 1], bot_b[i + 1], bot_b[i], top_b[i]))
        bm.faces.new((top_f[i], top_f[i + 1], top_b[i + 1], top_b[i]))
        bm.faces.new((bot_b[i], bot_b[i + 1], bot_f[i + 1], bot_f[i]))
    bm.faces.new((top_f[0], top_b[0], bot_b[0], bot_f[0]))
    bm.faces.new((top_f[-1], bot_f[-1], bot_b[-1], top_b[-1]))
    return create_mesh_obj(name, bm, mat, {"head": 1.0})


def build_plush_bean_face(eye_tint=(0.05, 0.035, 0.045), blush_tint=(1.0, 0.60, 0.68), is_smirk=False):
    """Adorable tiny wide-set glossy button/bean eyes — ZERO white sclera, ZERO lashes, ZERO brows!"""
    parts = []
    bean_mat = make_mat("EyeBean", (*eye_tint, 1.0), rough=0.06, metal=0.05)
    shine_mat = make_mat("EyeShine", (1.0, 1.0, 1.0, 1.0), rough=0.04, emit_rgba=(1.0, 1.0, 1.0, 1.0), emit_str=0.85)
    blush_mat = make_mat("Plush_Blush", (*blush_tint, 1.0), rough=0.90)
    smile_mat = make_mat("CuteSmile", (0.46, 0.24, 0.24, 1.0), rough=0.65)

    eye_x = 0.158
    eye_z = HEAD_CZ - 0.032

    for side in (-1, 1):
        cx = side * eye_x
        ey = head_surface_y_front(cx, eye_z)
        # Plump 3D glossy glass-bead button eye
        bm_e = bmesh.new()
        bmesh.ops.create_uvsphere(bm_e, u_segments=18, v_segments=14, radius=1.0)
        for v in bm_e.verts:
            v.co = Vector((cx + v.co.x * 0.038, ey + v.co.y * 0.024 - 0.004, eye_z + v.co.z * 0.045))
        parts.append(create_mesh_obj(f"BeanEye_{side}", bm_e, bean_mat, {"head": 1.0}))

        # Single crisp tiny white pinpoint sparkle at upper-left of each button eye
        sx = cx - 0.012
        sz = eye_z + 0.016
        sy = head_surface_y_front(sx, sz)
        bm_s = bmesh.new()
        bmesh.ops.create_uvsphere(bm_s, u_segments=10, v_segments=8, radius=0.0125)
        for v in bm_s.verts:
            v.co = Vector((sx + v.co.x, sy + v.co.y * 0.45 - 0.025, sz + v.co.z))
        parts.append(create_mesh_obj(f"BeanShine_{side}", bm_s, shine_mat, {"head": 1.0}))

        # Soft rosy plush cheek blush pillows tucked gently under outer eye corners
        parts.append(make_face_oval(f"Blush_{side}", blush_mat, side * 0.232, HEAD_CZ - 0.112, 0.064, 0.034, offset=0.0045))

    # Tiny sweet minimal smile (or gentle cozy smile for Xinglin)
    if is_smirk:
        parts.append(make_face_smile("Smile", smile_mat, 0.0, HEAD_CZ - 0.150, half_w=0.032, curve_drop=0.010, width=0.010))
    else:
        parts.append(make_face_smile("Smile", smile_mat, 0.0, HEAD_CZ - 0.152, half_w=0.038, curve_drop=0.018, width=0.011))
    return parts


def make_puff_cluster(name, mat, points_and_radii, weights):
    """Joins organically overlapping cotton-cloud spheres into one fuzzy sherpa tuft mesh."""
    bm = bmesh.new()
    for (px, py, pz, r) in points_and_radii:
        bmesh.ops.create_uvsphere(
            bm,
            u_segments=12,
            v_segments=9,
            radius=r,
            matrix=Matrix.Translation((px, py, pz)),
        )
    return create_mesh_obj(name, bm, mat, weights)


def make_cloud_trim_loop(name, mat, center_fn, count, base_r, weights, jitter=0.14):
    """Generates a cozy scalloped ring of overlapping cotton-cloud fleece puffs."""
    pts = []
    for i in range(count):
        t = i / count
        p = center_fn(t)
        wave = 1.0 + jitter * math.sin(i * 2.3 + 0.7)
        pts.append((p[0], p[1], p[2], base_r * wave))
    return make_puff_cluster(name, mat, pts, weights)


def make_rounded_bang_puff(name, mat, cx, cy, cz, rx, ry, rz, rot_euler=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=1.0)
    rm = Euler(rot_euler, "XYZ").to_matrix()
    for v in bm.verts:
        p = Vector((v.co.x * rx, v.co.y * ry, v.co.z * rz))
        v.co = (rm @ p) + Vector((cx, cy, cz))
    return create_mesh_obj(name, bm, mat, {"head": 1.0})


def make_tube_limb(name, mat, p0, p1, r0, r1, weights_fn, segs=18, rings=6):
    v0, v1 = Vector(p0), Vector(p1)
    axis = v1 - v0
    z_dir = axis.normalized()
    up = Vector((0, 0, 1)) if abs(z_dir.z) < 0.92 else Vector((0, 1, 0))
    x_dir = up.cross(z_dir).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    bm = bmesh.new()
    loops = []
    for k in range(rings + 1):
        t = k / rings
        c = v0 + axis * t
        r = r0 * (1 - t) + r1 * t
        loop = []
        for s in range(segs):
            a = (s / segs) * math.tau
            loop.append(bm.verts.new(c + (x_dir * math.cos(a) + y_dir * math.sin(a)) * r))
        loops.append(loop)
    for k in range(rings):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((loops[k][s], loops[k][ns], loops[k + 1][ns], loops[k + 1][s]))
    bm.faces.new(list(reversed(loops[0])))
    bm.faces.new(loops[-1])
    return create_mesh_obj(name, bm, mat, weights_fn)


def make_lathe(name, mat, profile_rz, weights_fn, segs=28, pleat_amp=0.0, pleat_count=10, y_scale=1.0, x_scale=1.0, cy_off=0.0):
    bm = bmesh.new()
    loops = []
    for r, z in profile_rz:
        loop = []
        for s in range(segs):
            a = (s / segs) * math.tau
            pleat = 1.0 + pleat_amp * math.sin(a * pleat_count) if z < 0.85 else 1.0
            rr = r * pleat
            loop.append(bm.verts.new((math.cos(a) * rr * x_scale, cy_off + math.sin(a) * rr * y_scale, z)))
        loops.append(loop)
    for k in range(len(loops) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((loops[k][s], loops[k][ns], loops[k + 1][ns], loops[k + 1][s]))
    bm.faces.new(list(reversed(loops[0])))
    bm.faces.new(loops[-1])
    return create_mesh_obj(name, bm, mat, weights_fn)


def make_plush_bow(name, mat, center, scale=1.0, rot_euler=(0, 0, 0), bone="chest"):
    parts = []
    cx, cy, cz = center
    rot_m = Euler(rot_euler, "XYZ").to_matrix()

    bm_k = bmesh.new()
    bmesh.ops.create_uvsphere(bm_k, u_segments=12, v_segments=8, radius=0.052 * scale)
    for v in bm_k.verts:
        v.co = (rot_m @ Vector((v.co.x, v.co.y * 0.78, v.co.z))) + Vector((cx, cy, cz))
    parts.append(create_mesh_obj(f"{name}_K", bm_k, mat, {bone: 1.0}))

    for side in (-1, 1):
        bm_l = bmesh.new()
        bmesh.ops.create_uvsphere(bm_l, u_segments=14, v_segments=10, radius=0.095 * scale)
        for v in bm_l.verts:
            p = Vector((v.co.x * 1.12 + side * 0.092 * scale, v.co.y * 0.52, v.co.z * 0.86))
            v.co = (rot_m @ p) + Vector((cx, cy, cz))
        parts.append(create_mesh_obj(f"{name}_L_{side}", bm_l, mat, {bone: 1.0}))
    return parts


def make_fluffy_hood(name, outer_mat, trim_mat, is_bear=False):
    """Cozy thick rounded plush fleece hood framed by a physical 3D cotton-cloud sherpa ring!"""
    parts = []
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=24, radius=1.0)
    del_v = []
    for v in bm.verts:
        x, y, z = v.co.x, v.co.y, v.co.z
        if y < -0.18:
            fx = x / 0.85
            fz = (z + 0.06) / 0.78
            if fx * fx + fz * fz < 1.0:
                del_v.append(v)
                continue
        if z < -0.68 and y < 0.06:
            del_v.append(v)
            continue
        sx = HEAD_RX + 0.13
        sy = HEAD_RY + 0.14
        sz = HEAD_RZ + 0.13
        px = HEAD_CX + x * sx
        py = HEAD_CY + 0.052 + y * sy + (0.07 * max(0.0, y) if not is_bear else 0.02 * max(0.0, y))
        pz = HEAD_CZ + 0.042 + z * sz
        v.co = Vector((px, py, pz))
    bmesh.ops.delete(bm, geom=del_v, context="VERTS")
    outer = create_mesh_obj(f"{name}_Shell", bm, outer_mat, {"head": 1.0})
    add_solidify(outer, thickness=0.064, offset=-1.0)
    tag_weights(outer, {"head": 1.0})
    parts.append(outer)

    # Physical 3D cotton-cloud sherpa fleece trim framing the entire face opening!
    tuft_pts = []
    n_tufts = 26
    for i in range(n_tufts):
        t = i / (n_tufts - 1)
        a = -0.34 * math.pi + t * (1.68 * math.pi)
        fx = math.cos(a) * 0.482
        fz = math.sin(a) * 0.415 + HEAD_CZ + 0.012
        fy = HEAD_CY - 0.258 - (0.048 * max(0.0, math.sin(a)))
        rr = (0.074 if is_bear else 0.064) * (1.0 + 0.14 * math.sin(i * 2.1))
        tuft_pts.append((fx, fy, fz, rr))
    parts.append(make_puff_cluster(f"{name}_SherpaRim", trim_mat, tuft_pts, {"head": 1.0}))
    return parts


def make_chubby_onesie_torso(name, body_mat, trim_mat, belly_mat=None):
    """Squishy pear-shaped Human-Fall-Flat / Party-Animals plush kigurumi body + fluffy collar!"""
    parts = []

    def body_w(co):
        if co.z > 0.96:
            return {"chest": 1.0}
        elif co.z > 0.66:
            t = (co.z - 0.66) / 0.30
            return {"chest": t * 0.55, "spine": 1.0 - t * 0.55}
        return {"spine": 0.30, "hips": 0.70}

    parts.append(make_lathe(
        f"{name}_Body",
        body_mat,
        [
            (0.22, 0.43),
            (0.305, 0.52),
            (0.315, 0.68),
            (0.275, 0.88),
            (0.245, 1.06),
            (0.215, 1.16),
            (0.11, 1.22),
        ],
        body_w,
        segs=26,
        y_scale=0.92,
    ))

    # Fluffy round belly tummy patch (gives instant teddy-bear kigurumi charm!)
    if belly_mat:
        bm_t = bmesh.new()
        bmesh.ops.create_uvsphere(bm_t, u_segments=18, v_segments=14, radius=1.0)
        for v in bm_t.verts:
            v.co = Vector((v.co.x * 0.175, -0.235 + v.co.y * 0.088, 0.76 + v.co.z * 0.21))
        parts.append(create_mesh_obj(f"{name}_Belly", bm_t, belly_mat, {"chest": 0.25, "spine": 0.55, "hips": 0.20}))

    # Cozy cotton-cloud sherpa collar around neck/shoulders
    parts.append(make_cloud_trim_loop(
        f"{name}_CollarPuffs",
        trim_mat,
        lambda t: (math.cos(t * math.tau) * 0.255, math.sin(t * math.tau) * 0.245, 1.145),
        18,
        0.072,
        {"chest": 1.0},
    ))
    return parts


def make_chubby_arm_pair(name, sleeve_mat, cuff_mat, paw_mat):
    """Chubby squishy plush sleeves + fluffy wrist puffs + plump rounded paws."""
    parts = []
    for side_tag, sign in (("l", 1.0), ("r", -1.0)):
        ua = f"upperarm.{side_tag}"
        la = f"lowerarm.{side_tag}"
        hd = f"hand.{side_tag}"

        def arm_w(co, ua=ua, la=la):
            ax = abs(co.x)
            if ax < 0.34:
                return {"chest": 0.28, ua: 0.72}
            elif ax < 0.44:
                return {ua: 1.0}
            elif ax < 0.50:
                t = (0.50 - ax) / 0.06
                return {ua: t, la: 1.0 - t}
            return {la: 1.0}

        bm_sh = bmesh.new()
        bmesh.ops.create_uvsphere(bm_sh, u_segments=16, v_segments=12, radius=0.118)
        for v in bm_sh.verts:
            v.co = Vector((sign * 0.245 + v.co.x * 1.15, v.co.y * 0.98, 1.102 + v.co.z * 0.96))
        parts.append(create_mesh_obj(f"{name}_Sh_{side_tag}", bm_sh, sleeve_mat, {"chest": 0.30, ua: 0.70}))

        parts.append(make_tube_limb(f"{name}_UA_{side_tag}", sleeve_mat, (sign * 0.20, 0.0, 1.107), (sign * 0.454, 0.014, 1.107), 0.112, 0.098, arm_w, segs=16, rings=4))
        parts.append(make_tube_limb(f"{name}_LA_{side_tag}", sleeve_mat, (sign * 0.454, 0.014, 1.107), (sign * 0.70, 0.0, 1.107), 0.098, 0.088, {la: 1.0}, segs=16, rings=4))

        # Fluffy sherpa wrist cuff clouds
        parts.append(make_cloud_trim_loop(
            f"{name}_Cuff_{side_tag}",
            cuff_mat,
            lambda t, sx=sign * 0.695: (sx, math.cos(t * math.tau) * 0.088, 1.107 + math.sin(t * math.tau) * 0.088),
            10,
            0.048,
            {la: 1.0},
        ))

        # Plump cute rounded plush paw hand
        bm_h = bmesh.new()
        bmesh.ops.create_uvsphere(bm_h, u_segments=16, v_segments=12, radius=0.092)
        for v in bm_h.verts:
            v.co = Vector((sign * 0.80 + v.co.x * 1.16, v.co.y * 0.95, 1.104 + v.co.z * 0.92))
        parts.append(create_mesh_obj(f"{name}_Paw_{side_tag}", bm_h, paw_mat, {hd: 1.0}))
    return parts


def make_chubby_booties(name, body_mat, sole_mat):
    """Stubby squishy plush legs & plump rounded booties touching z = 0.0 cleanly."""
    parts = []
    for side_tag, sx in (("l", 0.171), ("r", -0.171)):
        ul = f"upperleg.{side_tag}"
        ll = f"lowerleg.{side_tag}"
        ft = f"foot.{side_tag}"

        def leg_w(co, ul=ul, ll=ll):
            if co.z > 0.34:
                return {ul: 1.0}
            elif co.z > 0.24:
                t = (co.z - 0.24) / 0.10
                return {ul: t, ll: 1.0 - t}
            return {ll: 1.0}

        parts.append(make_tube_limb(f"{name}_Leg_{side_tag}", body_mat, (sx, 0.0, 0.50), (sx, 0.01, 0.12), 0.108, 0.102, leg_w, segs=18, rings=5))

        bm_b = bmesh.new()
        bmesh.ops.create_uvsphere(bm_b, u_segments=20, v_segments=14, radius=1.0)
        for v in bm_b.verts:
            v.co = Vector((sx + v.co.x * 0.124, -0.048 + v.co.y * 0.168, 0.082 + max(-0.45, v.co.z) * 0.108))
        parts.append(create_mesh_obj(f"{name}_Boot_{side_tag}", bm_b, body_mat, {ft: 1.0}))

        bm_s = bmesh.new()
        bmesh.ops.create_uvsphere(bm_s, u_segments=20, v_segments=10, radius=1.0)
        for v in bm_s.verts:
            v.co = Vector((sx + v.co.x * 0.130, -0.048 + v.co.y * 0.174, 0.042 + max(-1.0, min(0.22, v.co.z)) * 0.042))
        parts.append(create_mesh_obj(f"{name}_Sole_{side_tag}", bm_s, sole_mat, {ft: 1.0}))
    return parts


def make_plush_cloak(name, outer_mat, trim_mat):
    """Cozy thick plush sky-blue back cape with scalloped cotton-cloud sherpa hem border!"""
    parts = []
    bm = bmesh.new()
    rows, cols = 10, 17
    grid = []
    for r in range(rows):
        t = r / (rows - 1)
        z_base = 1.16 - t * 0.78
        half_ang = 0.86 + t * 0.34
        rad_x = 0.28 + t * 0.22
        rad_y = 0.26 + t * 0.24
        row_v = []
        for c in range(cols):
            u = (c / (cols - 1)) * 2.0 - 1.0
            ang = math.pi * 0.5 + u * half_ang
            wave = 0.025 * t * math.cos(u * math.pi * 2.0)
            x = math.cos(ang) * (rad_x + wave)
            y = math.sin(ang) * (rad_y + wave) + 0.04 + 0.12 * t ** 1.2
            z = z_base + 0.045 * t * (u * u)  # gentle cozy rounded cape curve
            row_v.append(bm.verts.new((x, y, z)))
        grid.append(row_v)
    for r in range(rows - 1):
        for c in range(cols - 1):
            bm.faces.new((grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]))

    def cloak_w(co):
        if co.z > 1.00:
            return {"chest": 1.0}
        elif co.z > 0.68:
            t = (co.z - 0.68) / 0.32
            return {"chest": t * 0.62, "spine": 1.0 - t * 0.62}
        t = max(0.0, (co.z - 0.38) / 0.30)
        return {"spine": t * 0.50, "hips": 1.0 - t * 0.50}

    cloak = create_mesh_obj(name, bm, outer_mat, cloak_w)
    add_solidify(cloak, thickness=0.052, offset=0.0)
    tag_weights(cloak, cloak_w)
    parts.append(cloak)

    # Fluffy cotton-cloud hem border along the entire bottom curve of the blue cape!
    hem_pts = []
    for c in range(15):
        u = (c / 14.0) * 2.0 - 1.0
        ang = math.pi * 0.5 + u * (0.86 + 0.34)
        wave = 0.025 * math.cos(u * math.pi * 2.0)
        hx = math.cos(ang) * (0.50 + wave)
        hy = math.sin(ang) * (0.50 + wave) + 0.16
        hz = 0.38 + 0.045 * (u * u)
        hem_pts.append((hx, hy, hz, 0.064 * (1.0 + 0.14 * math.sin(c * 2.1))))
    parts.append(make_puff_cluster(f"{name}_HemClouds", trim_mat, hem_pts, {"spine": 0.45, "hips": 0.55}))
    return parts


def recolor_nailgun_pastel(img):
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)
    r, g, b = px[:, :, 0].copy(), px[:, :, 1].copy(), px[:, :, 2].copy()
    lum = 0.3 * r + 0.5 * g + 0.2 * b
    dark = lum < 0.22
    mid = (~dark) & (lum < 0.56)
    light = lum >= 0.56
    px[dark, 0], px[dark, 1], px[dark, 2] = 0.18, 0.42, 0.78
    px[mid, 0] = np.clip(0.42 + lum[mid] * 0.45, 0, 1)
    px[mid, 1] = np.clip(0.76 + lum[mid] * 0.25, 0, 1)
    px[mid, 2] = 0.96
    px[light, 0] = np.clip(0.95, 0, 1)
    px[light, 1] = np.clip(0.96, 0, 1)
    px[light, 2] = 1.0
    img.pixels[:] = px.reshape(-1).tolist()
    img.pack()


def finalize_and_join(parts, arm, mesh_name):
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    hero = bpy.context.view_layer.objects.active
    hero.name = mesh_name
    hero.parent = arm
    mod = hero.modifiers.new("Armature", "ARMATURE")
    mod.object = arm
    return hero


def prune_actions():
    for act in list(bpy.data.actions):
        base = act.name.split(".")[0]
        if act.name not in KEEP_ANIMS and base not in KEEP_ANIMS:
            bpy.data.actions.remove(act)
        else:
            act.use_fake_user = True


def push_kept_actions_to_nla(arm_obj):
    if not arm_obj.animation_data:
        arm_obj.animation_data_create()
    while arm_obj.animation_data.nla_tracks:
        arm_obj.animation_data.nla_tracks.remove(arm_obj.animation_data.nla_tracks[0])
    for act in sorted(bpy.data.actions, key=lambda a: a.name):
        base = act.name.split(".")[0]
        if act.name in KEEP_ANIMS or base in KEEP_ANIMS:
            track = arm_obj.animation_data.nla_tracks.new()
            track.name = base
            strip = track.strips.new(base, int(act.frame_range[0]), act)
            strip.name = base
    arm_obj.animation_data.action = bpy.data.actions.get("Idle")


def build_xinglin_plush():
    """P1: 星凛 — Fluffy Powder-Cobalt Blue Cloak Fleece Plush Doll with Tiny Bean Eyes!"""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RIG_BASE, "cody.glb"))
    prune_actions()
    arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
    push_kept_actions_to_nla(arm)

    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name.startswith(("XinglinMesh", "Icosphere")):
            bpy.data.objects.remove(obj, do_unlink=True)

    skin_mat = make_mat("SkinSoft", (1.0, 0.89, 0.82, 1.0), rough=0.74)
    hair_mat = make_mat("HairSoft_Silver", (0.76, 0.85, 0.98, 1.0), rough=0.74)
    cloak_blue = make_mat("Plush_CloakBlue", (0.20, 0.52, 0.92, 1.0), rough=0.92)
    sky_body = make_mat("Plush_SkyBody", (0.38, 0.66, 0.96, 1.0), rough=0.92)
    cream_fleece = make_mat("Plush_CreamFleece", (1.0, 0.96, 0.90, 1.0), rough=0.95)
    star_gold = make_mat("Plush_StarGold", (1.0, 0.82, 0.34, 1.0), rough=0.80)

    parts = []
    parts.extend(build_marshmallow_head(skin_mat))
    parts.extend(build_plush_bean_face(eye_tint=(0.04, 0.05, 0.08), blush_tint=(1.0, 0.64, 0.72), is_smirk=True))

    # Soft chunky marshmallow silver bangs peeking gently under the fluffy hood
    for bx, bz, rx, rz, ry_rot in [
        (-0.18, 1.80, 0.13, 0.085, -0.22),
        (-0.04, 1.82, 0.13, 0.088, -0.05),
        (0.11, 1.81, 0.13, 0.085, 0.15),
        (0.24, 1.77, 0.11, 0.080, 0.32),
    ]:
        parts.append(make_rounded_bang_puff(f"BangS_{bx}", hair_mat, bx, -0.34, bz, rx, 0.095, rz, (0.25, ry_rot, 0.0)))

    # Cozy thick plush royal-blue hood + cotton-cloud vanilla sherpa face rim!
    parts.extend(make_fluffy_hood("BluePlushHood", cloak_blue, cream_fleece, is_bear=False))

    # Tiny cute cloud pom-pom tip on top-back of her blue hood for charming rear silhouette!
    parts.append(make_puff_cluster("HoodTipPom", cream_fleece, [(0.0, 0.44, 1.92, 0.095), (0.04, 0.46, 1.95, 0.075)], {"head": 1.0}))

    # Squishy powder-blue plush onesie + cream tummy patch + fluffy collar + golden plush clasp bow!
    parts.extend(make_chubby_onesie_torso("XinglinBody", sky_body, cream_fleece, belly_mat=cream_fleece))
    parts.extend(make_plush_bow("ClaspBow", star_gold, (0.0, -0.27, 1.11), scale=0.72, rot_euler=(0.15, 0, 0), bone="chest"))

    # Twin cute fluffy cream pom-pom drawstrings on chest
    for side in (-1, 1):
        parts.append(make_tube_limb(f"CordS_{side}", cream_fleece, (side * 0.06, -0.26, 1.09), (side * 0.09, -0.28, 0.91), 0.018, 0.018, {"chest": 1.0}, segs=8, rings=3))
        parts.append(make_puff_cluster(f"PomS_{side}", cream_fleece, [(side * 0.092, -0.285, 0.89, 0.052)], {"chest": 1.0}))

    # Flowing plush blue cloak with cotton-cloud hem puffs!
    parts.extend(make_plush_cloak("BluePlushCloak", cloak_blue, cream_fleece))

    # Chubby plush arms, fluffy wrist cuffs, plump paws & plush booties
    parts.extend(make_chubby_arm_pair("XinglinArm", sky_body, cream_fleece, skin_mat))
    parts.extend(make_chubby_booties("XinglinBoot", cloak_blue, cream_fleece))

    finalize_and_join(parts, arm, "XinglinPlush")

    path = os.path.join(OUT_DIR, "cody.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
    )
    print(f"[blender] Exported Fluffy Plush Xinglin {path} ({os.path.getsize(path) // 1024} KB)")


def build_xiaomei_plush():
    """P2: 小梅 — Fluffy Strawberry-Pink Teddy-Bear Kigurumi Plush Doll with Tiny Bean Eyes!"""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=os.path.join(RIG_BASE, "may.glb"))
    prune_actions()

    arm = [o for o in bpy.data.objects if o.type == "ARMATURE"][0]
    push_kept_actions_to_nla(arm)

    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.name.startswith(("XiaomeiMesh", "Icosphere")):
            bpy.data.objects.remove(obj, do_unlink=True)

    skin_mat = make_mat("SkinSoft", (1.0, 0.89, 0.82, 1.0), rough=0.74)
    hair_mat = make_mat("HairSoft_Honey", (0.48, 0.27, 0.17, 1.0), rough=0.74)
    bear_pink = make_mat("Plush_BearPink", (0.98, 0.44, 0.62, 1.0), rough=0.92)
    soft_pink = make_mat("Plush_SoftPink", (0.99, 0.58, 0.72, 1.0), rough=0.92)
    ear_inner = make_mat("Plush_EarInner", (1.0, 0.78, 0.85, 1.0), rough=0.94)
    cream_fleece = make_mat("Plush_CreamFleece", (1.0, 0.95, 0.89, 1.0), rough=0.95)
    ribbon_rose = make_mat("Plush_RibbonRose", (0.95, 0.30, 0.52, 1.0), rough=0.88)

    parts = []
    parts.extend(build_marshmallow_head(skin_mat))
    parts.extend(build_plush_bean_face(eye_tint=(0.08, 0.04, 0.04), blush_tint=(1.0, 0.56, 0.66), is_smirk=False))

    # Soft chunky marshmallow honey-brown bangs peeking gently under the bear hood
    for bx, bz, rx, rz, ry_rot in [
        (-0.22, 1.78, 0.12, 0.080, -0.28),
        (-0.07, 1.82, 0.135, 0.086, -0.08),
        (0.08, 1.82, 0.135, 0.086, 0.08),
        (0.22, 1.78, 0.12, 0.080, 0.28),
    ]:
        parts.append(make_rounded_bang_puff(f"BangM_{bx}", hair_mat, bx, -0.34, bz, rx, 0.095, rz, (0.25, ry_rot, 0.0)))

    # Fluffy strawberry-pink plush bear hood + big cotton-cloud vanilla sherpa rim!
    parts.extend(make_fluffy_hood("BearPlushHood", bear_pink, cream_fleece, is_bear=True))

    # Two extra-fluffy plump teddy-bear ears perched adorably on top of the hood!
    for side in (-1, 1):
        rot_ear = Euler((0.08, side * 0.42, 0.0), "XYZ").to_matrix()
        ep = Vector((side * 0.33, 0.03, 1.99))

        bm_oe = bmesh.new()
        bmesh.ops.create_uvsphere(bm_oe, u_segments=20, v_segments=14, radius=0.178)
        for v in bm_oe.verts:
            v.co = (rot_ear @ Vector((v.co.x * 1.05, v.co.y * 0.72, v.co.z * 0.98))) + ep
        parts.append(create_mesh_obj(f"BearEar_{side}", bm_oe, bear_pink, {"head": 1.0}))

        bm_ie = bmesh.new()
        bmesh.ops.create_uvsphere(bm_ie, u_segments=16, v_segments=12, radius=0.112)
        for v in bm_ie.verts:
            v.co = (rot_ear @ Vector((v.co.x * 0.95, v.co.y * 0.42, v.co.z * 0.88))) + ep + Vector((0, -0.085, -0.008))
        parts.append(create_mesh_obj(f"BearEarIn_{side}", bm_ie, ear_inner, {"head": 1.0}))

    # Cute rose plush bow perched sweetly beside right bear ear
    parts.extend(make_plush_bow("EarBow", ribbon_rose, (0.20, -0.25, 1.97), scale=0.66, rot_euler=(0.30, 0.12, -0.32), bone="head"))

    # Squishy strawberry-pink bear onesie + cream belly patch + fluffy collar + twin pom-pom ties!
    parts.extend(make_chubby_onesie_torso("XiaomeiBody", soft_pink, cream_fleece, belly_mat=cream_fleece))
    parts.extend(make_plush_bow("ChestBow", ribbon_rose, (0.0, -0.27, 1.11), scale=0.72, rot_euler=(0.15, 0, 0), bone="chest"))
    for side in (-1, 1):
        parts.append(make_tube_limb(f"CordM_{side}", cream_fleece, (side * 0.06, -0.26, 1.09), (side * 0.09, -0.28, 0.91), 0.018, 0.018, {"chest": 1.0}, segs=8, rings=3))
        parts.append(make_puff_cluster(f"PomM_{side}", cream_fleece, [(side * 0.092, -0.285, 0.89, 0.052)], {"chest": 1.0}))

    # Iconic rear plush charm: puffy cream back bow + BIG cotton-cloud teddy-bear pom-pom tail!
    parts.extend(make_plush_bow("BackBow", cream_fleece, (0.0, 0.295, 1.02), scale=0.88, rot_euler=(-0.15, 0, 0), bone="chest"))
    parts.append(make_puff_cluster(
        "BearTailClouds",
        cream_fleece,
        [
            (0.0, 0.34, 0.62, 0.095),
            (-0.055, 0.325, 0.64, 0.062),
            (0.055, 0.325, 0.64, 0.062),
            (0.0, 0.33, 0.675, 0.062),
            (0.0, 0.33, 0.565, 0.058),
        ],
        {"hips": 1.0},
    ))

    # Chubby plush arms, fluffy wrist cuffs, plump paws & cozy pink bear booties
    parts.extend(make_chubby_arm_pair("XiaomeiArm", soft_pink, cream_fleece, skin_mat))
    parts.extend(make_chubby_booties("XiaomeiBoot", bear_pink, cream_fleece))

    finalize_and_join(parts, arm, "XiaomeiPlush")

    # Rename mallet head material to Plush_MalletPink so it gets cozy soft velvet sheen!
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.parent and obj.parent.name == "HammerGripOffset":
            for m in obj.data.materials:
                if m and m.name.startswith("MalletPink"):
                    m.name = "Plush_MalletPink"

    path = os.path.join(OUT_DIR, "may.glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
    )
    print(f"[blender] Exported Fluffy Plush Xiaomei {path} ({os.path.getsize(path) // 1024} KB)")


if __name__ == "__main__":
    build_xinglin_plush()
    build_xiaomei_plush()
