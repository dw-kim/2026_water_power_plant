"""
수력발전 설비 GLB 제작 공통 라이브러리 (Blender 5.x, bpy)

좌표: 형상은 three.js 좌표(y 위, +z 하류)로 기술하고 Blender(z 위)로 바꿔 넣는다.
      three (x, y, z) -> blender (x, -z, y). glTF 내보내기(+Y up)가 다시 three 좌표로 돌려 준다.
      그래서 앱의 절차 모델과 같은 숫자를 그대로 쓸 수 있다.

텍스처: numpy로 주기(타일링) 노이즈를 만들어 PNG로 저장한다 (도장면 오렌지 필, 주조면, 체커 플레이트, 적층 철심).
재질: glTF 내보내기가 인식하는 노드 구성만 쓴다
      - Base Color: Image -> Mix(MULTIPLY, 색) -> baseColorTexture × baseColorFactor
      - Roughness/Metallic: Image(ORM) -> Separate Color(G, B) -> Math(MULTIPLY) -> 각 factor
      - Normal: Image -> Normal Map(strength) -> normalTexture.scale
"""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

SCENE = "Hydro Equipment"
ROOT = os.path.dirname(os.path.abspath(__file__))
TEX_DIR = os.path.join(ROOT, "textures")
TEX_N = 512
TILE = 1.5  # 텍스처 한 장이 덮는 길이 (m)


# ───────────────────────── 좌표 · 변환 ─────────────────────────

def b(p):
    """three (x, y, z) -> blender"""
    return (p[0], -p[2], p[1])


def M_t(x=0.0, y=0.0, z=0.0):
    return Matrix.Translation((x, y, z))


def M_rx(a):
    return Matrix.Rotation(a, 4, "X")


def M_ry(a):
    return Matrix.Rotation(a, 4, "Y")


def M_rz(a):
    return Matrix.Rotation(a, 4, "Z")


def M_s(sx, sy=None, sz=None):
    sy = sx if sy is None else sy
    sz = sx if sz is None else sz
    m = Matrix.Identity(4)
    m[0][0], m[1][1], m[2][2] = sx, sy, sz
    return m


def M_euler(x=0.0, y=0.0, z=0.0):
    """three.js Euler('XYZ') 와 같은 회전 행렬"""
    return M_rx(x) @ M_ry(y) @ M_rz(z)


def M_look(pos, direction):
    """로컬 +z 가 direction 을 향하도록 (three Object3D.lookAt 과 같은 효과, 메쉬 기준)"""
    d = Vector(direction).normalized()
    up = Vector((0, 1, 0)) if abs(d.y) < 0.99 else Vector((1, 0, 0))
    x = up.cross(d).normalized()
    y = d.cross(x)
    m = Matrix.Identity(4)
    for i in range(3):
        m[i][0], m[i][1], m[i][2] = x[i], y[i], d[i]
        m[i][3] = pos[i]
    return m


# ───────────────────────── 형상 누적기 ─────────────────────────

class Geo:
    """three 좌표 정점·면 목록. merge 로 변환해 합친다."""

    def __init__(self, v=None, f=None):
        self.v = list(v or [])
        self.f = list(f or [])

    def add(self, verts, faces, m=None):
        off = len(self.v)
        if m is not None:
            verts = [tuple(m @ Vector(p)) for p in verts]
        self.v.extend(tuple(p) for p in verts)
        self.f.extend(tuple(i + off for i in fc) for fc in faces)
        return self

    def merge(self, g, m=None):
        return self.add(g.v, g.f, m)

    def copy(self, m=None):
        return Geo().merge(self, m)

    def radial(self, n, r=0.0, y=0.0, phase=0.0, tweak=None):
        """원주 배치: 로컬 +x 가 반경 바깥을 향한다 (앱의 radialInstances 와 같은 규칙)"""
        out = Geo()
        for k in range(n):
            a = phase + k / n * math.tau
            m = M_t(math.cos(a) * r, y, math.sin(a) * r) @ M_ry(-a)
            if tweak:
                m = m @ tweak(k)
            out.merge(self, m)
        return out


def box(w, h, d, m=None):
    x, y, z = w / 2, h / 2, d / 2
    v = [(-x, -y, -z), (x, -y, -z), (x, y, -z), (-x, y, -z), (-x, -y, z), (x, -y, z), (x, y, z), (-x, y, z)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)]
    return Geo().add(v, f, m)


