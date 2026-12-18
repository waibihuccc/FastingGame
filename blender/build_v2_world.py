import math
import os
import bpy
import bmesh
from mathutils import Vector
from mathutils.noise import noise

PROJECT_DIR = "/Users/cccchu/Desktop/hx_study/research/SERIOUSGAME/GAME1_fasting/anesthesia-sim"
OUTPUT_GLB = os.path.join(PROJECT_DIR, "public/models/fasting_journey_v2.glb")

CROWN_ALBEDO_PATH = "/tmp/v2_crown_albedo.png"
VAULT_ALBEDO_PATH = "/tmp/v2_vault_albedo.png"
STOMACH_ALBEDO_PATH = "/tmp/v2_stomach_albedo.png"
ORAL_ALBEDO_PATH = "/tmp/v2_oral_albedo.png"
TOAST_ALBEDO_PATH = "/tmp/v2_toast_albedo.png"
NORMAL_MAP_PATH = "/tmp/v2_mucosa_normal.png"

VERIFY_SHOT_1 = "/tmp/v2_verify_1_oral.png"
VERIFY_SHOT_2 = "/tmp/v2_verify_2_stomach.png"
VERIFY_SHOT_3 = "/tmp/v2_verify_3_larynx.png"
VERIFY_SHOT_4 = "/tmp/v2_verify_4_carina.png"

# Physically Connected Unified Supine/Horizontal 3D World Coordinates:
#  - Pharynx Hall (咽喉大厅): centered at (0, 0, 0)
#  - Trachea & Bronchi (气管与支气管): extends forward-down (-Z, -Y) from Pharynx Hall
#  - Horizontal Esophagus (水平食管走廊): Z = +3.65 .. +12.65, Y ~ +0.8
#  - Horizontal J-Stomach (卧躺J形胃腔): Z = +12.45 .. +24.8, Y ~ -0.3
#  - Oral Cavity (上方连通口腔): ORAL_OFFSET = (0.0, 6.95, 6.80), throat chute welds onto Pharynx ceiling hole at (0, +5.05, +1.15)!
ORAL_OFFSET = (0.0, 6.95, 6.80)
ESOPH_OFFSET = (0.0, 0.0, 0.0)
STOMACH_OFFSET = (0.0, 0.0, 0.0)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def t2b(x: float, y: float, z: float) -> Vector:
    """Three.js Y-up (X=right, Y=up, Z=+posterior/-anterior) -> Blender Z-up (X, -Z, Y)."""
    return Vector((x, -z, y))


def t2b_off(x: float, y: float, z: float, off) -> Vector:
    return t2b(x + off[0], y + off[1], z + off[2])


def b2t(v: Vector):
    return (v.x, v.z, -v.y)


def smoothstep(e0: float, e1: float, x: float) -> float:
    if abs(e1 - e0) < 1e-6:
        return 0.0
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def sample_soft_tissue_detail(u: float, v: float, freq_u=3.0, freq_v=3.0):
    """Ultra-clean velvety tissue cellular cushion + 85%-reduced subtle vascular whisper."""
    a = u * 2.0 * math.pi * freq_u
    b = v * 2.0 * math.pi * freq_v
    p1 = Vector((math.cos(a) * 1.3, math.sin(a) * 1.3, math.cos(b) * 1.3))
    p2 = Vector((math.sin(b) * 1.3 + 3.7, math.cos(a * 0.5 + b) * 1.1, math.sin(a - b * 0.5) * 1.1))

    cushion = noise(p1 * 1.7) * 0.5 + noise(p1 * 3.6 + p2 * 1.8) * 0.22
    v1 = 1.0 - abs(noise(p1 * 2.8 + Vector((1.3, -2.4, 0.7))))
    vein = (max(0.0, (v1 - 0.82) / 0.18) ** 2.4) * 0.16  # 85% cleaner than V1!
    return cushion, min(0.2, vein)


