import math
import os
import bpy
import bmesh
from mathutils import Vector
from mathutils.noise import noise

PROJECT_DIR = "/Users/cccchu/Desktop/hx_study/research/SERIOUSGAME/GAME1_fasting/anesthesia-sim"
OUTPUT_GLB = os.path.join(PROJECT_DIR, "public/models/larynx_slice.glb")
CROWN_ALBEDO_PATH = "/tmp/crown_albedo.png"
VAULT_ALBEDO_PATH = "/tmp/vault_albedo.png"
NORMAL_MAP_PATH = "/tmp/mucosa_micro_normal.png"
RENDER_TEST_OPEN = "/tmp/larynx_render_anesthesia.png"
RENDER_TEST_SEAL = "/tmp/larynx_render_awake_seal.png"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def t2b(x: float, y: float, z: float) -> Vector:
    """Three.js Y-up (X=right, Y=up, Z=+posterior/-anterior) -> Blender Z-up (X, -Z, Y)."""
    return Vector((x, -z, y))


def b2t(v: Vector):
    return (v.x, v.z, -v.y)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def sample_vascular_detail(u: float, v: float, freq_u=3.0, freq_v=3.0):
    """Seamless periodic vascular & mucosal cellular texture sampler on [0,1]x[0,1]."""
    a = u * 2.0 * math.pi * freq_u
    b = v * 2.0 * math.pi * freq_v
    p1 = Vector((math.cos(a) * 1.4, math.sin(a) * 1.4, math.cos(b) * 1.4))
    p2 = Vector((math.sin(b) * 1.4 + 3.7, math.cos(a * 0.5 + b) * 1.1, math.sin(a - b * 0.5) * 1.1))

    cushion = noise(p1 * 1.9) * 0.5 + noise(p1 * 4.2 + p2 * 2.1) * 0.25
    v1 = 1.0 - abs(noise(p1 * 3.1 + Vector((1.3, -2.4, 0.7))))
    v2 = 1.0 - abs(noise(p1 * 6.8 + p2 * 3.5))
    vein = (max(0.0, (v1 - 0.76) / 0.24) ** 2.3) * 0.75 + (max(0.0, (v2 - 0.80) / 0.20) ** 2.5) * 0.4
    return cushion, min(1.0, vein)