def lathe(pts, segs=64, phi0=0.0, phi_len=math.tau, m=None):
    """(r, y) 프로필을 y축으로 회전. r≈0 점은 극점 하나로 모은다. 첫 점 == 끝 점이면 닫힌 프로필."""
    full = abs(phi_len - math.tau) < 1e-6
    cols = segs if full else segs + 1
    closed = len(pts) > 2 and abs(pts[0][0] - pts[-1][0]) < 1e-6 and abs(pts[0][1] - pts[-1][1]) < 1e-6
    if closed:
        pts = pts[:-1]
    g = Geo()
    rows = []
    for r, y in pts:
        if r < 1e-5:
            g.v.append((0.0, y, 0.0))
            rows.append([len(g.v) - 1] * cols)
        else:
            row = []
            for j in range(cols):
                a = phi0 + phi_len * j / segs
                g.v.append((r * math.sin(a), y, r * math.cos(a)))
                row.append(len(g.v) - 1)
            rows.append(row)
    spans = len(rows) if closed else len(rows) - 1
    for i in range(spans):
        a, c = rows[i], rows[(i + 1) % len(rows)]
        for j in range(segs):
            j1 = (j + 1) % cols
            q = [a[j], a[j1], c[j1], c[j]]
            q = [q[k] for k in range(4) if k == 0 or q[k] != q[k - 1]]
            if q[-1] == q[0]:
                q = q[:-1]
            if len(set(q)) >= 3:
                g.f.append(tuple(q))
    if m is not None:
        g = g.copy(m)
    return g


def ring(r0, r1, h, segs=64, m=None):
    """두께 있는 원환 (r0~r1, 높이 h, 중심 y=0)"""
    return lathe([(r0, -h / 2), (r1, -h / 2), (r1, h / 2), (r0, h / 2), (r0, -h / 2)], segs, m=m)


def cyl(r, h, segs=32, caps=True, r_top=None, m=None):
    rt = r if r_top is None else r_top
    if caps:
        pts = [(0, -h / 2), (r, -h / 2), (rt, h / 2), (0, h / 2)]
    else:
        pts = [(r, -h / 2), (rt, h / 2)]
    return lathe(pts, segs, m=m)


def tube_cyl(r_out, r_in, h, segs=48, m=None):
    return ring(r_in, r_out, h, segs, m=m)


def torus(R, r, segs=64, rsegs=12, m=None):
    """y축 둘레의 원환 (수평)"""
    pts = []
    for i in range(rsegs + 1):
        a = i / rsegs * math.tau
        pts.append((R + r * math.cos(a), r * math.sin(a)))
    return lathe(pts, segs, m=m)


def frames_along(points):
    """평행 이동 프레임 (접선, 법선, 종법선)"""
    P = [Vector(p) for p in points]
    T = []
    for i in range(len(P)):
        a = P[max(0, i - 1)]
        c = P[min(len(P) - 1, i + 1)]
        T.append((c - a).normalized())
    t0 = T[0]
    up = Vector((0, 1, 0)) if abs(t0.y) < 0.9 else Vector((1, 0, 0))
    N = [t0.cross(up).normalized()]
    for i in range(1, len(P)):
        n = N[-1] - T[i] * N[-1].dot(T[i])
        N.append(n.normalized())
    B = [T[i].cross(N[i]) for i in range(len(P))]
    return P, T, N, B


def tube(points, radius, radial=32, caps=False, m=None):
    """중심선 points 를 따라 반경 radius(i/(n-1)) 원 단면 튜브"""
    P, T, N, B = frames_along(points)
    g = Geo()
    n = len(P)
    for i in range(n):
        r = radius(i / (n - 1)) if callable(radius) else radius
        for j in range(radial):
            a = j / radial * math.tau
            d = N[i] * math.cos(a) + B[i] * math.sin(a)
            g.v.append(tuple(P[i] + d * r))
    for i in range(n - 1):
        for j in range(radial):
            j1 = (j + 1) % radial
            g.f.append((i * radial + j, i * radial + j1, (i + 1) * radial + j1, (i + 1) * radial + j))
    if caps:
        g.f.append(tuple(reversed(range(radial))))
        g.f.append(tuple((n - 1) * radial + j for j in range(radial)))
    if m is not None:
        g = g.copy(m)
    return g