def generate_all_textures():
    # 1. Crown Parametric Albedo (1024x1024) — Clean Subsurface Color Grading
    size_c = 1024
    MAX_S = 115.0
    crown_img = bpy.data.images.new("CrownAnatomyAlbedo", width=size_c, height=size_c, alpha=False)
    c_pix = [1.0] * (size_c * size_c * 4)

    for py in range(size_c):
        v = py / float(size_c - 1)
        s_idx = v * MAX_S
        for px in range(size_c):
            u = px / float(size_c)
            theta = -math.pi + 2.0 * math.pi * u
            ct = math.cos(theta)
            st = math.sin(theta)
            abs_th = abs(theta) / math.pi

            cushion, vein = sample_soft_tissue_detail(u, v, freq_u=3.0, freq_v=6.0)

            # Smooth, warm living coral-rose mucosa without noisy red capillary webs
            r = 0.81 + cushion * 0.045 - vein * 0.04
            g = 0.42 + cushion * 0.035 - vein * 0.07
            b = 0.41 + cushion * 0.030 - vein * 0.05

            # (A) Outer Piriform Skirt soft ambient occlusion
            skirt_ao = 0.54 + 0.46 * smoothstep(0.0, 10.0, s_idx)
            r *= skirt_ao
            g *= skirt_ao * 0.95
            b *= skirt_ao * 0.94

            # (B) Rolled Rim Crest & Epiglottis Leaf Hood
            rim_crest = math.exp(-(((s_idx - 17.5) / 4.2) ** 2))
            epi_zone = smoothstep(0.42, 0.86, abs_th) * smoothstep(6.0, 15.0, s_idx) * smoothstep(35.0, 22.0, s_idx)
            if epi_zone > 0.005:
                iv_w = epi_zone * (0.44 + 0.56 * rim_crest)
                r = r * (1.0 - iv_w) + 0.97 * iv_w
                g = g * (1.0 - iv_w) + 0.78 * iv_w
                b = b * (1.0 - iv_w) + 0.67 * iv_w

            ary_glow = rim_crest * (1.0 - epi_zone * 0.5) * 0.13
            r += ary_glow
            g += ary_glow * 0.80
            b += ary_glow * 0.72

            # (C) Inner Vestibule & Petiole Median Raphe
            if 18.0 < s_idx < 37.0:
                raphe = math.exp(-(((1.0 - abs_th) / 0.055) ** 2)) * math.sin(((s_idx - 18.0) / 19.0) * math.pi)
                r += raphe * 0.10
                g += raphe * 0.08
                b += raphe * 0.07

            # (D) Plush Vestibular Folds
            false_c = math.exp(-(((s_idx - 39.6) / 2.3) ** 2))
            if false_c > 0.01:
                r = r * (1.0 - false_c * 0.55) + 0.86 * (false_c * 0.55)
                g = g * (1.0 - false_c * 0.55) + 0.37 * (false_c * 0.55)
                b = b * (1.0 - false_c * 0.55) + 0.40 * (false_c * 0.55)

            # (E) Shadowed Laryngeal Ventricle Recess
            vent = math.exp(-(((s_idx - 44.5) / 2.2) ** 2)) * (0.35 + 0.65 * abs(st))
            if vent > 0.005:
                r *= (1.0 - vent * 0.70)
                g *= (1.0 - vent * 0.76)
                b *= (1.0 - vent * 0.72)

            # (F) Pearlescent-White True Vocal Cords
            true_c = math.exp(-(((s_idx - 50.5) / 3.0) ** 2)) * smoothstep(0.01, 0.18, abs_th)
            if true_c > 0.005:
                tendon = 0.97 + 0.03 * math.sin(abs_th * 38.0)
                tc_w = min(1.0, true_c * 1.28)
                r = r * (1.0 - tc_w) + (0.99 * tendon) * tc_w
                g = g * (1.0 - tc_w) + (0.97 * tendon) * tc_w
                b = b * (1.0 - tc_w) + (0.93 * tendon) * tc_w

            # (G) Subglottic Vault & 14 Sculpted Tracheal Hyaline Cartilage C-Rings
            if s_idx > 53.0:
                tr_w = smoothstep(53.0, 55.5, s_idx)
                t_tr = clamp01((s_idx - 54.0) / 61.0)
                c_arch_mask = smoothstep(0.55, -0.05, ct)
                ring_wave = max(0.0, math.sin(t_tr * 14.0 * 2.0 * math.pi)) ** 0.85
                groove_dark = 0.34 + 0.66 * ring_wave

                tr_r = (0.30 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.92 * (c_arch_mask * ring_wave)
                tr_g = (0.29 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.94 * (c_arch_mask * ring_wave)
                tr_b = (0.39 * groove_dark) * (1.0 - c_arch_mask * ring_wave) + 0.98 * (c_arch_mask * ring_wave)

                if ct > 0.35:
                    p_w = smoothstep(0.35, 0.65, ct)
                    stripe = 0.5 + 0.5 * math.sin(st * 22.0)
                    tr_r = tr_r * (1.0 - p_w) + (0.50 + stripe * 0.09) * p_w
                    tr_g = tr_g * (1.0 - p_w) + (0.33 + stripe * 0.05) * p_w
                    tr_b = tr_b * (1.0 - p_w) + (0.40 + stripe * 0.06) * p_w

                depth_fade = 1.0 - smoothstep(0.45, 1.0, t_tr) * 0.30
                r = r * (1.0 - tr_w) + (tr_r * depth_fade) * tr_w
                g = g * (1.0 - tr_w) + (tr_g * depth_fade) * tr_w
                b = b * (1.0 - tr_w) + (tr_b * depth_fade) * tr_w

            idx4 = (py * size_c + px) * 4
            c_pix[idx4] = clamp01(r)
            c_pix[idx4 + 1] = clamp01(g)
            c_pix[idx4 + 2] = clamp01(b)
            c_pix[idx4 + 3] = 1.0

    crown_img.pixels.foreach_set(c_pix)
    crown_img.filepath_raw = CROWN_ALBEDO_PATH
    crown_img.file_format = "PNG"
    crown_img.save()

    # 2. Clean Hypopharynx Vault Albedo (512x512)
    size_v = 512
    vault_img = bpy.data.images.new("VaultAnatomyAlbedo", width=size_v, height=size_v, alpha=False)
    v_pix = [1.0] * (size_v * size_v * 4)
    for py in range(size_v):
        v = py / float(size_v - 1)
        for px in range(size_v):
            u = px / float(size_v)
            ang = 2.0 * math.pi * u
            ca, sa = math.cos(ang), math.sin(ang)
            cushion, vein = sample_soft_tissue_detail(u, v, freq_u=4.0, freq_v=3.0)

            y_est = 9.2 - v * 13.4
            arch_rib = 0.5 + 0.5 * math.sin(y_est * 1.55 - abs(ca) * 1.5 + sa * 0.5)
            crevice_ao = 0.50 + 0.50 * (arch_rib ** 0.85)
            behind_epi_ao = 1.0 - 0.55 * smoothstep(-0.15, -0.85, sa) * smoothstep(0.85, 0.15, v)
            bot_ao = 1.0 - 0.40 * smoothstep(0.65, 1.0, v)

            ao = crevice_ao * behind_epi_ao * bot_ao
            r = (0.79 + cushion * 0.04 - vein * 0.03) * ao
            g = (0.40 + cushion * 0.03 - vein * 0.06) * ao * 0.96
            b = (0.39 + cushion * 0.03 - vein * 0.05) * ao * 0.94

            idx4 = (py * size_v + px) * 4
            v_pix[idx4] = clamp01(r)
            v_pix[idx4 + 1] = clamp01(g)
            v_pix[idx4 + 2] = clamp01(b)
            v_pix[idx4 + 3] = 1.0

    vault_img.pixels.foreach_set(v_pix)
    vault_img.filepath_raw = VAULT_ALBEDO_PATH
    vault_img.file_format = "PNG"
    vault_img.save()

    # 3. Clean J-Shaped Stomach Rugae Albedo (512x512)
    size_st = 512
    stom_img = bpy.data.images.new("StomachAnatomyAlbedo", width=size_st, height=size_st, alpha=False)
    st_pix = [1.0] * (size_st * size_st * 4)
    for py in range(size_st):
        v = py / float(size_st - 1)  # 0 = cardia/LES entrance, 1 = distal pylorus
        for px in range(size_st):
            u = px / float(size_st)  # around lumen circumference
            ang = 2.0 * math.pi * u
            cushion, vein = sample_soft_tissue_detail(u, v, freq_u=4.0, freq_v=5.0)

            # Longitudinal Gastric Rugae folds along the J-axis (11 bold sinuous gastric rugae folds!)
            wiggle = math.sin(v * math.pi * 4.0) * 0.85 + math.cos(u * math.pi * 4.0) * 0.35
            fold_wave = 0.5 + 0.5 * math.cos(ang * 11.0 + wiggle)
            env = smoothstep(0.03, 0.16, v) * smoothstep(0.97, 0.80, v)
            rugae_ao = 1.0 - (1.0 - (fold_wave ** 0.65)) * 0.54 * env

            # Warm living gastric coral-salmon mucosa, luminous rose highlight around Cardia LES ring (v < 0.12)
            cardia_glow = smoothstep(0.14, 0.0, v) * 0.20
            pylorus_shade = 1.0 - smoothstep(0.84, 1.0, v) * 0.34

            r = (0.85 + cushion * 0.05 + cardia_glow - vein * 0.03) * rugae_ao * pylorus_shade
            g = (0.42 + cushion * 0.035 + cardia_glow * 0.80 - vein * 0.05) * rugae_ao * pylorus_shade
            b = (0.37 + cushion * 0.030 + cardia_glow * 0.65 - vein * 0.04) * rugae_ao * pylorus_shade

            idx4 = (py * size_st + px) * 4
            st_pix[idx4] = clamp01(r)
            st_pix[idx4 + 1] = clamp01(g)
            st_pix[idx4 + 2] = clamp01(b)
            st_pix[idx4 + 3] = 1.0

    stom_img.pixels.foreach_set(st_pix)
    stom_img.filepath_raw = STOMACH_ALBEDO_PATH
    stom_img.file_format = "PNG"
    stom_img.save()

    # 4. Clean Oral Cavity & Palate Rugae Albedo (512x512)
    size_or = 512
    oral_img = bpy.data.images.new("OralAnatomyAlbedo", width=size_or, height=size_or, alpha=False)
    or_pix = [1.0] * (size_or * size_or * 4)
    for py in range(size_or):
        v = py / float(size_or - 1)  # 0 = anterior lips, 1 = posterior oropharynx
        for px in range(size_or):
            u = px / float(size_or)
            ang = 2.0 * math.pi * u  # sin(ang) > 0 roof/palate, sin(ang) < 0 floor
            sa = math.sin(ang)
            ca = math.cos(ang)
            cushion, _ = sample_soft_tissue_detail(u, v, freq_u=3.0, freq_v=4.0)

            # Base warm healthy rosy-pink oral mucosa
            r = 0.88 + cushion * 0.035
            g = 0.53 + cushion * 0.028
            b = 0.54 + cushion * 0.025

            # Anterior Lip Vermilion warmth (v < 0.14)
            lip_w = smoothstep(0.14, 0.0, v)
            r = r * (1.0 - lip_w) + 0.84 * lip_w
            g = g * (1.0 - lip_w) + 0.42 * lip_w
            b = b * (1.0 - lip_w) + 0.45 * lip_w

            # Hard Palate Transverse Rugae Ivory-Pink Highlight (roof sa > 0.25, 0.15 < v < 0.56)
            palate_w = smoothstep(0.25, 0.70, sa) * smoothstep(0.14, 0.24, v) * smoothstep(0.60, 0.46, v)
            if palate_w > 0.01:
                rugae_rib = 0.5 + 0.5 * math.sin(v * 38.0 + abs(ca) * 2.2)
                iv = palate_w * (0.35 + 0.45 * rugae_rib)
                r = r * (1.0 - iv) + 0.95 * iv
                g = g * (1.0 - iv) + 0.72 * iv
                b = b * (1.0 - iv) + 0.71 * iv

            # Deep warm throat depth at posterior oropharynx (v > 0.78)
            throat_ao = 1.0 - smoothstep(0.76, 1.0, v) * 0.35
            idx4 = (py * size_or + px) * 4
            or_pix[idx4] = clamp01(r * throat_ao)
            or_pix[idx4 + 1] = clamp01(g * throat_ao)
            or_pix[idx4 + 2] = clamp01(b * throat_ao)
            or_pix[idx4 + 3] = 1.0

    oral_img.pixels.foreach_set(or_pix)
    oral_img.filepath_raw = ORAL_ALBEDO_PATH
    oral_img.file_format = "PNG"
    oral_img.save()

    # 5. Little Toast Albedo (512x512): UV split — v < 0.55 is Crumb Face (x,y mapped to 0..1), v >= 0.55 is Golden Crust Rim!
    size_t = 512
    toast_img = bpy.data.images.new("ToastAlbedo", width=size_t, height=size_t, alpha=False)
    t_pix = [1.0] * (size_t * size_t * 4)
    for py in range(size_t):
        v = py / float(size_t - 1)
        for px in range(size_t):
            u = px / float(size_t - 1)
            p_crumb = Vector((u * 14.0, v * 14.0, 2.3))
            pores = noise(p_crumb * 2.2) * 0.5 + noise(p_crumb * 5.4) * 0.3
            pore_dip = max(0.0, -pores) * 0.18

            if v < 0.55:
                # Crumb Face: u in [0..1] (-X..+X), vn in [0..1] (-Y..+Y)
                vn = v / 0.55
                dx = abs(u - 0.5) * 2.0
                dy = abs(vn - 0.48) * 2.0
                edge_dist = max(dx, dy)
                # Warm golden-toasted center grill blush + rich caramel crust border near edge_dist > 0.76
                center_toast = math.exp(-((dx * dx + dy * dy) / 0.52)) * 0.52
                crust_ring = smoothstep(0.74, 0.94, edge_dist)

                # Soft creamy butter crumb (#fcf0d2) -> golden toasted center (#df9a3e) -> caramel crust (#ad5314)
                r = 0.99 - center_toast * 0.11 - pore_dip * 0.16
                g = 0.92 - center_toast * 0.31 - pore_dip * 0.18
                b = 0.75 - center_toast * 0.48 - pore_dip * 0.18

                r = r * (1.0 - crust_ring) + (0.69 - pore_dip * 0.10) * crust_ring
                g = g * (1.0 - crust_ring) + (0.34 - pore_dip * 0.08) * crust_ring
                b = b * (1.0 - crust_ring) + (0.09 - pore_dip * 0.05) * crust_ring
            else:
                # Outer Golden-Caramel Toasted Crust Band
                vt = (v - 0.55) / 0.45
                bake_var = 0.5 + 0.5 * math.sin(u * math.pi * 4.0) * math.cos(vt * math.pi * 2.0)
                r = 0.74 + bake_var * 0.08 - pore_dip * 0.12
                g = 0.39 + bake_var * 0.07 - pore_dip * 0.09
                b = 0.13 + bake_var * 0.04 - pore_dip * 0.05

            idx4 = (py * size_t + px) * 4
            t_pix[idx4] = clamp01(r)
            t_pix[idx4 + 1] = clamp01(g)
            t_pix[idx4 + 2] = clamp01(b)
            t_pix[idx4 + 3] = 1.0

    toast_img.pixels.foreach_set(t_pix)
    toast_img.filepath_raw = TOAST_ALBEDO_PATH
    toast_img.file_format = "PNG"
    toast_img.save()

    # 6. Gentle Velvety Micro-Normal Map (512x512)
    size_nrm = 512
    nrm_img = bpy.data.images.new("MucosaMicroNormal", width=size_nrm, height=size_nrm, alpha=False)
    heights = [0.0] * (size_nrm * size_nrm)
    for y in range(size_nrm):
        ny = y / float(size_nrm)
        for x in range(size_nrm):
            nx = x / float(size_nrm)
            c, _ = sample_soft_tissue_detail(nx, ny, freq_u=2.0, freq_v=2.0)
            c2, _ = sample_soft_tissue_detail(nx, ny, freq_u=5.0, freq_v=5.0)
            heights[y * size_nrm + x] = c * 0.45 + c2 * 0.14

    n_pix = [1.0] * (size_nrm * size_nrm * 4)
    strength = 0.95  # Gentle organic sheen without noisy bumps!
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

    return crown_img, vault_img, stom_img, oral_img, toast_img, nrm_img


def create_textured_mucosa_material(name: str, alb_img, nrm_img, nrm_repeat=5.0, roughness=0.34, coat=0.45):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    uv0 = nt.nodes.new("ShaderNodeUVMap")
    uv0.uv_map = "ParametricUV"
    tex_alb = nt.nodes.new("ShaderNodeTexImage")
    tex_alb.image = alb_img
    tex_alb.extension = "EXTEND"
    nt.links.new(uv0.outputs["UV"], tex_alb.inputs["Vector"])
    nt.links.new(tex_alb.outputs["Color"], bsdf.inputs["Base Color"])

    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (nrm_repeat, nrm_repeat, 1.0)
    nt.links.new(uv0.outputs["UV"], mapping.inputs["Vector"])

    tex_nrm = nt.nodes.new("ShaderNodeTexImage")
    tex_nrm.image = nrm_img
    tex_nrm.image.colorspace_settings.name = "Non-Color"
    nt.links.new(mapping.outputs["Vector"], tex_nrm.inputs["Vector"])

    nrm_node = nt.nodes.new("ShaderNodeNormalMap")
    nrm_node.inputs["Strength"].default_value = 0.24
    nt.links.new(tex_nrm.outputs["Color"], nrm_node.inputs["Color"])
    nt.links.new(nrm_node.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.14
    return mat


def create_simple_pbr_material(name: str, color, roughness=0.25, metalness=0.0, coat=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*color, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metalness
        if coat > 0 and "Coat Weight" in bsdf.inputs:
            bsdf.inputs["Coat Weight"].default_value = coat
            bsdf.inputs["Coat Roughness"].default_value = 0.12
    return mat


def finalize_grid_mesh(bm: bmesh.types.BMesh, rings, u_vals, v_vals, name: str, mat, inward=False, subsurf_levels=1, wrap_u=True):
    n_rows = len(rings)
    n_cols = len(rings[0])
    bm.verts.ensure_lookup_table()

    uv_layer = bm.loops.layers.uv.new("ParametricUV")
    col_limit = n_cols if wrap_u else (n_cols - 1)
    for i in range(n_rows - 1):
        v0 = v_vals[i]
        v1 = v_vals[i + 1]
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(col_limit):
            jn = (j + 1) % n_cols if wrap_u else (j + 1)
            u0 = u_vals[j]
            u1 = 1.0 if (wrap_u and j == n_cols - 1) else u_vals[jn]
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            f.loops[0][uv_layer].uv = (u0, v0)
            f.loops[1][uv_layer].uv = (u1, v0)
            f.loops[2][uv_layer].uv = (u1, v1)
            f.loops[3][uv_layer].uv = (u0, v1)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if inward and wrap_u and n_rows >= 3:
        mid_i = n_rows // 2
        mid_ring = rings[mid_i]
        ring_center = Vector((0.0, 0.0, 0.0))
        for rv in mid_ring:
            ring_center += rv.co
        ring_center /= float(len(mid_ring))
        inward_votes = 0
        ring_faces = [f for v in mid_ring[: min(16, len(mid_ring))] for f in v.link_faces]
        for rf in ring_faces:
            if rf.normal.dot(ring_center - rf.calc_center_median()) > 0:
                inward_votes += 1
        if ring_faces and inward_votes < len(ring_faces) // 2:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)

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


# ==============================================================================
# 1. HERO CHARACTER: LITTLE TOAST SLICE ("Toast_Hero")
# ==============================================================================
def build_little_toast_hero(toast_img, nrm_img) -> bpy.types.Object:
    """
    Iconic twin-arched thick-cut mini toast slice:
      Width X = 0.36, Height Y = 0.37, Thickness Z = 0.21, centered at (0, 0, 0).
      Golden-caramel perimeter crust + soft toasted butter crumb on front/back faces!
    """
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("ParametricUV")

    def toast_profile(theta: float):
        """Returns (x, y) on the iconic sliced-bread loaf silhouette."""
        # Rounded square bottom/sides + classic twin-ear brioche loaf crown on top!
        cx = math.cos(theta)
        sy = math.sin(theta)
        # Superellipse rounded rectangle base
        p = 4.2
        rx = (abs(cx) ** (2.0 / p)) * (1.0 if cx >= 0 else -1.0) * 0.175
        ry = (abs(sy) ** (2.0 / p)) * (1.0 if sy >= 0 else -1.0) * 0.175

        # Add twin-arched bread loaf ears at the top (sy > 0.15)
        if sy > 0.05:
            top_w = smoothstep(0.05, 0.75, sy)
            # Slight waist pinch right below the top ears + double dome crown
            ear_bulge = 0.024 * math.sin(smoothstep(0.0, 1.0, abs(cx)) * math.pi) * top_w
            crown_dip = -0.022 * math.exp(-((cx / 0.24) ** 2)) * smoothstep(0.55, 0.98, sy)
            ear_arch = 0.026 * math.exp(-(((abs(cx) - 0.55) / 0.38) ** 2)) * smoothstep(0.45, 0.95, sy)
            rx += (1.0 if cx >= 0 else -1.0) * ear_bulge
            ry += crown_dip + ear_arch
        return rx, ry

    n_seg = 48
    n_z = 9  # Smooth rounded bevel from front face (+Z) across crust to back face (-Z)
    half_z = 0.105
    rings = []

    for iz in range(n_z):
        tz = iz / float(n_z - 1)  # 0 (front +Z) .. 1 (back -Z)
        ang_z = tz * math.pi
        z_val = math.cos(ang_z) * half_z
        # Bevel shrink near front/back faces
        bevel = 0.88 + 0.12 * (math.sin(ang_z) ** 0.42)
        ring = []
        for ia in range(n_seg):
            th = (ia / float(n_seg)) * 2.0 * math.pi
            px, py = toast_profile(th)
            # Subtle organic bread puffiness
            wobble = noise(Vector((px * 12.0, py * 12.0, z_val * 12.0))) * 0.006
            v = bm.verts.new(t2b(px * bevel + wobble, py * bevel + wobble, z_val))
            ring.append((v, px * bevel, py * bevel, ia / float(n_seg), tz))
        rings.append(ring)

    # Connect side & bevel strips
    for iz in range(n_z - 1):
        r0 = rings[iz]
        r1 = rings[iz + 1]
        is_front_bevel = iz == 0
        is_back_bevel = iz == n_z - 2
        for ia in range(n_seg):
            ib = (ia + 1) % n_seg
            v00, x00, y00, u0, tz0 = r0[ia]
            v01, x01, y01, u1_raw, _ = r0[ib]
            v11, x11, y11, _, tz1 = r1[ib]
            v10, x10, y10, _, _ = r1[ia]
            u1 = 1.0 if ia == n_seg - 1 else u1_raw

            f = bm.faces.new((v00, v01, v11, v10))
            if is_front_bevel or is_back_bevel:
                # Map outer crust zone of crumb face
                for loop, vx, vy in zip(f.loops, [x00, x01, x11, x10], [y00, y01, y11, y10]):
                    cu = clamp01(vx / 0.38 + 0.5)
                    cv = clamp01(vy / 0.40 + 0.5) * 0.53
                    loop[uv_layer].uv = (cu, cv)
            else:
                # Map to golden-caramel crust band (v in 0.58..0.98)
                cv0 = 0.58 + tz0 * 0.38
                cv1 = 0.58 + tz1 * 0.38
                f.loops[0][uv_layer].uv = (u0, cv0)
                f.loops[1][uv_layer].uv = (u1, cv0)
                f.loops[2][uv_layer].uv = (u1, cv1)
                f.loops[3][uv_layer].uv = (u0, cv1)

    # Cap Front (+Z) and Back (-Z) crumb faces with a clean 2-ring radial grid so Subsurf stays silky!
    for end_idx, z_sign in [(0, 1.0), (n_z - 1, -1.0)]:
        outer = rings[end_idx]
        mid_ring = []
        center_v = bm.verts.new(t2b(0.0, 0.0, z_sign * (half_z + 0.006)))
        for ia in range(n_seg):
            _, ox, oy, _, _ = outer[ia]
            mx, my = ox * 0.52, oy * 0.52
            mv = bm.verts.new(t2b(mx, my, z_sign * (half_z + 0.005)))
            mid_ring.append((mv, mx, my))

        for ia in range(n_seg):
            ib = (ia + 1) % n_seg
            ov0, ox0, oy0, _, _ = outer[ia]
            ov1, ox1, oy1, _, _ = outer[ib]
            mv0, mx0, my0 = mid_ring[ia]
            mv1, mx1, my1 = mid_ring[ib]

            if z_sign > 0:
                f_quad = bm.faces.new((mv0, mv1, ov1, ov0))
                pts_q = [(mx0, my0), (mx1, my1), (ox1, oy1), (ox0, oy0)]
                f_tri = bm.faces.new((center_v, mv1, mv0))
                pts_t = [(0.0, 0.0), (mx1, my1), (mx0, my0)]
            else:
                f_quad = bm.faces.new((ov0, ov1, mv1, mv0))
                pts_q = [(ox0, oy0), (ox1, oy1), (mx1, my1), (mx0, my0)]
                f_tri = bm.faces.new((center_v, mv0, mv1))
                pts_t = [(0.0, 0.0), (mx0, my0), (mx1, my1)]

            for loop, (px, py) in zip(f_quad.loops, pts_q):
                loop[uv_layer].uv = (clamp01(px / 0.38 + 0.5), clamp01(py / 0.40 + 0.5) * 0.53)
            for loop, (px, py) in zip(f_tri.loops, pts_t):
                loop[uv_layer].uv = (clamp01(px / 0.38 + 0.5), clamp01(py / 0.40 + 0.5) * 0.53)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new("Toast_Hero")
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True

    toast_mat = create_textured_mucosa_material("ToastHeroPBR", toast_img, nrm_img, nrm_repeat=4.0, roughness=0.68, coat=0.08)
    obj = bpy.data.objects.new("Toast_Hero", mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(toast_mat)

    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = 1
    mod.render_levels = 1
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    return obj


# ==============================================================================
# 2. REGION A: DINNER PLATE, FORK & ORAL CAVITY (ORAL_OFFSET = (0, 36, 0))
# ==============================================================================
def build_plate_and_fork():
    # 1. Porcelain Dinner Plate outside the lips at local (0, -0.92, +7.2)
    bm_p = bmesh.new()
    n_r = 16
    n_a = 56
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_r - 1) for i in range(n_r)]
    for ir in range(n_r):
        tr = v_vals[ir]
        rad = 0.08 + tr * 3.4
        # Classic recessed plate well + raised rim
        rim_lift = smoothstep(0.58, 0.95, tr) * 0.34 + smoothstep(0.92, 1.0, tr) * 0.06
        y_pt = -0.82 + rim_lift
        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ring.append(bm_p.verts.new(t2b_off(math.cos(ang) * rad, y_pt, 7.2 + math.sin(ang) * rad, ORAL_OFFSET)))
        rings.append(ring)

    plate_mat = create_simple_pbr_material("PorcelainPlateMat", (0.96, 0.94, 0.90), roughness=0.16, coat=0.7)
    finalize_grid_mesh(bm_p, rings, u_vals, v_vals, "Oral_Plate", plate_mat, inward=False, subsurf_levels=1)

    # 2. Brushed Silver Dinner Fork centered at (0,0,0) so Three.js animates its world matrix cleanly!
    bm_f = bmesh.new()
    # 4 tapered tines from Z = -0.35 (tips) to Z = +0.85 (shoulder), neck + handle to Z = +4.2
    for tine_x in [-0.21, -0.07, 0.07, 0.21]:
        ret = bmesh.ops.create_cube(bm_f, size=1.0)
        for v in ret["verts"]:
            tz = v.co.y + 0.5  # 0..1
            z_t = -0.42 + tz * 1.28
            taper = 0.45 + 0.55 * tz
            x_t = tine_x + v.co.x * 0.048 * taper
            y_t = v.co.z * 0.028 * taper + (0.04 * (tz ** 2))
            v.co = t2b(x_t, y_t, z_t)

    # Fork shoulder & graceful curved handle
    n_h = 18
    h_rings = []
    for ih in range(n_h):
        th = ih / float(n_h - 1)
        z_h = 0.82 + th * 3.6
        # Shoulder narrows into neck then widens into teardrop handle
        w_shoulder = math.exp(-((th / 0.14) ** 2)) * 0.25
        w_handle = 0.065 + 0.095 * smoothstep(0.25, 0.85, th) * (1.0 - 0.35 * smoothstep(0.88, 1.0, th))
        half_w = max(w_shoulder, w_handle)
        y_curve = 0.04 + math.sin(th * math.pi * 0.85) * 0.18 + th * 0.22
        thick = 0.022 + 0.016 * smoothstep(0.2, 0.8, th)
        ring = []
        for corner in [(-1, -1), (1, -1), (1, 1), (-1, 1)]:
            ring.append(bm_f.verts.new(t2b(corner[0] * half_w, y_curve + corner[1] * thick, z_h)))
        h_rings.append(ring)

    for ih in range(n_h - 1):
        r0, r1 = h_rings[ih], h_rings[ih + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_f.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    bm_f.faces.new(tuple(reversed(h_rings[0])))
    bm_f.faces.new(tuple(h_rings[-1]))

    bmesh.ops.recalc_face_normals(bm_f, faces=bm_f.faces)
    fork_mesh = bpy.data.meshes.new("Oral_Fork")
    bm_f.to_mesh(fork_mesh)
    bm_f.free()
    for poly in fork_mesh.polygons:
        poly.use_smooth = True

    fork_mat = create_simple_pbr_material("SilverForkMat", (0.88, 0.90, 0.93), roughness=0.20, metalness=0.90)
    fork_obj = bpy.data.objects.new("Oral_Fork", fork_mesh)
    bpy.context.collection.objects.link(fork_obj)
    fork_obj.data.materials.append(fork_mat)
    mod = fork_obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = 1
    bpy.context.view_layer.objects.active = fork_obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    # Place fork by default on the Oral_Plate (ORAL_OFFSET) so it NEVER pokes into World Origin (0,0,0) Larynx!
    fork_obj.location = t2b_off(0.85, -0.62, 7.35, ORAL_OFFSET)
    return fork_obj


def build_oral_cavity(oral_mat, oral_img, nrm_img):
    """
    Buildable & explorable Oral Cavity around ORAL_OFFSET = (0, 36, 0):
      - Oral_Vault: Parted Lips (Z=+4.2) -> Hard Palate with Transverse Rugae -> Soft Palate & Hanging Uvula (Z=-2.8) -> Oropharynx Portal (Z=-5.8)
      - Oral_Teeth_Upper & Oral_Teeth_Lower: Clean ivory dental arches + pink gingiva
      - Oral_Tongue: Broad walkable muscular tongue floor with Swallow_Lift shape key!
    """
    # 1. Oral_Vault (Enclosed tunnel from Z=+4.3 lips to Z=-6.0 oropharynx)
    bm_v = bmesh.new()
    n_z = 54
    n_a = 64
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_z - 1) for i in range(n_z)]

    for iz in range(n_z):
        tv = v_vals[iz]
        z_pt = 4.35 - tv * 10.35  # +4.35 (parted lips) -> -6.0 (oropharynx drop)
        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ca = math.cos(ang)  # X
            sa = math.sin(ang)  # Y (+1 roof/palate, -1 floor)

            # Wide parted lips (rx=2.55, ry=1.95) opening into spacious oral cathedral (rx=3.55, ry_top=3.05)
            chamber_bell = smoothstep(0.0, 0.18, tv) * (1.0 - 0.22 * smoothstep(0.74, 1.0, tv))
            rx = 2.45 + chamber_bell * 1.15
            ry_top = 1.92 + chamber_bell * 1.18
            ry_bot = 1.25 + chamber_bell * 0.72

            # Lip fullness roll at anterior entrance (tv < 0.08)
            lip_roll = math.sin(clamp01(tv / 0.08) * math.pi) * 0.22 if tv < 0.08 else 0.0
            rx += lip_roll * 0.45
            ry_top += lip_roll * 0.35

            # Bold Transverse Palatine Rugae sculpted into Hard Palate Roof (sa > 0.25, 0.14 < tv < 0.56)
            rugae_disp = 0.0
            if sa > 0.20 and 0.14 < tv < 0.56:
                pw = smoothstep(0.20, 0.72, sa) * smoothstep(0.14, 0.22, tv) * smoothstep(0.56, 0.46, tv)
                rugae_disp = -0.18 * pw * (0.5 + 0.5 * math.sin(z_pt * 5.2 - abs(ca) * 1.6))

            # Iconic Hanging Uvula (小舌头) & Twin Palatoglossal Tonsillar Arches at Z ~ -2.65!
            uvula_drop = 0.0
            pillar_pinch = 0.0
            arch_w = math.exp(-(((z_pt - (-2.65)) / 0.55) ** 2))
            if arch_w > 0.005:
                pillar_pinch = arch_w * 0.85 * (abs(ca) ** 1.3)
                if sa > 0.18:
                    center_bell = math.exp(-((ca / 0.16) ** 2))
                    velum_curtain = smoothstep(0.18, 0.85, sa) * 0.65
                    uvula_drop = arch_w * (velum_curtain + center_bell * 1.75 * smoothstep(0.30, 0.96, sa))

            # Posterior Oropharynx curves smoothly downward behind Uvula into the Pharynx Hall Ceiling Hole at World (0, +5.00, +1.15)!
            collar_w = smoothstep(-3.2, -6.0, z_pt)
            x_raw = ca * (rx - pillar_pinch)
            if sa >= 0:
                y_raw = sa * ry_top + rugae_disp - uvula_drop - collar_w * 0.65
            else:
                y_raw = sa * ry_bot - collar_w * 0.95

            # At tv -> 1.0 (z_pt -> -6.0), morph cross-section into the vertical circular throat hole at local (0, -1.95, -5.65) -> World (0, +5.00, +1.15)!
            end_x = ca * 1.96
            end_y = -1.95
            end_z = -5.65 - sa * 1.88
            w_end = smoothstep(0.76, 1.0, tv) ** 1.15

            x_pt = x_raw * (1.0 - w_end) + end_x * w_end
            y_pt = y_raw * (1.0 - w_end) + end_y * w_end
            z_final = z_pt * (1.0 - w_end) + end_z * w_end

            ring.append(bm_v.verts.new(t2b_off(x_pt, y_pt, z_final, ORAL_OFFSET)))
        rings.append(ring)

    finalize_grid_mesh(bm_v, rings, u_vals, v_vals, "Oral_Vault", oral_mat, inward=True, subsurf_levels=1)

    # 2. Walkable Muscular Tongue ("Oral_Tongue") with Swallow_Lift shape key
    bm_t = bmesh.new()
    nt_z = 34
    nt_x = 28
    t_rings = []
    tu_vals = [j / float(nt_x - 1) for j in range(nt_x)]
    tv_vals = [i / float(nt_z - 1) for i in range(nt_z)]

    for iz in range(nt_z):
        tv = tv_vals[iz]
        z_pt = 3.15 - tv * 8.15  # +3.15 (tongue tip behind lower incisors) -> -5.0 (tongue base into pharynx)
        # Tongue width narrows to rounded tip at front (+Z) and broadens across body
        tip_taper = smoothstep(0.0, 0.22, tv) ** 0.65
        back_taper = 1.0 - 0.18 * smoothstep(0.75, 1.0, tv)
        half_w = (0.35 + 1.82 * tip_taper) * back_taper

        # Tongue base slopes gently downward into oropharynx behind Z = -1.8 so Uvula & Throat Portal stand completely unobstructed!
        base_slope = -1.45 * (smoothstep(-1.6, -5.0, z_pt) ** 1.25)
        ring = []
        for ix in range(nt_x):
            ux = tu_vals[ix] * 2.0 - 1.0  # -1..+1
            # Supple, lower-profile walkable tongue cushion (top around Y = -0.42) + central median sulcus groove
            arch_y = math.sqrt(max(0.0, 1.0 - ux * ux * 0.90)) * 0.40
            sulcus = -0.075 * math.exp(-((ux / 0.18) ** 2)) * smoothstep(0.08, 0.3, tv) * smoothstep(0.95, 0.65, tv)
            x_pt = ux * half_w
            y_pt = -0.84 + arch_y + sulcus + base_slope
            ring.append(bm_t.verts.new(t2b_off(x_pt, y_pt, z_pt, ORAL_OFFSET)))
        t_rings.append(ring)

    tongue_mat = create_textured_mucosa_material("TonguePBR", oral_img, nrm_img,
                                                 nrm_repeat=7.0, roughness=0.42, coat=0.35)
    tongue_obj = finalize_grid_mesh(bm_t, t_rings, tu_vals, tv_vals, "Oral_Tongue", tongue_mat, inward=False, subsurf_levels=1, wrap_u=False)

    # Ensure tongue normals point UPWARD (+Y in Three.js -> +Z in Blender) so raycasting hits cleanly!
    bm_tn = bmesh.new()
    bm_tn.from_mesh(tongue_obj.data)
    bmesh.ops.recalc_face_normals(bm_tn, faces=bm_tn.faces)
    up_votes = sum(1 for f in bm_tn.faces if f.normal.z > 0)
    if up_votes < len(bm_tn.faces) // 2:
        bmesh.ops.reverse_faces(bm_tn, faces=bm_tn.faces)
    bm_tn.to_mesh(tongue_obj.data)
    bm_tn.free()

    # Add Swallow_Lift Shape Key on Oral_Tongue
    tongue_obj.shape_key_add(name="Basis", from_mix=False)
    sk_swallow = tongue_obj.shape_key_add(name="Swallow_Lift", from_mix=False)
    for i, v in enumerate(tongue_obj.data.vertices):
        tx, ty, tz = b2t(v.co)
        ly = ty - ORAL_OFFSET[1]
        lz = tz - ORAL_OFFSET[2]
        dome = smoothstep(3.0, -0.5, lz) * smoothstep(-4.8, -1.8, lz) * math.exp(-((tx / 2.2) ** 2))
        sk_swallow.data[i].co = t2b(tx, ORAL_OFFSET[1] + ly + dome * 1.15, tz)

    # 3. Clean Ivory Upper & Lower Dental Arches ("Oral_Teeth") + Healthy Pink Gingiva ("Oral_Gums")
    tooth_mat = create_simple_pbr_material("IvoryEnamelMat", (0.97, 0.95, 0.89), roughness=0.15, coat=0.78)
    gum_mat = create_simple_pbr_material("HealthyGingivaMat", (0.87, 0.49, 0.52), roughness=0.34, coat=0.42)

    bm_teeth = bmesh.new()
    bm_gums = bmesh.new()

    def arch_point(s_param: float):
        """Parabolic horseshoe dental arch for s in [-1..+1]: s=0 anterior midline incisors, |s|=1 posterior 2nd molars."""
        ang = s_param * 1.42
        x_a = math.sin(ang) * 2.42
        z_a = 3.35 - (1.0 - math.cos(ang)) * 4.45
        # Inward normal tangent
        nx = -math.sin(ang)
        nz = -math.cos(ang)
        l = max(1e-5, math.hypot(nx, nz))
        return x_a, z_a, nx / l, nz / l

    # Sculpt smooth Upper & Lower Gingival Ridges
    for is_upper in [True, False]:
        g_rings = []
        n_gs = 44
        n_gp = 10
        y_gum_base = 1.18 if is_upper else -0.98
        dir_y = -1.0 if is_upper else 1.0  # crowns emerge toward occlusal plane
        for is_i in range(n_gs):
            sp = -1.0 + 2.0 * (is_i / float(n_gs - 1))
            ax, az, nx, nz = arch_point(sp)
            ring = []
            for ip in range(n_gp):
                ang_p = (ip / float(n_gp)) * 2.0 * math.pi
                r_thick = 0.28 + 0.08 * abs(sp)
                ox = ax - nx * math.cos(ang_p) * r_thick
                oz = az - nz * math.cos(ang_p) * r_thick
                oy = y_gum_base + math.sin(ang_p) * 0.26
                ring.append(bm_gums.verts.new(t2b_off(ox, oy, oz, ORAL_OFFSET)))
            g_rings.append(ring)
        for i in range(n_gs - 1):
            for j in range(n_gp):
                jn = (j + 1) % n_gp
                bm_gums.faces.new((g_rings[i][j], g_rings[i][jn], g_rings[i + 1][jn], g_rings[i + 1][j]))

        # 14 distinct rounded anatomical teeth per arch (7 left, 7 right)
        tooth_slots = [-0.93, -0.78, -0.63, -0.49, -0.36, -0.23, -0.08, 0.08, 0.23, 0.36, 0.49, 0.63, 0.78, 0.93]
        for sp in tooth_slots:
            ax, az, nx, nz = arch_point(sp)
            tx_tan, tz_tan = -nz, nx
            abs_s = abs(sp)
            # Incisors (wide & thin), Canines (pointed), Premolars/Molars (broader rounded cusps)
            is_incisor = abs_s < 0.28
            is_canine = 0.28 <= abs_s < 0.42
            w_mesial = 0.19 if is_incisor else (0.18 if is_canine else 0.23)
            thick_labial = 0.11 if is_incisor else (0.15 if is_canine else 0.24)
            crown_len = 0.48 if is_incisor else (0.54 if is_canine else 0.44)

            # Build clean 4-row rounded crown
            t_rows = []
            for ir in range(5):
                tr = ir / 4.0  # 0 root in gum -> 1 occlusal tip
                y_cur = y_gum_base + dir_y * (0.08 + tr * crown_len)
                swell = math.sin(tr * math.pi * 0.82) * 0.15 + 0.88
                if tr > 0.82:
                    swell *= 0.72 if is_incisor else (0.52 if is_canine else 0.82)
                row = []
                for ic in range(12):
                    ca = (ic / 12.0) * 2.0 * math.pi
                    lx = math.cos(ca) * w_mesial * swell
                    lz = math.sin(ca) * thick_labial * swell
                    # Subtle twin molar cusps at occlusal tip
                    cusp = 0.0
                    if not is_incisor and not is_canine and tr > 0.75:
                        cusp = dir_y * 0.04 * math.cos(ca * 2.0)
                    wx = ax + tx_tan * lx + nx * lz
                    wz = az + tz_tan * lx + nz * lz
                    row.append(bm_teeth.verts.new(t2b_off(wx, y_cur + cusp, wz, ORAL_OFFSET)))
                t_rows.append(row)

            for ir in range(4):
                for ic in range(12):
                    icn = (ic + 1) % 12
                    if is_upper:
                        bm_teeth.faces.new((t_rows[ir][ic], t_rows[ir + 1][ic], t_rows[ir + 1][icn], t_rows[ir][icn]))
                    else:
                        bm_teeth.faces.new((t_rows[ir][ic], t_rows[ir][icn], t_rows[ir + 1][icn], t_rows[ir + 1][ic]))
            # Cap occlusal tip
            tip_center = bm_teeth.verts.new(t2b_off(ax, y_gum_base + dir_y * (0.09 + crown_len), az, ORAL_OFFSET))
            top_r = t_rows[-1]
            for ic in range(12):
                icn = (ic + 1) % 12
                if is_upper:
                    bm_teeth.faces.new((top_r[ic], tip_center, top_r[icn]))
                else:
                    bm_teeth.faces.new((top_r[ic], top_r[icn], tip_center))

    for bm_part, m_name, mat_part in [(bm_teeth, "Oral_Teeth", tooth_mat), (bm_gums, "Oral_Gums", gum_mat)]:
        bmesh.ops.recalc_face_normals(bm_part, faces=bm_part.faces)
        m = bpy.data.meshes.new(m_name)
        bm_part.to_mesh(m)
        bm_part.free()
        for poly in m.polygons:
            poly.use_smooth = True
        o = bpy.data.objects.new(m_name, m)
        bpy.context.collection.objects.link(o)
        o.data.materials.append(mat_part)
        mod = o.modifiers.new(name="Subsurf", type="SUBSURF")
        mod.levels = 1
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)


# ==============================================================================
# 3. REGION B: WALKABLE HORIZONTAL ESOPHAGUS CORRIDOR (Z = +3.65 .. +12.65)
# ==============================================================================
def build_esophagus_tunnel(stom_mat):
    """
    Physically connected Horizontal Esophagus Corridor (Z = +4.05 .. +12.75):
      - Anterior end (Z = +4.05) flares into a smooth rounded UES muscular arch lip covering the Pharynx doorway cleanly!
      - Posterior end (Z = +12.75) flares into the Stomach Cardia/LES muscular archway with zero gap!
    """
    bm = bmesh.new()
    n_z = 48
    n_a = 56
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_z - 1) for i in range(n_z)]

    for iz in range(n_z):
        tv = v_vals[iz]
        z_pt = 4.05 + tv * 8.70  # +4.05 (Pharynx back wall) -> +12.75 (Stomach Cardia)
        cy = 0.92 - 0.28 * smoothstep(0.0, 1.0, tv)
        cx = math.sin(tv * math.pi) * 0.10

        # Smooth muscular trumpet-bell flanges at both doorways so cutout rims are 100% seamless!
        ues_flange = (1.0 - smoothstep(0.0, 0.11, tv)) ** 1.6
        les_flange = (smoothstep(0.89, 1.0, tv)) ** 1.6

        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ca = math.cos(ang)
            sa = math.sin(ang)
            floor_soft = 0.30 if sa < -0.2 else 1.0
            fold = 0.18 * math.cos(ang * 8.0 + tv * 1.6) * floor_soft * (1.0 - 0.6 * ues_flange)
            rx = 1.68 + fold + ues_flange * 0.95 + les_flange * 0.55
            ry = 1.36 + fold * 0.75 + ues_flange * 0.85 + les_flange * 0.45
            local_y = sa * ry
            if sa < -0.20:
                local_y *= (0.56 - 0.14 * ues_flange)
            # Roll the UES lip gently forward at tv=0 so it hugs the inner back wall of Hypopharynx_Vault
            z_lip = z_pt - ues_flange * 0.18 * (1.0 - max(0.0, -sa) * 0.5)
            ring.append(bm.verts.new(t2b(cx + ca * rx, cy + local_y, z_lip)))
        rings.append(ring)

    finalize_grid_mesh(bm, rings, u_vals, v_vals, "Esophagus_Tunnel", stom_mat, inward=True, subsurf_levels=1)