def generate_all_textures(size_atlas=1024, size_nrm=512):
    """
    Generates:
      1. Crown Parametric Albedo Atlas (1024x1024) — exact pixel-mapped regional anatomy:
         Piriform skirt -> Aryepiglottic coral ridge -> Translucent ivory-rimmed Epiglottis ->
         Plush Vestibular Folds -> Dark Laryngeal Ventricle -> Glistening Pearlescent-White V-Vocal Cords ->
         Cool Ribbed Tracheal C-Rings & Striped Posterior Trachealis Wall!
      2. Vault Parametric Albedo Map (512x512) — deep cathedral constrictor arches & rich coral-umber folds.
      3. Tileable Micro-Relief Normal Map (512x512).
    """
    # --- 1. Crown Parametric Albedo (1024x1024) ---
    # s_steps = 116 total (0..18 outer/rim, 18..36 vestibule, 36..56 folds/ventricle/cords, 56..115 11-ring trachea)
    MAX_S = 115.0
    crown_img = bpy.data.images.new("CrownAnatomyAlbedo", width=size_atlas, height=size_atlas, alpha=False)
    c_pix = [1.0] * (size_atlas * size_atlas * 4)

    for py in range(size_atlas):
        v = py / float(size_atlas - 1)
        s_idx = v * MAX_S
        for px in range(size_atlas):
            u = px / float(size_atlas)
            theta = -math.pi + 2.0 * math.pi * u
            ct = math.cos(theta)        # +1 posterior, -1 anterior
            st = math.sin(theta)
            abs_th = abs(theta) / math.pi

            cushion, vein = sample_vascular_detail(u, v, freq_u=4.0, freq_v=7.0)

            # Base warm living coral-terracotta mucosa
            r = 0.78 + cushion * 0.08 - vein * 0.07
            g = 0.36 + cushion * 0.05 - vein * 0.16
            b = 0.34 + cushion * 0.04 - vein * 0.13

            # (A) Outer Piriform Skirt deep ambient occlusion (s_idx: 0..9)
            skirt_ao = 0.48 + 0.52 * smoothstep(0.0, 10.0, s_idx)
            r *= skirt_ao
            g *= skirt_ao * 0.93
            b *= skirt_ao * 0.91

            # (B) Rolled Rim Crest & Epiglottis Leaf Hood (s_idx: 11..26)
            rim_crest = math.exp(-(((s_idx - 17.5) / 4.0) ** 2))
            epi_zone = smoothstep(0.42, 0.86, abs_th) * smoothstep(6.0, 15.0, s_idx) * smoothstep(35.0, 22.0, s_idx)
            if epi_zone > 0.005:
                iv_w = epi_zone * (0.42 + 0.58 * rim_crest)
                r = r * (1.0 - iv_w) + (0.96 - vein * 0.04) * iv_w
                g = g * (1.0 - iv_w) + (0.74 - vein * 0.09) * iv_w
                b = b * (1.0 - iv_w) + (0.62 - vein * 0.08) * iv_w

            ary_glow = rim_crest * (1.0 - epi_zone * 0.5) * 0.15
            r += ary_glow
            g += ary_glow * 0.78
            b += ary_glow * 0.68

            # (C) Inner Vestibule & Petiole Median Raphe (s_idx: 18..36)
            if 18.0 < s_idx < 37.0:
                raphe = math.exp(-(((1.0 - abs_th) / 0.05) ** 2)) * math.sin(((s_idx - 18.0) / 19.0) * math.pi)
                r += raphe * 0.11
                g += raphe * 0.09
                b += raphe * 0.07

            # (D) Plush Vestibular Folds / False Vocal Cords (s_idx ~ 39.6)
            false_c = math.exp(-(((s_idx - 39.6) / 2.2) ** 2))
            if false_c > 0.01:
                r = r * (1.0 - false_c * 0.6) + 0.85 * (false_c * 0.6)
                g = g * (1.0 - false_c * 0.6) + 0.33 * (false_c * 0.6)
                b = b * (1.0 - false_c * 0.6) + 0.36 * (false_c * 0.6)

            # (E) Deep Shadowed Laryngeal Ventricle Recess (s_idx ~ 44.5)
            vent = math.exp(-(((s_idx - 44.5) / 2.2) ** 2)) * (0.35 + 0.65 * abs(st))
            if vent > 0.005:
                r *= (1.0 - vent * 0.76)
                g *= (1.0 - vent * 0.82)
                b *= (1.0 - vent * 0.78)

            # (F) GLISTENING PEARLESCENT-WHITE TRUE VOCAL CORDS (s_idx ~ 50.5)!
            true_c = math.exp(-(((s_idx - 50.5) / 2.9) ** 2)) * smoothstep(0.01, 0.18, abs_th)
            if true_c > 0.005:
                tendon = 0.96 + 0.04 * math.sin(abs_th * 46.0)
                tc_w = min(1.0, true_c * 1.25)
                r = r * (1.0 - tc_w) + (0.98 * tendon) * tc_w
                g = g * (1.0 - tc_w) + (0.96 * tendon) * tc_w
                b = b * (1.0 - tc_w) + (0.92 * tendon) * tc_w

            # (G) Subglottic Vault & 14 Bold Sculpted Tracheal Hyaline Cartilage C-Rings (s_idx: 53.5..115)!
            if s_idx > 53.0:
                tr_w = smoothstep(53.0, 55.5, s_idx)
                t_tr = clamp01((s_idx - 54.0) / 61.0)

                c_arch_mask = smoothstep(0.55, -0.05, ct)
                ring_wave = max(0.0, math.sin(t_tr * 14.0 * 2.0 * math.pi)) ** 0.85
                groove_dark = 0.28 + 0.72 * ring_wave

                # Distinct cool pale-ivory C-shaped cartilage arches alternating with deep recessed grooves!
                tr_r = (0.24 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.90 * (c_arch_mask * ring_wave)
                tr_g = (0.24 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.93 * (c_arch_mask * ring_wave)
                tr_b = (0.36 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.98 * (c_arch_mask * ring_wave)

                if ct > 0.35:
                    p_w = smoothstep(0.35, 0.65, ct)
                    stripe = 0.5 + 0.5 * math.sin(st * 24.0)
                    tr_r = tr_r * (1.0 - p_w) + (0.44 + stripe * 0.12) * p_w
                    tr_g = tr_g * (1.0 - p_w) + (0.27 + stripe * 0.07) * p_w
                    tr_b = tr_b * (1.0 - p_w) + (0.35 + stripe * 0.08) * p_w

                depth_fade = 1.0 - smoothstep(0.25, 0.98, t_tr) * 0.62
                r = r * (1.0 - tr_w) + (tr_r * depth_fade) * tr_w
                g = g * (1.0 - tr_w) + (tr_g * depth_fade) * tr_w
                b = b * (1.0 - tr_w) + (tr_b * depth_fade) * tr_w

            idx4 = (py * size_atlas + px) * 4
            c_pix[idx4] = clamp01(r)
            c_pix[idx4 + 1] = clamp01(g)
            c_pix[idx4 + 2] = clamp01(b)
            c_pix[idx4 + 3] = 1.0

    crown_img.pixels.foreach_set(c_pix)
    crown_img.filepath_raw = CROWN_ALBEDO_PATH
    crown_img.file_format = "PNG"
    crown_img.save()

    # --- 2. Outer Hypopharynx Cathedral Vault Albedo (512x512, zero UV stretching!) ---
    size_v = 512
    vault_img = bpy.data.images.new("VaultAnatomyAlbedo", width=size_v, height=size_v, alpha=False)
    v_pix = [1.0] * (size_v * size_v * 4)
    for py in range(size_v):
        v = py / float(size_v - 1)  # 0 = top skylight, 1 = deep UES floor
        for px in range(size_v):
            u = px / float(size_v)
            ang = 2.0 * math.pi * u
            ca, sa = math.cos(ang), math.sin(ang)
            cushion, vein = sample_vascular_detail(u, v, freq_u=5.0, freq_v=4.0)

            # Deep sculpted muscular constrictor arch shading!
            y_est = 9.2 - v * 13.4
            arch_rib = 0.5 + 0.5 * math.sin(y_est * 1.55 - abs(ca) * 1.5 + sa * 0.5)
            crevice_ao = 0.42 + 0.58 * (arch_rib ** 0.85)

            # Dark recesses behind the epiglottis (sa < -0.25) so the bright epiglottis hood pops in strong figure-ground contrast!
            behind_epi_ao = 1.0 - 0.62 * smoothstep(-0.15, -0.85, sa) * smoothstep(0.85, 0.15, v)
            # Deep piriform & UES shadow at bottom
            bot_ao = 1.0 - 0.48 * smoothstep(0.62, 1.0, v)

            ao = crevice_ao * behind_epi_ao * bot_ao
            r = (0.76 + cushion * 0.08 - vein * 0.06) * ao
            g = (0.35 + cushion * 0.04 - vein * 0.14) * ao * 0.95
            b = (0.33 + cushion * 0.04 - vein * 0.12) * ao * 0.93

            idx4 = (py * size_v + px) * 4
            v_pix[idx4] = clamp01(r)
            v_pix[idx4 + 1] = clamp01(g)
            v_pix[idx4 + 2] = clamp01(b)
            v_pix[idx4 + 3] = 1.0

    vault_img.pixels.foreach_set(v_pix)
    vault_img.filepath_raw = VAULT_ALBEDO_PATH
    vault_img.file_format = "PNG"
    vault_img.save()

    # --- 3. Tileable Micro-Normal Map (512x512) ---
    nrm_img = bpy.data.images.new("MucosaMicroNormal", width=size_nrm, height=size_nrm, alpha=False)
    heights = [0.0] * (size_nrm * size_nrm)
    for y in range(size_nrm):
        ny = y / float(size_nrm)
        for x in range(size_nrm):
            nx = x / float(size_nrm)
            c, vn = sample_vascular_detail(nx, ny, freq_u=2.0, freq_v=2.0)
            c2, _ = sample_vascular_detail(nx, ny, freq_u=6.0, freq_v=6.0)
            heights[y * size_nrm + x] = c * 0.55 + vn * 0.22 + c2 * 0.16

    n_pix = [1.0] * (size_nrm * size_nrm * 4)
    strength = 2.2
    for y in range(size_nrm):
        ym, yp = (y - 1) % size_nrm, (y + 1) % size_nrm
        for x in range(size_nrm):
            xm, xp = (x - 1) % size_nrm, (x + 1) % size_nrm
            dx = (heights[y * size_nrm + xp] - heights[y * size_nrm + xm]) * strength
            dy = (heights[yp * size_nrm + x] - heights[ym * size_nrm + x]) * strength
            nv = Vector((-dx, -dy, 1.0)).normalized()
            idx4 = (y * size_nrm + x) * 4
            n_pix[idx4] = nv.x * 0.5 + 0.5
            n_pix[idx4 + 1] = nv.y * 0.5 + 0.5
            n_pix[idx4 + 2] = nv.z * 0.5 + 0.5
            n_pix[idx4 + 3] = 1.0

    nrm_img.pixels.foreach_set(n_pix)
    nrm_img.filepath_raw = NORMAL_MAP_PATH
    nrm_img.file_format = "PNG"
    nrm_img.save()

    return crown_img, vault_img, nrm_img


def create_textured_mucosa_material(name: str, alb_img, nrm_img, nrm_repeat=6.0, roughness=0.28, coat=0.68):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    # UV Map 0 ("ParametricUV") drives 1:1 Anatomical Albedo Atlas!
    uv0 = nt.nodes.new("ShaderNodeUVMap")
    uv0.uv_map = "ParametricUV"
    tex_alb = nt.nodes.new("ShaderNodeTexImage")
    tex_alb.image = alb_img
    tex_alb.extension = "EXTEND"
    nt.links.new(uv0.outputs["UV"], tex_alb.inputs["Vector"])
    nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    # Tiled UV mapping for crisp close-up micro-normal detail
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (nrm_repeat, nrm_repeat, 1.0)
    nt.links.new(uv0.outputs["UV"], mapping.inputs["Vector"])

    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.image = nrm_img
    tex_nrm.image.colorspace_settings.name = "Non-Color"
    nt.links.new(mapping.outputs["Vector"], tex_nrm.inputs["Vector"])

    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = 0.55
    nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.13
    return mat


def finalize_grid_mesh(bm: bmesh.types.BMesh, rings, u_vals, v_vals, name: str, mat, inward=False, subsurf_levels=1):
    """Builds quad faces with seam-free parametric UVs (wrapping U cleanly across the seam column!)."""
    n_rows = len(rings)
    n_cols = len(rings[0])  # note: rings have n_cols+1 duplicated seam verts or wrapped? Let's use n_cols unique verts + per-loop exact U!
    bm.verts.ensure_lookup_table()

    uv_layer = bm.loops.layers.uv.new("ParametricUV")
    for i in range(n_rows - 1):
        v0 = v_vals[i]
        v1 = v_vals[i + 1]
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_cols):
            jn = (j + 1) % n_cols
            u0 = u_vals[j]
            u1 = 1.0 if j == n_cols - 1 else u_vals[jn]
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    if inward:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    else:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat:
        obj.data.materials.append(mat)
    if subsurf_levels > 0:
        mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
        mod.levels = subsurf_levels
        mod.render_levels = subsurf_levels
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


def build_hypopharynx_vault(mat) -> bpy.types.Object:
    """Bold cathedral-like outer hypopharynx with deep muscular constrictor arches, lateral piriform troughs, and foreground postcricoid cushion."""
    bm = bmesh.new()
    n_y = 52
    n_a = 72
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_y - 1) for i in range(n_y)]

    for iy in range(n_y):
        ty_norm = v_vals[iy]
        y_base = 8.8 - ty_norm * 13.0  # +8.8 down to -4.2
        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ca = math.cos(ang)  # X
            sa = math.sin(ang)  # Z (+posterior, -anterior)

            bell = math.sin(smoothstep(0.0, 0.85, ty_norm) * math.pi * 0.82)
            rx = 5.6 + bell * 1.5
            rz_ant = 5.2 + bell * 1.2
            rz_post = 4.6 + bell * 1.1

            # Bold, sculptural concentric muscular pharyngeal arches & alcoves (like the look-dev concept plate!)
            arch_phase = y_base * 1.55 - abs(ca) * 1.5 + sa * 0.5
            rib_inward = -1.05 * ((0.5 + 0.5 * math.sin(arch_phase)) ** 1.7) * smoothstep(-1.5, 1.4, y_base)
            alcove_pocket = 0.48 * math.sin(ang * 6.0) * math.cos(y_base * 0.9) * smoothstep(-1.2, 1.8, y_base)

            rx_cur = rx + rib_inward + alcove_pocket
            rz_cur = (rz_post if sa >= 0 else rz_ant) + rib_inward * 0.8 + alcove_pocket * 0.7

            lower_w = smoothstep(0.9, -2.9, y_base)
            if lower_w > 0.01:
                ues_x = ca * 2.05
                ues_z = 4.75 + sa * 0.42
                x_raw = ca * rx_cur
                z_raw = sa * rz_cur + 0.55
                x_pt = x_raw * (1.0 - lower_w) + ues_x * lower_w
                z_pt = z_raw * (1.0 - lower_w) + ues_z * lower_w
                piri_dip = math.exp(-(((abs(x_pt) - 3.55) / 1.2) ** 2)) * smoothstep(3.9, -2.0, z_pt)
                y_pt = y_base - piri_dip * 0.95 * (1.0 - lower_w * 0.5)
            else:
                x_pt = ca * rx_cur
                z_pt = sa * rz_cur + 0.55
                y_pt = y_base

            # Broad, sculpted Foreground Postcricoid Mucosal Ledge (Z ~ +2.3..+4.1, Y ~ +0.42)
            if sa > 0.30 and -2.2 < y_base < 1.3:
                lw = smoothstep(-2.2, 0.2, y_base) * smoothstep(1.3, 0.35, y_base) * smoothstep(0.30, 0.85, sa)
                z_pt -= lw * 1.15
                y_pt += lw * 0.42

            ring.append(bm.verts.new(t2b(x_pt, y_pt, z_pt)))
        rings.append(ring)

    obj = finalize_grid_mesh(bm, rings, u_vals, v_vals, "Hypopharynx_Vault", mat, inward=True, subsurf_levels=1)

    # Cut out central footprint under Larynx_Sanctuary skirt so Hypopharynx_Vault floor NEVER blocks the hollow Trachea!
    bm_cut = bmesh.new()
    bm_cut.from_mesh(obj.data)
    to_del = []
    for f in bm_cut.faces:
        cx, cy, cz = b2t(f.calc_center_median())
        if cy < 0.8 and math.hypot(cx / 2.25, (cz + 0.55) / 2.35) < 0.98:
            to_del.append(f)
    if to_del:
        bmesh.ops.delete(bm_cut, geom=to_del, context="FACES")
    bm_cut.to_mesh(obj.data)
    bm_cut.free()
    return obj