def extrude(shape, depth, m=None):
    """2D 다각형 (x, y) 을 z 방향으로 depth 만큼 (중심 z=0) 돌출"""
    k = len(shape)
    g = Geo()
    for x, y in shape:
        g.v.append((x, y, -depth / 2))
    for x, y in shape:
        g.v.append((x, y, depth / 2))
    g.f.append(tuple(reversed(range(k))))
    g.f.append(tuple(range(k, 2 * k)))
    for i in range(k):
        i1 = (i + 1) % k
        g.f.append((i, i1, k + i1, k + i))
    if m is not None:
        g = g.copy(m)
    return g


def bezier2(p0, p1, p2, n=12):
    return [((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]) for t in (i / n for i in range(1, n + 1))]


def bezier3(p0, p1, p2, p3, n=12):
    out = []
    for i in range(1, n + 1):
        t = i / n
        a, bb, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3
        out.append((a * p0[0] + bb * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + bb * p1[1] + c * p2[1] + d * p3[1]))
    return out


def grid_solid(S, thick):
    """곡면 격자 S[i][j] (Vector) 를 양쪽으로 thick(i, j)/2 씩 두께를 줘 닫힌 솔리드로 만든다"""
    ni, nj = len(S), len(S[0])
    nor = [[None] * nj for _ in range(ni)]
    for i in range(ni):
        for j in range(nj):
            du = S[min(ni - 1, i + 1)][j] - S[max(0, i - 1)][j]
            dv = S[i][min(nj - 1, j + 1)] - S[i][max(0, j - 1)]
            nor[i][j] = du.cross(dv).normalized()
    g = Geo()
    for side in (1, -1):
        for i in range(ni):
            for j in range(nj):
                g.v.append(tuple(S[i][j] + nor[i][j] * (side * thick(i / (ni - 1), j / (nj - 1)) / 2)))
    off = ni * nj
    idx = lambda s, i, j: s * off + i * nj + j
    for i in range(ni - 1):
        for j in range(nj - 1):
            g.f.append((idx(0, i, j), idx(0, i + 1, j), idx(0, i + 1, j + 1), idx(0, i, j + 1)))
            g.f.append((idx(1, i, j), idx(1, i, j + 1), idx(1, i + 1, j + 1), idx(1, i + 1, j)))
    # 테두리 4변 봉합
    for i in range(ni - 1):
        for j in (0, nj - 1):
            q = (idx(0, i, j), idx(1, i, j), idx(1, i + 1, j), idx(0, i + 1, j))
            g.f.append(q if j == 0 else tuple(reversed(q)))
    for j in range(nj - 1):
        for i in (0, ni - 1):
            q = (idx(0, i, j), idx(0, i, j + 1), idx(1, i, j + 1), idx(1, i, j))
            g.f.append(q if i == 0 else tuple(reversed(q)))
    return g


def bolts(n, r, y, head=0.07, length=0.18, hex_=True, phase=0.0, axis_y=True):
    """원주 볼트 머리 (육각) + 와셔"""
    one = cyl(head, length, 6 if hex_ else 12, m=M_t(0, length / 2, 0)).merge(cyl(head * 1.35, 0.025, 16, m=M_t(0, 0.0125, 0)))
    return one.radial(n, r, y, phase)


# ───────────────────────── 텍스처 ─────────────────────────

def _band_noise(n, f_lo, f_hi, seed):
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((n, n))
    F = np.fft.fft2(w)
    fx = np.fft.fftfreq(n) * n
    k = np.sqrt(fx[:, None] ** 2 + fx[None, :] ** 2)
    filt = np.exp(-((k / f_hi) ** 2)) * (1 - np.exp(-((k / max(f_lo, 1e-3)) ** 2)))
    r = np.real(np.fft.ifft2(F * filt))
    r -= r.mean()
    return r / (np.abs(r).max() + 1e-9)


def fbm(n, seed, octaves=((2, 6, 1.0), (6, 24, 0.5), (24, 96, 0.25), (96, 256, 0.12))):
    out = np.zeros((n, n))
    for i, (lo, hi, a) in enumerate(octaves):
        out += a * _band_noise(n, lo, hi, seed + i * 17)
    out -= out.min()
    return out / (out.max() + 1e-9)