# ==============================================================================
# 4. REGION C: PHYSICALLY CONNECTED HORIZONTAL J-SHAPED STOMACH (Z = +12.45 .. +24.8)
# ==============================================================================
def build_j_stomach_cavern(stom_mat):
    """
    Physically connected Horizontal Lying-Down J-Shaped Stomach Cavern:
      - Open walkable Cardia / LES Muscular Archway at p0 = (0.0, +0.64, +12.45) welded directly to Horizontal Esophagus!
      - Soaring Gastric Fundus Vault rising upper-left (-X, +Y) around Z = +16.5
      - Spacious horizontal walkable Corpus with longitudinal Gastric Rugae & amber pool around Z = +15..+22
      - Open J-curve right (+X) into Pyloric Antrum & closed Pylorus at (+6.25, +0.50, +21.95)
    """
    bm = bmesh.new()
    n_s = 68
    n_a = 64
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_s - 1) for i in range(n_s)]

    p0 = Vector((0.0, 0.64, 12.45))    # Open walkable Cardia / LES doorway from Horizontal Esophagus!
    p1 = Vector((-1.05, 0.05, 16.85))  # Upper Corpus & Fundus sweep
    p2 = Vector((-0.65, -0.25, 21.65)) # Broad Greater-Curvature walkable main hall
    p3 = Vector((6.25, 0.55, 21.95))   # Gentle J-curve right (+X) to closed Pylorus!

    def eval_spine(s: float) -> Vector:
        u = 1.0 - s
        return (p0 * (u ** 3) + p1 * (3 * (u ** 2) * s) + p2 * (3 * u * (s ** 2)) + p3 * (s ** 3))

    centers = [eval_spine(s) for s in v_vals]
    tangents = []
    for i in range(n_s):
        i0 = max(0, i - 1)
        i1 = min(n_s - 1, i + 1)
        tangents.append((centers[i1] - centers[i0]).normalized())

    frames = []
    up_prev = Vector((0.0, 1.0, 0.0))
    for i in range(n_s):
        t_vec = tangents[i]
        r_vec = t_vec.cross(up_prev)
        if r_vec.length < 1e-4:
            r_vec = Vector((1.0, 0.0, 0.0))
        r_vec.normalize()
        u_vec = r_vec.cross(t_vec).normalized()
        up_prev = u_vec
        frames.append((r_vec, u_vec))

    rings = []
    for i in range(n_s):
        s = v_vals[i]
        c = centers[i]
        r_vec, u_vec = frames[i]

        # Open walkable Cardia archway at s=0 (rad_r=1.58, rad_u=1.26) -> spacious Corpus (rad~3.8) -> closed Pylorus at s=1 (r=0.10)!
        expand_in = smoothstep(0.0, 0.24, s) ** 0.72
        close_out = 1.0 - (smoothstep(0.60, 1.0, s) ** 1.15)
        rad_r = (1.58 + 2.35 * expand_in) * close_out + 0.10 * (1.0 - close_out)
        rad_u = (1.26 + 2.15 * expand_in) * close_out + 0.10 * (1.0 - close_out)

        rugae_env = smoothstep(0.03, 0.16, s) * smoothstep(0.96, 0.76, s)
        les_pucker = smoothstep(0.10, 0.0, s)

        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ca = math.cos(ang)
            sa = math.sin(ang)

            floor_flatten = 0.36 if sa < -0.2 else 1.0
            wiggle = math.sin(s * math.pi * 4.0) * 0.80
            rugae_r = 0.38 * math.cos(ang * 11.0 + wiggle) * rugae_env * floor_flatten
            rosette_r = 0.14 * math.cos(ang * 8.0) * les_pucker * floor_flatten

            rr = max(0.10, rad_r + rugae_r + rosette_r)
            ru = max(0.10, rad_u + rugae_r * 0.85 + rosette_r)

            pt = c + r_vec * (ca * rr) + u_vec * (sa * ru)

            # Soaring Gastric Fundus Dome upward & left (-X, +Y)
            fundus_w = math.exp(-(((s - 0.22) / 0.13) ** 2)) * smoothstep(0.0, 0.9, sa)
            pt.x -= fundus_w * 1.25
            pt.y += fundus_w * 1.65

            # Posterior resting bay behind s ~ 0.56 (+Z)
            bay_w = math.exp(-(((s - 0.56) / 0.16) ** 2)) * smoothstep(-0.3, 0.8, pt.z - c.z)
            pt.z += bay_w * 1.35

            # Smooth horizontal walkable floor matching Esophagus floor (-0.16) at s=0 down to (-1.10) in Corpus!
            if sa < -0.25:
                pt.y = c.y + (pt.y - c.y) * 0.64

            ring.append(bm.verts.new(t2b(pt.x, pt.y, pt.z)))
        rings.append(ring)

    stom_obj = finalize_grid_mesh(bm, rings, u_vals, v_vals, "Stomach_Cavern", stom_mat, inward=True, subsurf_levels=1)
    stom_obj.shape_key_add(name="Basis", from_mix=False)
    sk_les = stom_obj.shape_key_add(name="LES_Open", from_mix=False)
    for i, v in enumerate(stom_obj.data.vertices):
        tx, ty, tz = b2t(v.co)
        dist_les = math.hypot(tx - p0.x, ty - p0.y, tz - p0.z)
        w_les = smoothstep(2.4, 0.2, dist_les)
        if w_les > 0.005:
            sk_les.data[i].co = t2b(tx + (tx - p0.x) * 0.22 * w_les, ty + (ty - p0.y) * 0.22 * w_les, tz)