def build_larynx_crown_and_trachea(mat) -> bpy.types.Object:
    """
    Monumental Laryngeal Volcano proportioned specifically so the entire rounded Gothic Petal of the Epiglottis,
    sweeping Aryepiglottic Ridge walls, flanking Piriform Valleys, Plush Vestibular Folds,
    Glistening Pearlescent V-Shaped True Vocal Cords, AND 11 Ribbed Tracheal C-Rings frame together in one breathtaking vista!
    """
    bm = bmesh.new()
    n_a = 84
    s_steps = 116
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(s_steps - 1) for i in range(s_steps)]

    for idx in range(s_steps):
        ring = []
        for ia in range(n_a):
            theta = -math.pi + 2.0 * math.pi * u_vals[ia]
            st = math.sin(theta)        # X lateral
            ct = math.cos(theta)        # Z (+1 posterior notch toward player, -1 anterior epiglottis/commissure!)
            abs_th = abs(theta) / math.pi  # 0 posterior -> 1 anterior

            # Calibrated sightline heights:
            # - Posterior Interarytenoid Saddle (abs_th = 0): low open notch Y = +0.16
            # - Corniculate & Cuneiform Arytenoid Twin Mounds: Y = +0.76..+0.98
            # - Graceful Rounded Epiglottis Leaf Peak (abs_th = 1.0): peaks at Y = +3.02 so the ENTIRE rounded petal arch + dark vaulted pharyngeal ceiling above it sit majestically inside the 16:9 frame!
            notch_dip = -0.44 * math.exp(-((abs_th / 0.13) ** 2))
            corniculate = 0.22 * math.exp(-(((abs_th - 0.20) / 0.08) ** 2))
            cuneiform = 0.20 * math.exp(-(((abs_th - 0.37) / 0.09) ** 2))
            petal_t = smoothstep(0.28, 1.0, abs_th)
            petal_arch = 2.48 * (math.sin(petal_t * math.pi * 0.5) ** 1.45)
            rim_y = 0.58 + notch_dip + corniculate + cuneiform + petal_arch

            epi_narrow = smoothstep(0.54, 1.0, abs_th) ** 1.35
            epi_overhang = 0.66 * (smoothstep(0.58, 1.0, abs_th) ** 1.6)
            rim_rx = 2.42 - 1.12 * epi_narrow
            rim_rz = 2.42 - epi_overhang
            rim_zc = -0.55

            if idx <= 18:
                t_rim = idx / 18.0
                arch_ang = t_rim * math.pi
                skirt_flare = (1.0 - smoothstep(0.0, 0.65, t_rim)) * 1.48
                lip_thick = 0.35 + 0.12 * (1.0 - abs_th)

                rad_scale = 1.0 + skirt_flare + math.cos(arch_ang) * (lip_thick / 2.25)
                base_y = -1.55 - 0.35 * ct
                y_pt = base_y + (rim_y - base_y) * smoothstep(0.0, 0.74, t_rim) + math.sin(t_rim * math.pi) * 0.24

                radial_rib = 0.10 * math.sin(theta * 14.0) * smoothstep(0.92, 0.12, abs_th) * math.sin(t_rim * math.pi)
                x_pt = st * (rim_rx * rad_scale + radial_rib)
                z_pt = rim_zc + ct * (rim_rz * rad_scale + radial_rib)

            elif idx <= 36:
                t_vest = (idx - 18) / 18.0
                in_rx = rim_rx * 0.83
                in_rz = rim_rz * 0.83

                vest_bot_y = -0.10
                y_pt = rim_y * (1.0 - t_vest) + vest_bot_y * t_vest

                taper_rx = in_rx * (1.0 - t_vest * 0.22) + 1.58 * (t_vest * 0.22)
                taper_rz = in_rz * (1.0 - t_vest * 0.18) + 1.92 * (t_vest * 0.18)

                median_rib = 0.22 * math.exp(-(((1.0 - abs_th) / 0.085) ** 2)) * math.sin(t_vest * math.pi * 0.9)
                lat_ribs = 0.08 * math.sin(t_vest * 14.0) * smoothstep(0.65, 0.95, abs_th) * (1.0 - math.exp(-(((1.0 - abs_th) / 0.08) ** 2)))
                bowl_pleats = 0.07 * math.sin(theta * 14.0) * (1.0 - abs_th * 0.6)

                x_pt = st * (taper_rx + bowl_pleats)
                z_pt = rim_zc + ct * (taper_rz + bowl_pleats) + median_rib + lat_ribs

            elif idx <= 56:
                t_gl = (idx - 36) / 20.0  # 0 (Y=-0.10) -> 1 (Y=-1.18)
                y_pt = -0.10 - t_gl * 1.08

                false_cord = math.exp(-(((t_gl - 0.18) / 0.13) ** 2))
                ventricle = math.exp(-(((t_gl - 0.42) / 0.11) ** 2))
                true_cord = math.exp(-(((t_gl - 0.72) / 0.16) ** 2))

                base_rx = 1.60 - false_cord * 0.36 + ventricle * 0.58
                base_rz = 1.92

                if true_cord > 0.005:
                    ant_converge = smoothstep(0.82, -0.92, ct)
                    v_rx = 0.84 * (1.0 - ant_converge * 0.88) + 0.055
                    rx_final = base_rx * (1.0 - true_cord) + v_rx * true_cord
                    y_pt += true_cord * 0.12 * (abs(st) ** 0.8)
                else:
                    rx_final = base_rx

                x_pt = st * rx_final
                z_pt = -0.58 + ct * base_rz

            else:
                # 60 high-density rows for 11 sculpted C-rings -> ~5.5 rows per ring BEFORE Subsurf (11 rows/ring AFTER Subsurf)!
                # Sightline math: Camera at (Y=+2.75, Z=+4.25) peering through Glottis (Y=-0.88, Z=-0.58) travels at dZ/dY = +1.33.
                # Keeping tracheal centerline gently inclined (`tr_zc = -0.62 - t_tr * 6.8` over dY = -13.5 -> slope 0.50) ensures
                # the camera ray strikes rings #1 through #9 squarely across the ANTERIOR C-ringed hyaline wall!
                t_tr = (idx - 56) / float(s_steps - 1 - 56)
                y_pt = -1.18 - t_tr * 12.5

                # Align tracheal descent angle (~46 deg anterior-inferior) so over-the-shoulder gameplay sightline peers deep down 8+ C-rings!
                tr_zc = -0.62 - t_tr * 12.8
                blend_d = smoothstep(0.0, 0.10, t_tr)

                ring_wave = math.sin(t_tr * 14.0 * 2.0 * math.pi)
                c_arch_mask = smoothstep(0.55, -0.05, ct) * smoothstep(0.0, 0.04, t_tr)
                ring_inward = (max(0.0, ring_wave) ** 0.85) * 0.28 * c_arch_mask

                rx_tr = 1.52 - ring_inward
                rz_ant = 1.72 - ring_inward

                if ct > 0:
                    flat_ct = ct / (1.0 + blend_d * 0.95 * (ct ** 2))
                    stripes = 0.04 * math.sin(st * 20.0) * blend_d
                    z_local = flat_ct * 1.22 - stripes
                else:
                    z_local = ct * rz_ant

                carina_w = smoothstep(0.88, 1.0, t_tr) * math.exp(-((st / 0.26) ** 2))
                y_pt += carina_w * 1.25

                x_pt = st * rx_tr
                z_pt = tr_zc + z_local

            ring.append(bm.verts.new(t2b(x_pt, y_pt, z_pt)))
        rings.append(ring)

    obj = finalize_grid_mesh(bm, rings, u_vals, v_vals, "Larynx_Sanctuary", mat, inward=False, subsurf_levels=1)

    bm_fix = bmesh.new()
    bm_fix.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm_fix, faces=bm_fix.faces)
    flip_needed = False
    for f in bm_fix.faces:
        cx, cy, cz = b2t(f.calc_center_median())
        if -8.0 < cy < -6.0:
            nx, ny, nz = b2t(f.normal)
            if (nx * (0.0 - cx) + nz * (-6.5 - cz)) < 0:
                flip_needed = True
            break
    if flip_needed:
        bmesh.ops.reverse_faces(bm_fix, faces=bm_fix.faces)
    bm_fix.to_mesh(obj.data)
    bm_fix.free()

    return obj