def height_to_normal(h, strength):
    du = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dv = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * strength
    nx, ny, nz = -du, -dv, np.ones_like(h)
    l = np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx / l * 0.5 + 0.5, ny / l * 0.5 + 0.5, nz / l * 0.5 + 0.5], -1)


def _save(name, rgb, srgb):
    os.makedirs(TEX_DIR, exist_ok=True)
    path = os.path.join(TEX_DIR, name + ".png")
    n = rgb.shape[0]
    img = bpy.data.images.get(name)
    if img is not None:
        bpy.data.images.remove(img)
    img = bpy.data.images.new(name, n, n, alpha=False)
    rgba = np.concatenate([np.clip(rgb, 0, 1), np.ones((n, n, 1))], -1).astype(np.float32)
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    return img


def build_textures():
    """주기 텍스처 세트 생성. 반환: 이름 -> bpy.types.Image"""
    n = TEX_N
    T = {}
    # 도장면: 오렌지 필(고주파) + 얼룩·마모(저주파)
    peel = _band_noise(n, 60, 140, 11)
    blot = fbm(n, 21)
    scuff = np.clip((fbm(n, 31, ((8, 40, 1.0), (40, 160, 0.6))) - 0.62) * 4, 0, 1)
    alb = 0.9 + 0.1 * blot - 0.12 * scuff
    T["paint_albedo"] = _save("paint_albedo", np.stack([alb] * 3, -1), True)
    rough = np.clip(0.55 + 0.25 * (blot - 0.5) + 0.35 * scuff, 0, 1)
    T["paint_orm"] = _save("paint_orm", np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1), False)
    T["paint_normal"] = _save("paint_normal", height_to_normal(peel * 0.6 + blot * 0.8, 1.2), False)

    # 주조·연마 금속 (러너, 가이드베인): 미세 피팅 + 연마 결
    pit = _band_noise(n, 80, 220, 41)
    streak = _band_noise(n, 2, 40, 43)
    streak = np.repeat(streak[:, :1], n, 1) * 0.5 + _band_noise(n, 4, 30, 47) * 0.5
    cast = fbm(n, 51)
    T["metal_albedo"] = _save("metal_albedo", np.stack([0.85 + 0.15 * cast] * 3, -1), True)
    mr = np.clip(0.5 + 0.35 * (cast - 0.5) + 0.15 * streak, 0, 1)
    T["metal_orm"] = _save("metal_orm", np.stack([np.ones_like(mr), mr, np.ones_like(mr)], -1), False)
    T["metal_normal"] = _save("metal_normal", height_to_normal(pit * 0.5 + streak * 0.3, 1.0), False)

    # 체커 플레이트 (데크, 계단): 대각 다이아몬드 돌기 (타일 1장 = 6×6 무늬)
    yy, xx = np.mgrid[0:n, 0:n] / n * 6
    cell = (np.floor(xx) + np.floor(yy)) % 2
    fx, fy = xx % 1 - 0.5, yy % 1 - 0.5
    ang = np.where(cell > 0, 1, -1)
    u = (fx + ang * fy) / math.sqrt(2)
    v = (fx - ang * fy) / math.sqrt(2)
    lug = np.clip(1 - (np.abs(u) / 0.32) ** 2 - (np.abs(v) / 0.07) ** 2, 0, 1) ** 0.5
    T["checker_normal"] = _save("checker_normal", height_to_normal(lug + 0.1 * cast, 6.0), False)
    cr = np.clip(0.42 + 0.2 * (blot - 0.5) - 0.18 * lug, 0, 1)
    T["checker_orm"] = _save("checker_orm", np.stack([np.ones_like(cr), cr, np.ones_like(cr)], -1), False)

    # 적층 철심 (가로 줄) + 환기 덕트 간격
    rows = np.arange(n)
    lam = 0.75 + 0.25 * ((rows % 4) < 3)
    duct = np.where((rows % 64) < 4, 0.35, 1.0)
    li = (lam * duct)[:, None] * np.ones((1, n)) * (0.92 + 0.08 * cast)
    T["lam_albedo"] = _save("lam_albedo", np.stack([li] * 3, -1), True)
    lh = ((rows % 4) < 3).astype(float)[:, None] * np.ones((1, n)) - (1 - duct)[:, None] * 2
    T["lam_normal"] = _save("lam_normal", height_to_normal(lh * 0.6, 1.0), False)
    return T