# ==============================================================================
# 5. REGION D & E: CLEAN LARYNGOPHARYNX + TRACHEA + CARINA + MAIN BRONCHI
# ==============================================================================
def build_hypopharynx_vault(mat) -> bpy.types.Object:
    """
    Central Pharynx Hall (咽喉大厅) physically connected to ALL THREE NEIGHBORS:
      1. Top Ceiling Hole at (0.0, +5.08, +1.15) -> opens directly up into the Oral Cavity!
      2. Back Wall Archway at (0.0, +0.92, +3.95) -> opens horizontally into the Esophagus Corridor & Stomach!
      3. Front Central Floor Cutout -> opens into Larynx_Sanctuary (Vocal Cords, Trachea & Bronchi)!
    """
    bm = bmesh.new()
    n_y = 52
    n_a = 72
    rings = []
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [i / float(n_y - 1) for i in range(n_y)]

    for iy in range(n_y):
        ty_norm = v_vals[iy]
        y_base = 5.08 - ty_norm * 9.28  # +5.08 (Oropharynx ceiling portal!) down to -4.20
        top_collar = smoothstep(0.24, 0.0, ty_norm)  # Morphs top rim cleanly into the (0, +5.08, +1.15) Oral Cavity hole!
        ring = []
        for ia in range(n_a):
            ang = 2.0 * math.pi * u_vals[ia]
            ca = math.cos(ang)
            sa = math.sin(ang)

            bell = math.sin(smoothstep(0.0, 0.85, ty_norm) * math.pi * 0.82)
            rx = 5.5 + bell * 1.4
            rz_ant = 5.1 + bell * 1.1
            rz_post = 4.6 + bell * 1.0

            arch_phase = y_base * 1.55 - abs(ca) * 1.5 + sa * 0.5
            rib_inward = -0.82 * ((0.5 + 0.5 * math.sin(arch_phase)) ** 1.7) * smoothstep(-1.5, 1.4, y_base) * (1.0 - top_collar)
            alcove_pocket = 0.36 * math.sin(ang * 6.0) * math.cos(y_base * 0.9) * smoothstep(-1.2, 1.8, y_base) * (1.0 - top_collar)

            rx_cur = rx + rib_inward + alcove_pocket
            rz_cur = (rz_post if sa >= 0 else rz_ant) + rib_inward * 0.8 + alcove_pocket * 0.7

            lower_w = smoothstep(0.5, -2.9, y_base)
            if lower_w > 0.01:
                ues_x = ca * 2.25
                ues_z = 4.55 + sa * 0.45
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

            # Morph top rings cleanly into the circular Oropharyngeal Ceiling Opening at (0.0, +5.08, +1.15)
            if top_collar > 0.005:
                hole_x = ca * 2.02
                hole_z = 1.15 + sa * 1.94
                x_pt = x_pt * (1.0 - top_collar) + hole_x * top_collar
                z_pt = z_pt * (1.0 - top_collar) + hole_z * top_collar

            # Smooth walkable posterior floor leading seamlessly into Horizontal Esophagus at Y ~ +0.20
            if sa > 0.28 and -2.2 < y_base < 0.22:
                lw = smoothstep(-2.2, -0.1, y_base) * smoothstep(0.28, 0.80, sa) * math.exp(-((x_pt / 2.2) ** 2))
                y_pt = y_pt * (1.0 - lw) + 0.18 * lw

            ring.append(bm.verts.new(t2b(x_pt, y_pt, z_pt)))
        rings.append(ring)

    obj = finalize_grid_mesh(bm, rings, u_vals, v_vals, "Hypopharynx_Vault", mat, inward=True, subsurf_levels=1)

    bm_cut = bmesh.new()
    bm_cut.from_mesh(obj.data)
    to_del = []
    for f in bm_cut.faces:
        cx, cy, cz = b2t(f.calc_center_median())
        # 1. Cut central footprint under Larynx_Sanctuary so Trachea is unobstructed
        in_trachea_footprint = cy < 0.8 and math.hypot(cx / 2.25, (cz + 0.55) / 2.35) < 0.98
        # 2. Cut posterior Horizontal Esophageal Archway at Z > 3.92 (neatly framed inside the smooth UES muscular flange!)
        in_esoph_doorway = cz > 3.92 and cy > 0.10 and math.hypot(cx / 1.85, (cy - 0.96) / 1.45) < 1.0
        if in_trachea_footprint or in_esoph_doorway:
            to_del.append(f)
    if to_del:
        bmesh.ops.delete(bm_cut, geom=to_del, context="FACES")
    bm_cut.to_mesh(obj.data)
    bm_cut.free()
    return obj