def add_crown_shape_keys(obj: bpy.types.Object):
    """5 wrinkle-free physiological Shape Keys on Larynx_Sanctuary."""
    obj.shape_key_add(name="Basis", from_mix=False)
    sk_breath = obj.shape_key_add(name="Breath_Open", from_mix=False)
    sk_seal = obj.shape_key_add(name="LAR_Seal", from_mix=False)
    sk_bulge = obj.shape_key_add(name="Cough_Bulge", from_mix=False)
    sk_blast = obj.shape_key_add(name="Cough_Blast", from_mix=False)

    mesh = obj.data
    for i, v in enumerate(mesh.vertices):
        tx, ty, tz = b2t(v.co)
        radial_d = math.hypot(tx / 2.45, (tz + 0.55) / 2.55)
        inside_w = smoothstep(1.18, 0.76, radial_d)

        # 1. Breath_Open (Inspiration abducts posterior vocal processes wider)
        vc_w = math.exp(-(((ty - (-0.86)) / 0.36) ** 2)) * inside_w
        post_w = smoothstep(-2.35, 1.15, tz)
        if vc_w * post_w > 0.004:
            sx = 1.0 if tx >= 0 else -1.0
            dx = sx * 0.36 * vc_w * post_w * smoothstep(0.0, 0.35, abs(tx))
            sk_breath.data[i].co = t2b(tx + dx, ty, tz)

        # 2. LAR_Seal (100% airtight front-to-back vocal cord closure + supraglottic squeeze + epiglottis nod!)
        nx, ny, nz = tx, ty, tz
        seal_vc = math.exp(-(((ty - (-0.88)) / 0.56) ** 2)) * inside_w
        if seal_vc > 0.004:
            nx = nx * (1.0 - 0.985 * min(1.0, seal_vc * 1.18))

        purse_w = math.exp(-(((ty - 0.05) / 0.78) ** 2)) * smoothstep(1.22, 0.65, radial_d)
        if purse_w > 0.004:
            nx *= (1.0 - 0.48 * purse_w)
            nz = -0.55 + (nz + 0.55) * (1.0 - 0.16 * purse_w)

        epi_w = smoothstep(0.9, 2.3, ty) * smoothstep(0.3, -1.0, tz)
        if epi_w > 0.004:
            ang = 0.44 * epi_w
            hy, hz = 0.95, -1.95
            dy, dz = ny - hy, nz - hz
            ca, sa = math.cos(ang), math.sin(ang)
            ny = hy + dy * ca - dz * sa * 0.25
            nz = hz + dz * ca + dy * sa

        sk_seal.data[i].co = t2b(nx, ny, nz)

        # 3. Cough_Bulge (Subglottic intrathoracic pressure bulges upward!)
        bulge_w = math.exp(-(((ty - (-0.86)) / 0.42) ** 2)) * inside_w
        sk_bulge.data[i].co = t2b(nx, ny + bulge_w * 0.36, nz)

        # 4. Cough_Blast (Explosive cough glottic aperture + upward mucosal whip!)
        bx, by, bz = tx, ty, tz
        if vc_w > 0.004:
            sx = 1.0 if tx >= 0 else -1.0
            bx = tx + sx * 0.52 * vc_w * smoothstep(0.0, 0.25, abs(tx))
            by = ty + 0.30 * vc_w
        if epi_w > 0.004:
            bz -= 0.28 * epi_w
            by += 0.18 * epi_w
        sk_blast.data[i].co = t2b(bx, by, bz)