# ───────────────────────── 재질 ─────────────────────────

def _img_node(nt, img, x, y):
    n = nt.nodes.new("ShaderNodeTexImage")
    n.image = img
    n.location = (x, y)
    n.interpolation = "Linear"
    return n


def material(name, color, metal, rough, tex=None, kind="paint", normal_strength=1.0, emissive=None, emissive_strength=1.0):
    """kind: paint | metal | checker | lam | plain"""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (300, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    col = tuple(((color >> s) & 255) / 255 for s in (16, 8, 0))
    lin = tuple((c / 12.92) if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in col) + (1.0,)
    sets = {
        "paint": ("paint_albedo", "paint_orm", "paint_normal"),
        "metal": ("metal_albedo", "metal_orm", "metal_normal"),
        "checker": ("paint_albedo", "checker_orm", "checker_normal"),
        "lam": ("lam_albedo", "metal_orm", "lam_normal"),
    }
    if tex is None or kind == "plain":
        bsdf.inputs["Base Color"].default_value = lin
        bsdf.inputs["Metallic"].default_value = metal
        bsdf.inputs["Roughness"].default_value = rough
    else:
        # kind 는 위 이름 또는 (albedo, orm, normal) 텍스처 이름 튜플
        a, o, nm = sets[kind] if isinstance(kind, str) else kind
        ia = _img_node(nt, tex[a], -700, 300)
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.location = (-300, 300)
        mix.inputs["Factor"].default_value = 1.0
        nt.links.new(ia.outputs["Color"], mix.inputs["A"])
        mix.inputs["B"].default_value = lin
        nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
        io = _img_node(nt, tex[o], -900, 0)
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        sep.location = (-600, 0)
        nt.links.new(io.outputs["Color"], sep.inputs["Color"])
        mr = nt.nodes.new("ShaderNodeMath")
        mr.operation = "MULTIPLY"
        mr.location = (-300, 0)
        nt.links.new(sep.outputs["Green"], mr.inputs[0])
        mr.inputs[1].default_value = min(1.0, rough / 0.55)
        nt.links.new(mr.outputs["Value"], bsdf.inputs["Roughness"])
        mm = nt.nodes.new("ShaderNodeMath")
        mm.operation = "MULTIPLY"
        mm.location = (-300, -150)
        nt.links.new(sep.outputs["Blue"], mm.inputs[0])
        mm.inputs[1].default_value = metal
        nt.links.new(mm.outputs["Value"], bsdf.inputs["Metallic"])
        if kind == "paint" or not isinstance(kind, str):
            # 도장면·구조물 ORM 의 B 채널은 0 → metallic 은 상수로
            nt.links.remove(mm.outputs["Value"].links[0])
            bsdf.inputs["Metallic"].default_value = metal
        inn = _img_node(nt, tex[nm], -700, -350)
        nmap = nt.nodes.new("ShaderNodeNormalMap")
        nmap.location = (-300, -350)
        nmap.inputs["Strength"].default_value = normal_strength
        nt.links.new(inn.outputs["Color"], nmap.inputs["Color"])
        nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    if emissive is not None:
        ec = tuple(((emissive >> s) & 255) / 255 for s in (16, 8, 0)) + (1.0,)
        bsdf.inputs["Emission Color"].default_value = ec
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    mat.diffuse_color = lin
    return mat


# ───────────────────────── 씬 · 오브젝트 ─────────────────────────

def scene():
    sc = bpy.data.scenes.get(SCENE)
    if sc is None:
        sc = bpy.data.scenes.new(SCENE)
        sc.unit_settings.system = "METRIC"
    return sc


def asset_root(name):
    """에셋 루트 Empty (기존 것은 하위까지 삭제 후 새로 만든다)"""
    sc = scene()
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        sc.collection.children.link(col)
    for o in list(col.all_objects):
        me = o.data if o.type == "MESH" else None
        bpy.data.objects.remove(o, do_unlink=True)
        if me is not None and me.users == 0:
            bpy.data.meshes.remove(me)
    root = bpy.data.objects.new(name, None)
    root.empty_display_size = 2
    col.objects.link(root)
    return root, col


def _box_uv(me, tile):
    uv = me.uv_layers.new(name="UVMap")
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    li = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get("vertex_index", li)
    pn = np.empty(len(me.polygons) * 3)
    me.polygons.foreach_get("normal", pn)
    pn = np.abs(pn.reshape(-1, 3))
    ls = np.empty(len(me.polygons), dtype=np.int64)
    lt = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get("loop_start", ls)
    me.polygons.foreach_get("loop_total", lt)
    axis = np.argmax(pn, 1)
    loop_axis = np.repeat(axis, lt)
    p = co[li]
    u = np.where(loop_axis == 0, p[:, 1], p[:, 0])
    v = np.where(loop_axis == 2, p[:, 1], p[:, 2])
    data = np.stack([u, v], -1).ravel() / tile
    uv.data.foreach_set("uv", data)


def part(name, geo, mat, parent, cut=None, sharp_deg=32.0, bevel=0.0, tile=TILE, recalc=True):
    """Geo -> 메쉬 오브젝트. cut: 절단 단면색(정수, 앱의 cutMaterial) 또는 None"""
    me = bpy.data.meshes.new(name)
    me.from_pydata([b(p) for p in geo.v], [], geo.f)
    me.validate(clean_customdata=False)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    if recalc:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    thr = math.radians(sharp_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0) > thr:
            e.smooth = False
    bm.to_mesh(me)
    bm.free()
    _box_uv(me, tile)
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    parent.users_collection[0].objects.link(o)
    o.parent = parent
    if cut is not None:
        o["cut"] = int(cut)
    if bevel > 0:
        bv = o.modifiers.new("Bevel", "BEVEL")
        bv.width = bevel
        bv.segments = 2
        bv.limit_method = "ANGLE"
        bv.angle_limit = math.radians(sharp_deg)
        bv.harden_normals = True
        bv.miter_outer = "MITER_ARC"
    return o


def group(name, parent, m=None):
    """하위 노드 (애니메이션 피벗 등). m 은 three 좌표 변환"""
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.5
    parent.users_collection[0].objects.link(e)
    e.parent = parent
    if m is not None:
        # three 공간 변환을 blender 공간으로: C · m · C⁻¹
        C = Matrix(((1, 0, 0, 0), (0, 0, -1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))
        e.matrix_parent_inverse = Matrix.Identity(4)
        e.matrix_basis = C @ m @ C.inverted()
    return e


def stats(root):
    tris = 0
    objs = 0
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        objs += 1
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)  # 베벨 적용 전 기준
    return objs, tris


def export(roots, path, vertex_color="MATERIAL"):
    """roots: 에셋 루트 Empty 목록 → GLB 1개. vertex_color="ACTIVE" 면 활성 색 속성을 COLOR_0 으로 내보낸다"""
    # 주의: temp_override 로 창과 다른 씬의 view_layer 를 넘기면 Blender 5.3 이 depsgraph 평가 중 강제 종료된다.
    #       창의 씬을 실제로 바꿨다가 되돌린다.
    sc = scene()
    win = bpy.context.window
    prev = win.scene
    win.scene = sc
    try:
        vl = win.view_layer
        for o in sc.objects:
            o.select_set(False, view_layer=vl)
        for r in roots:
            r.select_set(True, view_layer=vl)
            for c in r.children_recursive:
                c.select_set(True, view_layer=vl)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        _export_gltf(path, vertex_color)
    finally:
        win.scene = prev
    return os.path.getsize(path)


def _export_gltf(path, vertex_color="MATERIAL"):
    bpy.ops.export_scene.gltf(
        export_vertex_color=vertex_color,
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_image_format="WEBP",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_texcoords=True,
        export_normals=True,
        # 메쉬 압축: three.js 의 MeshoptDecoder(내장) 로 푼다. Draco 처럼 디코더 파일을 따로 올릴 필요가 없다
        export_meshopt_compression_enable=True,
    )


def run(path, **ns):
    """Blender 에서 다른 빌드 스크립트 실행: exec(open(lib).read()); run('plant_assets.py')"""
    p = path if os.path.isabs(path) else os.path.join(ROOT, path)
    g = dict(globals())
    g.update(ns)
    g["__file__"] = p
    exec(compile(open(p, encoding="utf-8").read(), p, "exec"), g)
    return g