def build_larynx_crown_and_trachea(mat) -> bpy.types.Object:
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
            st = math.sin(theta)
            ct = math.cos(theta)
            abs_th = abs(theta) / math.pi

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
                radial_rib = 0.09 * math.sin(theta * 14.0) * smoothstep(0.92, 0.12, abs_th) * math.sin(t_rim * math.pi)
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
                lat_ribs = 0.07 * math.sin(t_vest * 14.0) * smoothstep(0.65, 0.95, abs_th) * (1.0 - math.exp(-(((1.0 - abs_th) / 0.08) ** 2)))
                bowl_pleats = 0.06 * math.sin(theta * 14.0) * (1.0 - abs_th * 0.6)
                x_pt = st * (taper_rx + bowl_pleats)
                z_pt = rim_zc + ct * (taper_rz + bowl_pleats) + median_rib + lat_ribs

            elif idx <= 56:
                t_gl = (idx - 36) / 20.0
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
                # 14 C-rings extending cleanly into the Carina junction at (Y=-12.8, Z=-12.6)
                t_tr = (idx - 56) / float(s_steps - 1 - 56)
                y_pt = -1.18 - t_tr * 11.62  # ends cleanly at Y = -12.80
                tr_zc = -0.62 - t_tr * 11.98  # ends cleanly at Z = -12.60
                blend_d = smoothstep(0.0, 0.10, t_tr)

                ring_wave = math.sin(t_tr * 14.0 * 2.0 * math.pi)
                c_arch_mask = smoothstep(0.55, -0.05, ct) * smoothstep(0.0, 0.04, t_tr)
                ring_inward = (max(0.0, ring_wave) ** 0.85) * 0.26 * c_arch_mask

                # Slight lateral widening at distal trachea (t_tr > 0.82) to meet the bifurcating Carina!
                bifurc_flare = smoothstep(0.82, 1.0, t_tr) * 0.52
                rx_tr = 1.54 + bifurc_flare - ring_inward
                rz_ant = 1.74 - ring_inward

                if ct > 0:
                    flat_ct = ct / (1.0 + blend_d * 0.95 * (ct ** 2))
                    stripes = 0.04 * math.sin(st * 20.0) * blend_d
                    z_local = flat_ct * 1.24 - stripes
                else:
                    z_local = ct * rz_ant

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

        vc_w = math.exp(-(((ty - (-0.86)) / 0.36) ** 2)) * inside_w
        post_w = smoothstep(-2.35, 1.15, tz)
        if vc_w * post_w > 0.004:
            sx = 1.0 if tx >= 0 else -1.0
            dx = sx * 0.36 * vc_w * post_w * smoothstep(0.0, 0.35, abs(tx))
            sk_breath.data[i].co = t2b(tx + dx, ty, tz)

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

        bulge_w = math.exp(-(((ty - (-0.86)) / 0.42) ** 2)) * inside_w
        sk_bulge.data[i].co = t2b(nx, ny + bulge_w * 0.36, nz)

        bx, by, bz = tx, ty, tz
        if vc_w > 0.004:
            sx = 1.0 if tx >= 0 else -1.0
            bx = tx + sx * 0.52 * vc_w * smoothstep(0.0, 0.25, abs(tx))
            by = ty + 0.30 * vc_w
        if epi_w > 0.004:
            bz -= 0.28 * epi_w
            by += 0.18 * epi_w
        sk_blast.data[i].co = t2b(bx, by, bz)