def build_translucent_food_morsel() -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=0.24)
    for v in bm.verts:
        p = v.co
        n = noise(p * 4.5) * 0.022
        flat_bot = 0.86 if p.z < 0 else 0.96
        v.co = Vector((p.x * 1.03, p.y * 1.02, p.z * flat_bot)) + p.normalized() * n

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Food_Morsel_Hero")
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True

    mat = bpy.data.materials.new("FoodDropletMat")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (1.0, 0.82, 0.40, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.14
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.24, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 0.65
        if "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = 0.9

    obj = bpy.data.objects.new("Food_Morsel_Hero", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


def render_verification_shots(larynx_obj: bpy.types.Object, morsel_obj: bpy.types.Object):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720

    world = bpy.data.worlds.new("VerifyWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.03, 0.02, 0.04, 1.0)
    scene.world = world

    # Hero framing matching our Look-Dev Concept Plates:
    # Elevated slightly behind the foreground ridge so we simultaneously frame:
    #  - Foreground glowing food morsel on the Postcricoid ledge
    #  - Left & Right deep Piriform Sinus troughs + bold Cathedral Constrictor Arches
    #  - Full rounded petal crest of the Epiglottis in upper frame
    #  - Unobstructed V-shaped Pearlescent True Vocal Cords & 12+ Cool Blue-Lit Tracheal C-Rings below!
    cam_data = bpy.data.cameras.new("VerifyCam")
    cam_data.lens = 19
    cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = t2b(0.0, 2.85, 4.35)
    target_pt = t2b(0.0, 0.25, -1.65)
    cam_obj.rotation_euler = (target_pt - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    morsel_obj.location = t2b(-0.44, 0.68, 2.38)

    def add_light(name, loc_t, energy, color, radius=1.6):
        ld = bpy.data.lights.new(name, type="POINT")
        ld.energy = energy
        ld.color = color
        if hasattr(ld, "shadow_soft_size"):
            ld.shadow_soft_size = radius
        lo = bpy.data.objects.new(name, ld)
        lo.location = t2b(*loc_t)
        bpy.context.collection.objects.link(lo)
        return lo, ld

    l_sky, ld_sky = add_light("OverheadSkylight", (0.0, 7.2, -0.8), 920.0, (1.0, 0.88, 0.78), 2.8)
    l_rim, ld_rim = add_light("EpiglottisBackRim", (0.0, 4.4, -3.6), 480.0, (1.0, 0.74, 0.56), 1.6)
    l_bowl, ld_bowl = add_light("VestibuleKey", (0.0, 1.5, 0.3), 180.0, (1.0, 0.88, 0.84), 1.2)
    l_tr1, ld_tr1 = add_light("TracheaUpperCool", (0.0, -3.2, -2.8), 480.0, (0.52, 0.84, 1.0), 0.7)
    l_tr2, ld_tr2 = add_light("TracheaDeepCool", (0.0, -7.4, -7.2), 680.0, (0.38, 0.76, 1.0), 1.0)
    l_fg, ld_fg = add_light("ForegroundFill", (0.0, 3.0, 4.0), 210.0, (1.0, 0.84, 0.78), 2.4)

    # Shot 1: Anesthesia Twilight State (Slack V-shaped True Vocal Cords + C-Ringed Tracheal Abyss!)
    ld_sky.color = (0.64, 0.74, 1.0)
    ld_sky.energy = 620.0
    ld_fg.color = (0.72, 0.76, 0.98)
    larynx_obj.data.shape_keys.key_blocks["LAR_Seal"].value = 0.0
    larynx_obj.data.shape_keys.key_blocks["Breath_Open"].value = 0.22
    scene.render.filepath = RENDER_TEST_OPEN
    bpy.ops.render.render(write_still=True)

    # Shot 2: Awake Warm State (LAR Protective Snap Closure of True Vocal Folds + Epiglottis Nod!)
    ld_sky.color = (1.0, 0.88, 0.76)
    ld_sky.energy = 980.0
    ld_fg.color = (1.0, 0.84, 0.78)
    larynx_obj.data.shape_keys.key_blocks["Breath_Open"].value = 0.0
    larynx_obj.data.shape_keys.key_blocks["LAR_Seal"].value = 1.0
    scene.render.filepath = RENDER_TEST_SEAL
    bpy.ops.render.render(write_still=True)

    larynx_obj.data.shape_keys.key_blocks["LAR_Seal"].value = 0.0
    morsel_obj.location = Vector((0.0, 0.0, 0.0))
    for tmp in [cam_obj, l_sky, l_rim, l_bowl, l_tr1, l_tr2, l_fg]:
        bpy.data.objects.remove(tmp, do_unlink=True)


def main():
    clear_scene()
    os.makedirs(os.path.dirname(OUTPUT_GLB), exist_ok=True)

    crown_img, vault_img, nrm_img = generate_all_textures(size_atlas=1024, size_nrm=512)
    crown_mat = create_textured_mucosa_material("LarynxCrownPBR", crown_img, nrm_img, nrm_repeat=8.0, roughness=0.36, coat=0.45)
    vault_mat = create_textured_mucosa_material("HypopharynxVaultPBR", vault_img, nrm_img, nrm_repeat=6.0, roughness=0.40, coat=0.38)

    build_hypopharynx_vault(vault_mat)
    larynx_obj = build_larynx_crown_and_trachea(crown_mat)
    add_crown_shape_keys(larynx_obj)
    morsel_obj = build_translucent_food_morsel()

    render_verification_shots(larynx_obj, morsel_obj)

    bpy.ops.export_scene.gltf(
        filepath=OUTPUT_GLB,
        export_format="GLB",
        use_selection=False,
        export_apply=False,
        export_yup=True,
        export_morph=True,
        export_morph_normal=True,
        export_materials="EXPORT",
    )
    print("LARYNX_SLICE_V3_EXPORT_SUCCESS:", OUTPUT_GLB)


if __name__ == "__main__":
    main()