def build_carina_and_main_bronchi(crown_mat) -> bpy.types.Object:
    """
    Seamless Bifurcation below Tracheal Ring #14 (joining at Y=-12.6, Z=-12.4):
      - Sharp anteroposterior knife-edge Carina Ridge at X=0!
      - Right Main Bronchus (+X): Wider caliber (r=1.42) & steeper, more direct descent (~24 deg lateral) — classic aspiration path!
      - Left Main Bronchus (-X): Narrower caliber (r=1.12) & more oblique lateral angle (~44 deg lateral)!
    """
    bm = bmesh.new()
    n_s = 32
    n_a = 48
    u_vals = [j / float(n_a) for j in range(n_a)]
    v_vals = [0.85 + 0.15 * (i / float(n_s - 1)) for i in range(n_s)]  # Maps to tracheal cartilage UV zone of CrownAnatomyAlbedo!

    for branch_sign in [1.0, -1.0]:
        # +1.0 = Right Main Bronchus (wider, steeper!), -1.0 = Left Main Bronchus (narrower, more oblique!)
        is_right = branch_sign > 0
        bm_b = bmesh.new()
        rings = []
        for is_i in range(n_s):
            t = is_i / float(n_s - 1)
            # Clean non-overlapping Carina junction right at distal end of Trachea (Y=-12.75, Z=-12.55)!
            lat_start = 1.06 if is_right else 0.98
            lat_end = 3.25 if is_right else 4.55
            cx = branch_sign * (lat_start + (lat_end - lat_start) * (t ** 1.08))
            cy = -12.75 - (5.60 if is_right else 4.35) * t
            cz = -12.55 - (5.45 if is_right else 4.70) * t

            rx_b = (1.04 + 0.30 * smoothstep(0.0, 0.35, t) - 0.14 * t) if is_right else (0.96 + 0.16 * smoothstep(0.0, 0.35, t) - 0.18 * t)
            ry_b = (1.38 - 0.16 * t) if is_right else (1.24 - 0.20 * t)
            ring_wave = math.sin(t * 7.0 * 2.0 * math.pi)
            ring = []
            for ia in range(n_a):
                theta = -math.pi + 2.0 * math.pi * u_vals[ia]
                st = math.sin(theta)
                ct = math.cos(theta)
                rib = (max(0.0, ring_wave) ** 0.85) * 0.13 * smoothstep(0.65, -0.2, ct)

                wx = cx + st * max(0.25, rx_b - rib)
                wy = cy - ct * max(0.25, ry_b - rib) * 0.52
                wz = cz + ct * max(0.25, ry_b - rib) * 0.88
                ring.append(bm_b.verts.new(t2b(wx, wy, wz)))
            rings.append(ring)

        b_name = "Bronchus_Right" if is_right else "Bronchus_Left"
        b_obj = finalize_grid_mesh(bm_b, rings, u_vals, v_vals, b_name, crown_mat, inward=True, subsurf_levels=1)
        # Double-check inward normals toward branch centerline
        bm_chk = bmesh.new()
        bm_chk.from_mesh(b_obj.data)
        bmesh.ops.recalc_face_normals(bm_chk, faces=bm_chk.faces)
        mid_c = t2b(branch_sign * 1.6, -15.0, -14.8)
        in_votes = 0
        sample_fs = [f for f in bm_chk.faces if (f.calc_center_median() - mid_c).length < 2.2]
        for f in sample_fs:
            if f.normal.dot(mid_c - f.calc_center_median()) > 0:
                in_votes += 1
        if sample_fs and in_votes < len(sample_fs) // 2:
            bmesh.ops.reverse_faces(bm_chk, faces=bm_chk.faces)
        bm_chk.to_mesh(b_obj.data)
        bm_chk.free()

    bm.free()


# ==============================================================================
# 6. OFFLINE BLENDER EEVEE VERIFICATION RENDERS (4 KEY ANATOMICAL SPACES)
# ==============================================================================
def render_verification_shots(toast_obj, larynx_obj):
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720

    world = bpy.data.worlds.new("VerifyWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.04, 0.02, 0.03, 1.0)
    scene.world = world

    cam_data = bpy.data.cameras.new("VerifyCam")
    cam_data.lens = 20
    cam_obj = bpy.data.objects.new("VerifyCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    temps = [cam_obj]

    def add_light(name, loc_t, energy, color, radius=1.5):
        ld = bpy.data.lights.new(name, type="POINT")
        ld.energy = energy
        ld.color = color
        if hasattr(ld, "shadow_soft_size"):
            ld.shadow_soft_size = radius
        lo = bpy.data.objects.new(name, ld)
        lo.location = t2b(*loc_t)
        bpy.context.collection.objects.link(lo)
        temps.append(lo)
        return lo, ld

    def snap(cam_t, look_t, toast_t, out_path):
        cam_obj.location = t2b(*cam_t)
        tgt = t2b(*look_t)
        cam_obj.rotation_euler = (tgt - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
        toast_obj.location = t2b(*toast_t)
        scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)

    # Shot 1: From inside the Horizontal J-Stomach looking straight horizontally through Cardia & Esophagus into Pharynx Hall!
    add_light("OralFrontLight", (0.0, ORAL_OFFSET[1] + 1.0, ORAL_OFFSET[2] + 4.8), 340.0, (1.0, 0.92, 0.86), 1.8)
    add_light("OralRoofLight", (0.0, ORAL_OFFSET[1] + 1.4, ORAL_OFFSET[2] - 1.2), 340.0, (1.0, 0.84, 0.76), 1.5)
    add_light("OralChuteLight", (0.0, 5.4, 1.2), 420.0, (1.0, 0.82, 0.66), 1.4)
    add_light("EsophMidLight", (0.0, 1.1, 8.2), 380.0, (1.0, 0.78, 0.68), 1.5)
    add_light("StomMainWarm", (-0.6, 1.5, 18.5), 680.0, (1.0, 0.82, 0.72), 2.4)
    add_light("StomCardiaBeacon", (0.0, 1.2, 13.0), 420.0, (1.0, 0.88, 0.70), 1.4)
    add_light("LarSky", (0.0, 4.4, -0.4), 760.0, (1.0, 0.88, 0.78), 2.4)
    add_light("LarRim", (0.0, 3.6, -3.2), 420.0, (1.0, 0.76, 0.60), 1.6)
    add_light("LarFg", (0.0, 2.4, 3.0), 260.0, (1.0, 0.86, 0.80), 2.0)
    add_light("TrUpper", (0.0, -3.2, -2.8), 460.0, (0.62, 0.86, 1.0), 0.9)
    add_light("TrDeep", (0.0, -9.5, -9.2), 680.0, (0.48, 0.80, 1.0), 1.3)

    snap((-0.4, 0.65, 20.5), (0.0, 0.55, 4.0), (-0.35, -0.75, 17.5), VERIFY_SHOT_1)

    # Shot 2: From Pharynx Hall looking BACKWARD (+Z) straight down the Horizontal Esophagus into the Stomach!
    snap((0.0, 1.35, 1.85), (0.0, 0.65, 15.0), (0.0, 0.40, 3.65), VERIFY_SHOT_2)

    # Shot 3: From Pharynx Hall looking UP & FORWARD seeing BOTH the Epiglottis/Vocal Cords AND the Ceiling Hole up to the Oral Cavity!
    larynx_obj.data.shape_keys.key_blocks["Breath_Open"].value = 0.25
    snap((0.0, 1.65, 3.55), (0.0, 2.65, -0.35), (-0.30, 0.45, 2.15), VERIFY_SHOT_3)

    # Shot 4: Standard Pharynx Hall Gameplay Sightline confirming our beloved Larynx & Trachea framing!
    snap((0.0, 2.45, 3.75), (0.0, 0.25, -1.65), (-0.30, 0.45, 2.15), VERIFY_SHOT_4)

    # Reset dynamic transforms before GLB export
    toast_obj.location = Vector((0.0, 0.0, 0.0))
    larynx_obj.data.shape_keys.key_blocks["Breath_Open"].value = 0.0
    for tmp in temps:
        bpy.data.objects.remove(tmp, do_unlink=True)


def main():
    clear_scene()
    os.makedirs(os.path.dirname(OUTPUT_GLB), exist_ok=True)

    crown_img, vault_img, stom_img, oral_img, toast_img, nrm_img = generate_all_textures()

    crown_mat = create_textured_mucosa_material("LarynxCrownPBR", crown_img, nrm_img, nrm_repeat=6.0, roughness=0.35, coat=0.45)
    vault_mat = create_textured_mucosa_material("HypopharynxVaultPBR", vault_img, nrm_img, nrm_repeat=5.0, roughness=0.39, coat=0.38)
    stom_mat = create_textured_mucosa_material("StomachRugaePBR", stom_img, nrm_img, nrm_repeat=5.0, roughness=0.34, coat=0.52)
    oral_mat = create_textured_mucosa_material("OralMucosaPBR", oral_img, nrm_img, nrm_repeat=5.0, roughness=0.36, coat=0.48)

    toast_obj = build_little_toast_hero(toast_img, nrm_img)
    build_plate_and_fork()
    build_oral_cavity(oral_mat, oral_img, nrm_img)
    build_esophagus_tunnel(stom_mat)
    build_j_stomach_cavern(stom_mat)
    build_hypopharynx_vault(vault_mat)
    larynx_obj = build_larynx_crown_and_trachea(crown_mat)
    add_crown_shape_keys(larynx_obj)
    build_carina_and_main_bronchi(crown_mat)

    render_verification_shots(toast_obj, larynx_obj)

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
    print("FASTING_JOURNEY_V2_EXPORT_SUCCESS:", OUTPUT_GLB, os.path.getsize(OUTPUT_GLB))


if __name__ == "__main__":
    main()
