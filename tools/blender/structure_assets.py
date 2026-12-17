"""
지도 구조물 → apps/web/public/models/site_structures.glb

노드 (three 좌표, 단위 m, 각 댐 레이어의 로컬 (u, y, w) = 슬롯 좌표):
  chungju_dam / soyang_dam / paldang_dam                댐 본체 · 마루 · (여수로 피어·공도교)
  chungju_powerhouse / soyang_powerhouse / paldang_powerhouse   발전소 건물 (팔당은 발전소 블록 전체)

기준 형상: ref_structures.json
  앱(개발 서버)이 그리는 절차 모델의 슬롯을 그대로 뽑은 것이다. 위치·치수가 지도·산비탈·수면과 맞물려 있으므로
  덩어리 형상은 이것을 쓰고, 여기서 재질(콘크리트 타설선·블록 이음·사석·아스팔트·외벽 패널)과
  디테일(블록 이음 줄눈, 가로등, 창틀·멀리언, 옥상 설비, 셔터·출입문, 차선)을 더한다.
  정점 색(COLOR_0): 블록마다 다른 콘크리트 색조 + 큰 규모 얼룩 + 아래쪽 물때 → 텍스처 반복이 덜 보인다.

실행 (Blender): hydro_lib 를 불러온 뒤 H.run('structure_assets.py'); build_all(OUT)
"""
import json
import math
import os

REF = os.path.join(ROOT, "ref_structures.json")
OUT = os.path.normpath(os.path.join(ROOT, "..", "..", "apps", "web", "public", "models", "site_structures.glb"))
TEX = build_textures()


# ───────────────────────── 구조물 텍스처 ─────────────────────────

def _voronoi(n, k, seed):
    """주기 경계 보로노이: (F1, F2, 가장 가까운 점 번호)"""
    rng = np.random.default_rng(seed)
    pts = rng.random((k, 2)) * n
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    f1 = np.full((n, n), 1e9, np.float32)
    f2 = np.full((n, n), 1e9, np.float32)
    idx = np.zeros((n, n), np.int32)
    for i, (px, py) in enumerate(pts):
        dx = np.abs(xx - px)
        dx = np.minimum(dx, n - dx)
        dy = np.abs(yy - py)
        dy = np.minimum(dy, n - dy)
        d = np.sqrt(dx * dx + dy * dy)
        closer = d < f1
        f2 = np.where(closer, f1, np.minimum(f2, d))
        idx = np.where(closer, i, idx)
        f1 = np.where(closer, d, f1)
    return f1, f2, idx


def build_structure_textures():
    T = {}
    # 콘크리트 (타일 15m): 타설선 1.5m · 거푸집 이음 3m · 블록 이음(가장자리) · 타설선 아래 흘러내린 얼룩
    n = 1024
    rows = np.arange(n)[:, None]
    cols = np.arange(n)[None, :]
    mott = fbm(n, 101)
    pit = _band_noise(n, 120, 400, 103)
    lift = np.zeros((n, n))
    for k in range(10):
        r = round(k * n / 10)
        lift += np.exp(-(((rows - r + n / 2) % n - n / 2) ** 2) / 2.0)
    form = np.zeros((n, n))
    for k in range(5):
        c = round(k * n / 5)
        form += np.exp(-(((cols - c + n / 2) % n - n / 2) ** 2) / 1.5)
    joint = np.exp(-(((cols + n / 2) % n - n / 2) ** 2) / 6.0)
    col_noise = _band_noise(n, 6, 90, 105)[:1, :]  # 열마다 다른 얼룩 세기
    drip_len = (rows % (n / 10)) / (n / 10)  # 타설선에서 아래로 떨어진 거리 (0~1)
    drip = np.clip(col_noise * 2.2 - 0.6, 0, 1) * np.exp(-drip_len * 3.0)
    alb = 0.86 + 0.16 * (mott - 0.5) - 0.20 * drip - 0.16 * lift - 0.06 * form - 0.35 * joint + 0.03 * pit
    T["conc_albedo"] = _save("conc_albedo", np.stack([alb, alb * 0.985, alb * 0.955], -1), True)
    h = -1.0 * lift - 0.35 * form - 1.6 * joint + 0.25 * pit + 0.4 * mott
    T["conc_normal"] = _save("conc_normal", height_to_normal(h, 2.0), False)
    rough = np.clip(0.88 + 0.08 * (mott - 0.5) - 0.06 * drip, 0, 1)
    T["conc_orm"] = _save("conc_orm", np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1), False)

    # 사석 (타일 8m): 보로노이 돌덩이, 돌마다 다른 색, 틈은 어둡게
    f1, f2, idx = _voronoi(n, 72, 201)
    edge = np.clip((f2 - f1) / 9.0, 0, 1)
    rng = np.random.default_rng(203)
    tint = rng.random(72)[idx]
    warm = rng.random(72)[idx]
    grain = fbm(n, 207, ((20, 80, 1.0), (80, 300, 0.6)))
    stone = edge ** 0.45
    base = (0.50 + 0.28 * tint + 0.10 * (grain - 0.5)) * (0.35 + 0.65 * stone)
    T["rock_albedo"] = _save("rock_albedo", np.stack([base * (1.0 + 0.06 * warm), base * (0.97 + 0.03 * warm), base * 0.9], -1), True)
    hh = stone * (0.8 + 0.4 * tint) + 0.15 * grain
    T["rock_normal"] = _save("rock_normal", height_to_normal(hh, 7.0), False)
    rr = np.clip(0.92 - 0.1 * stone * tint, 0, 1)
    T["rock_orm"] = _save("rock_orm", np.stack([0.6 + 0.4 * stone, rr, np.zeros_like(rr)], -1), False)

    # 아스팔트 (타일 4m)
    m = 512
    agg = _band_noise(m, 90, 250, 301)
    blot = fbm(m, 303)
    a = 0.85 + 0.1 * (blot - 0.5) + 0.12 * np.clip(agg, 0, 1)
    T["asph_albedo"] = _save("asph_albedo", np.stack([a] * 3, -1), True)
    T["asph_normal"] = _save("asph_normal", height_to_normal(agg * 0.6, 1.5), False)
    ar = np.clip(0.85 + 0.1 * blot, 0, 1)
    T["asph_orm"] = _save("asph_orm", np.stack([np.ones_like(ar), ar, np.zeros_like(ar)], -1), False)

    # 외벽 (타일 6m): 도장 콘크리트 패널 — 가로 줄눈 1.5m, 세로 줄눈 3m, 위에서 흘러내린 옅은 빗물 자국
    rows = np.arange(m)[:, None]
    cols = np.arange(m)[None, :]
    hj = sum(np.exp(-(((rows - round(k * m / 4) + m / 2) % m - m / 2) ** 2) / 1.2) for k in range(4))
    vj = sum(np.exp(-(((cols - round(k * m / 2) + m / 2) % m - m / 2) ** 2) / 1.2) for k in range(2))
    rain = np.clip(_band_noise(m, 4, 60, 305)[:1, :] * 2 - 0.5, 0, 1) * np.exp(-((rows % (m / 4)) / (m / 4)) * 2.5)
    wb = fbm(m, 307)
    fa = 0.95 + 0.05 * (wb - 0.5) - 0.10 * rain - 0.25 * np.clip(hj + vj, 0, 1)
    T["facade_albedo"] = _save("facade_albedo", np.stack([fa] * 3, -1), True)
    T["facade_normal"] = _save("facade_normal", height_to_normal(-np.clip(hj + vj, 0, 1) + 0.15 * wb, 2.5), False)
    fr = np.clip(0.62 + 0.12 * (wb - 0.5) + 0.1 * rain, 0, 1)
    T["facade_orm"] = _save("facade_orm", np.stack([np.ones_like(fr), fr, np.zeros_like(fr)], -1), False)
    return T


TEX.update(build_structure_textures())
CONC = ("conc_albedo", "conc_orm", "conc_normal")
ROCK = ("rock_albedo", "rock_orm", "rock_normal")
ASPH = ("asph_albedo", "asph_orm", "asph_normal")
FACADE = ("facade_albedo", "facade_orm", "facade_normal")


def S(name, color, metal, rough, kind, nstr=1.0, emissive=None, em=1.0):
    return material("ST_" + name, color, metal, rough, TEX, kind, nstr, emissive, em)


# 재질 키 → (재질, 텍스처 타일 m, 베벨 m, 정점 색 종류)
MAT = {
    "concrete": S("concrete", 0xC4BFB3, 0, 0.9, CONC, 1.2),
    "concreteLight": S("concrete_light", 0xDAD6CC, 0, 0.88, CONC, 1.0),
    "concreteDark": S("concrete_dark", 0x9A958A, 0, 0.92, CONC, 1.2),
    "joint": S("joint", 0x4A4740, 0, 0.95, "plain"),
    "rock": S("bedrock", 0x7A7466, 0, 0.95, ROCK, 1.4),
    "riprap": S("riprap", 0xB2AA9A, 0, 0.95, ROCK, 1.6),
    "asphalt": S("asphalt", 0x45484D, 0, 0.88, ASPH, 0.8),
    "paintWhite": S("road_line_white", 0xE8E8E2, 0, 0.6, "plain"),
    "paintYellow": S("road_line_yellow", 0xE0B020, 0, 0.6, "plain"),
    "facade": S("facade", 0xF2F1EC, 0, 0.6, FACADE, 0.8),
    "facadeShade": S("facade_shade", 0xDDDCD5, 0, 0.62, FACADE, 0.8),
    "glass": S("glass", 0x223A52, 0.5, 0.08, "plain", emissive=0x0B2440, em=0.35),
    "alu": S("aluminium", 0xB9BEC4, 0.85, 0.35, "metal", 0.4),
    "steel": S("galvanized", 0xA4ACB3, 0.85, 0.42, "metal", 0.5),
    "steelDark": S("steel_dark", 0x434B54, 0.3, 0.5, "paint", 0.6),
    "shutter": S("shutter", 0xA9AEB2, 0.6, 0.45, "metal", 0.6),
    "door": S("door", 0x5B6670, 0.2, 0.5, "paint", 0.5),
    "lamp": S("lamp_lens", 0xFFF4D6, 0, 0.3, "plain", emissive=0xFFE8B0, em=0.6),
    "hvac": S("hvac", 0xC9CCCB, 0.3, 0.5, "paint", 0.6),
    "roofGreen": S("roof_green", 0x5C9A84, 0, 0.65, "paint", 0.5),
    "roofGreenSY": S("roof_green_sy", 0x6FBF7A, 0, 0.65, "paint", 0.5),
    "roofTeal": S("roof_teal", 0x3AA596, 0, 0.65, "paint", 0.5),
    "roofBlue": S("roof_blue", 0x5B8FC4, 0, 0.65, "paint", 0.5),
    "roofRed": S("roof_red", 0x9A3A2E, 0, 0.7, "paint", 0.5),
    "blue": S("blue_band", 0x2F6FB8, 0, 0.5, "paint", 0.5),
    "dark": S("opening", 0x1B1F24, 0, 0.9, "plain"),
    "arch": S("arch_white", 0xE9ECEF, 0.2, 0.42, "paint", 0.4),
    "gateArm": S("trunnion", 0x3F474F, 0.25, 0.5, "paint", 0.6),
    "pad": S("yard", 0xA9AAA2, 0, 0.93, CONC, 0.8),
}
TILE_OF = {"riprap": 8.0, "rock": 12.0, "asphalt": 4.0, "facade": 6.0, "facadeShade": 6.0}
CONC_KEYS = {"concrete", "concreteLight", "concreteDark", "pad"}


def ref_key(site, key):
    """앱 재질 이름 → 여기 재질 키"""
    return {
        "face": "concrete",
        "pier": "concrete",
        "road": "asphalt",
        "white": "facade",
        "whiteShade": "facadeShade",
        "window": "glass",
        "rockDown": "riprap",
        "rockUp": "riprap",
        "roofGreen": "roofGreenSY" if site == "soyang" else "roofGreen",
    }.get(key, key)


# ───────────────────────── 기준 형상 읽기 ─────────────────────────

class Piece:
    """앱 메쉬 한 개 (인스턴스 하나): three 좌표 정점, 삼각형, 경계 상자"""

    def __init__(self, key, verts, tris):
        self.key = key
        self.v = verts
        self.f = tris
        a = np.array(verts)
        self.lo = a.min(0)
        self.hi = a.max(0)

    @property
    def size(self):
        return self.hi - self.lo

    @property
    def center(self):
        return (self.lo + self.hi) / 2


def load_pieces(site, part_name):
    data = json.load(open(REF, encoding="utf-8"))[site][part_name]
    out = []
    for m in data:
        p = np.array(m["pos"], dtype=np.float64).reshape(-1, 3)
        idx = m["idx"]
        tris = [tuple(idx[i:i + 3]) for i in range(0, len(idx), 3)] if idx else [(i, i + 1, i + 2) for i in range(0, len(p), 3)]
        for e in m["mats"]:
            M4 = np.array(e, dtype=np.float64).reshape(4, 4).T  # three 는 열 우선
            q = p @ M4[:3, :3].T + M4[:3, 3]
            out.append(Piece(ref_key(site, m["mat"]), [tuple(x) for x in q], tris))
    return out


# ───────────────────────── 정점 색 (블록 색조 · 얼룩 · 물때) ─────────────────────────

def _hash(i):
    x = math.sin(i * 127.1 + 311.7) * 43758.5453
    return x - math.floor(x)


def _vnoise(p, scale):
    """3D 값 노이즈 (0~1), p 는 three 좌표"""
    x, y, z = p[0] / scale, p[1] / scale, p[2] / scale
    xi, yi, zi = math.floor(x), math.floor(y), math.floor(z)
    fx, fy, fz = x - xi, y - yi, z - zi
    sx, sy, sz = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy), fz * fz * (3 - 2 * fz)

    def h(a, b, c):
        return _hash(a * 157 + b * 113 + c * 37)

    def lerp(a, b, t):
        return a + (b - a) * t

    return lerp(
        lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), sx), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), sx), sy),
        lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), sx), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), sx), sy),
        sz,
    )


def tint_concrete(o, block=15.0, wet_y=6.0, wet_len=10.0):
    """블록(u 방향 block m)마다 다른 색조 + 큰 얼룩 + 바닥 쪽 물때 (CORNER 색 속성)"""
    me = o.data
    attr = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    cols = []
    for poly in me.polygons:
        c = poly.center  # blender 좌표
        u = c.x
        blk = 0.94 + 0.08 * _hash(math.floor(u / block) + 17)
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index].co
            p = (v.x, v.z, -v.y)  # three
            big = 0.9 + 0.16 * _vnoise(p, 38.0) + 0.05 * _vnoise(p, 9.0)
            wet = 1.0 - 0.32 * max(0.0, min(1.0, (wet_y + wet_len - p[1]) / wet_len))
            k = max(0.45, min(1.1, blk * big * wet))
            cols.extend((k, k * 0.99, k * 0.97, 1.0))
    attr.data.foreach_set("color", cols)


def tint_plain(o, amount=0.08, scale=20.0):
    """건물 외벽: 약한 큰 얼룩만"""
    me = o.data
    attr = me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    me.color_attributes.active_color = attr
    cols = []
    for li in range(len(me.loops)):
        v = me.vertices[me.loops[li].vertex_index].co
        k = 1.0 - amount * _vnoise((v.x, v.z, -v.y), scale)
        cols.extend((k, k, k, 1.0))
    attr.data.foreach_set("color", cols)


# ───────────────────────── 디테일 생성기 ─────────────────────────

def beam(a, b, w, h=None):
    """a→b 를 잇는 각재 (단면 w×h, three 좌표)"""
    a, b = Vector(a), Vector(b)
    d = b - a
    h = w if h is None else h
    return box(w, h, d.length, M_look((a + b) / 2, d))


def is_lamp_pole(p):
    s = p.size
    return p.key == "steel" and s[1] > 5 and s[0] < 0.6 and s[2] < 0.6


def is_lamp_head(p):
    s = sorted(p.size)
    return p.key == "facade" and s[0] < 0.4 and 0.4 < s[1] < 0.7 and 1.4 < s[2] < 2.0


def lamp(base, height, toward):
    """가로등: 테이퍼 기둥 + 곡선 암 + 등기구. toward = 암 방향 (three, 수평 단위벡터)"""
    x, y, z = base
    g = {"steel": Geo(), "lamp": Geo(), "concrete": Geo()}
    g["concrete"].merge(cyl(0.32, 0.5, 12, m=M_t(x, y + 0.25, z)))
    g["steel"].merge(cyl(0.13, height - 0.5, 12, r_top=0.08, m=M_t(x, y + 0.5 + (height - 0.5) / 2, z)))
    dx, dz = toward
    pts = []
    for k in range(9):
        t = k / 8
        pts.append((x + dx * 1.6 * t, y + height - 0.6 + 0.6 * math.sin(t * math.pi / 2), z + dz * 1.6 * t))
    g["steel"].merge(tube(pts, 0.055, radial=8, caps=True))
    hx, hy, hz = x + dx * 1.75, y + height + 0.02, z + dz * 1.75
    ang = math.atan2(dx, dz)
    g["steel"].merge(box(0.42, 0.14, 0.75, M_t(hx, hy, hz) @ M_ry(ang)))
    g["lamp"].merge(box(0.34, 0.03, 0.6, M_t(hx, hy - 0.08, hz) @ M_ry(ang)))
    return g


def window_frame(p, outward):
    """창 박스 p 의 바깥면에 알루미늄 테두리 · 멀리언 · 트랜섬"""
    s = p.size
    c = p.center
    thin = int(np.argmin(s))
    g = Geo()
    if thin == 1:
        return g
    along = 0 if thin == 2 else 2  # 수평 방향 축
    wlen, hgt = s[along], s[1]
    face = c.copy()
    face[thin] += outward * (s[thin] / 2 + 0.03)
    fw = 0.09

    def bar(du, dy, lu, ly):
        size = [0, 0, 0]
        size[along], size[1], size[thin] = lu, ly, 0.1
        m = [face[0], face[1] + dy, face[2]]
        m[along] += du
        return box(size[0], size[1], size[2], M_t(*m))

    g.merge(bar(0, hgt / 2 - fw / 2, wlen, fw))
    g.merge(bar(0, -hgt / 2 + fw / 2, wlen, fw))
    g.merge(bar(-wlen / 2 + fw / 2, 0, fw, hgt))
    g.merge(bar(wlen / 2 - fw / 2, 0, fw, hgt))
    nm = max(0, round(wlen / 1.3) - 1)
    for k in range(nm):
        g.merge(bar(-wlen / 2 + wlen * (k + 1) / (nm + 1), 0, 0.06, hgt))
    nt = max(0, round(hgt / 1.6) - 1)
    for k in range(nt):
        g.merge(bar(0, -hgt / 2 + hgt * (k + 1) / (nt + 1), wlen, 0.06))
    # 창턱
    sill = [0, 0, 0]
    sill[along], sill[1], sill[thin] = wlen + 0.2, 0.08, 0.22
    m = list(face)
    m[1] -= hgt / 2 + 0.04
    g.merge(box(sill[0], sill[1], sill[2], M_t(*m)))
    return g


def owner_box(p, walls):
    """창 p 가 붙은 외벽 상자 (가장 가까운 것)"""
    best, bd = None, 1e9
    for w in walls:
        d = np.linalg.norm(np.maximum(0, np.maximum(w.lo - p.center, p.center - w.hi)))
        if d < bd:
            best, bd = w, d
    return best


def roof_kit(p, seed):
    """지붕 슬래브 위: 공조 실외기 · 배기팬 · 점검 해치 · 피뢰침"""
    g = {"hvac": Geo(), "steel": Geo(), "steelDark": Geo()}
    s, c = p.size, p.center
    top = p.hi[1]
    area = s[0] * s[2]
    if area < 250:
        return g
    rnd = np.random.default_rng(seed)
    nx = max(1, int(s[0] // 14))
    nz = max(1, int(s[2] // 12))
    for i in range(nx):
        for j in range(nz):
            if rnd.random() < 0.45:
                continue
            x = p.lo[0] + (i + 0.5) * s[0] / nx + rnd.uniform(-2, 2)
            z = p.lo[2] + (j + 0.5) * s[2] / nz + rnd.uniform(-1.5, 1.5)
            kind = rnd.random()
            if kind < 0.6:  # 실외기 (팬 2개)
                g["hvac"].merge(box(3.2, 1.6, 1.4, M_t(x, top + 0.95, z)))
                g["steelDark"].merge(box(3.4, 0.15, 1.6, M_t(x, top + 0.08, z)))
                for k in (-0.75, 0.75):
                    g["steelDark"].merge(cyl(0.5, 0.06, 16, m=M_t(x + k, top + 1.78, z)))
            else:  # 배기팬
                g["hvac"].merge(cyl(0.55, 0.9, 16, m=M_t(x, top + 0.45, z)))
                g["steelDark"].merge(cyl(0.7, 0.12, 16, m=M_t(x, top + 0.96, z)))
    # 점검 해치 · 피뢰침
    g["hvac"].merge(box(1.4, 0.5, 1.4, M_t(p.lo[0] + 3, top + 0.25, c[2])))
    for x in (p.lo[0] + 1, p.hi[0] - 1):
        g["steel"].merge(cyl(0.04, 2.2, 6, m=M_t(x, top + 1.1, p.lo[2] + 1)))
    return g


def doors(wall, side, ground, shutters, people):
    """외벽 상자의 한쪽 면(side: '-z' | '+z' | '-x' | '+x')에 셔터·출입문 (위치는 면을 따라 0~1 비율)"""
    g = {"shutter": Geo(), "door": Geo(), "steelDark": Geo(), "concreteLight": Geo()}
    ax = 2 if side[1] == "z" else 0
    al = 0 if ax == 2 else 2
    sgn = 1 if side[0] == "+" else -1
    facev = wall.hi[ax] if sgn > 0 else wall.lo[ax]

    def at(t, dy, dn):
        p = [0.0, ground + dy, 0.0]
        p[al] = wall.lo[al] + (wall.hi[al] - wall.lo[al]) * t
        p[ax] = facev + sgn * dn
        return p

    def sized(lu, ly, ln):
        s = [0.0, ly, 0.0]
        s[al], s[ax] = lu, ln
        return s

    for t in shutters:
        w, h = 6.0, 6.5
        g["steelDark"].merge(box(*sized(w + 0.6, 0.35, 0.3), M_t(*at(t, h + 0.17, 0.1))))
        for k in (-1, 1):
            q = at(t, h / 2, 0.1)
            q[al] += k * (w / 2 + 0.15)
            g["steelDark"].merge(box(*sized(0.3, h, 0.3), M_t(*q)))
        nsl = 22
        for k in range(nsl):
            g["shutter"].merge(box(*sized(w, h / nsl * 0.82, 0.08), M_t(*at(t, h * (k + 0.5) / nsl, 0.06))))
        g["steelDark"].merge(box(*sized(w + 0.4, 0.8, 0.9), M_t(*at(t, h + 0.75, 0.45))))  # 셔터 박스
        g["concreteLight"].merge(box(*sized(w + 1.5, 0.15, 3.0), M_t(*at(t, 0.07, 1.5))))  # 앞 경사로
    for t in people:
        g["door"].merge(box(*sized(1.0, 2.2, 0.08), M_t(*at(t, 1.1, 0.05))))
        g["steelDark"].merge(box(*sized(1.25, 0.1, 0.12), M_t(*at(t, 2.25, 0.06))))
        g["concreteLight"].merge(box(*sized(2.0, 0.15, 1.2), M_t(*at(t, 2.75, 0.6))))  # 캐노피
        g["concreteLight"].merge(box(*sized(2.2, 0.15, 1.6), M_t(*at(t, 0.07, 0.8))))  # 디딤판
    return g


def road_marks(p):
    """도로 상판 위 중앙 황색 점선 + 양쪽 백색 실선 (u 방향 도로)"""
    g = {"paintYellow": Geo(), "paintWhite": Geo()}
    s = p.size
    if s[0] < 20:
        return g
    y = p.hi[1] + 0.02
    zc = p.center[2]
    u = p.lo[0] + 2
    while u + 3 < p.hi[0] - 2:
        g["paintYellow"].merge(box(3.0, 0.03, 0.15, M_t(u + 1.5, y, zc)))
        u += 8
    for k in (-1, 1):
        g["paintWhite"].merge(box(s[0] - 2, 0.03, 0.15, M_t(p.center[0], y, zc + k * (s[2] / 2 - 0.5))))
    return g


def face_joints(p):
    """충주 하류면 판(블록 1개)의 u0 쪽 가장자리를 따라 블록 이음 줄눈 띠"""
    a = np.array(p.v)
    u0 = p.lo[0]
    e = a[np.abs(a[:, 0] - u0) < 0.05]
    if len(e) < 2:
        return Geo()
    lo = e[np.argmin(e[:, 1])]
    hi = e[np.argmax(e[:, 1])]
    d = Vector(hi - lo)
    n = Vector((0, d.z, -d.y)).normalized()  # 판 바깥(하류·위)쪽
    if n.y < 0:
        n = -n
    a3, b3 = Vector(lo) + n * 0.05, Vector(hi) + n * 0.05
    return beam(a3, b3, 0.35, 0.12)


# ───────────────────────── 조립 ─────────────────────────

class Bucket:
    def __init__(self):
        self.items = {}

    def add(self, key, geo, bevel=0.0):
        if geo is None or not geo.v:
            return
        self.items.setdefault((key, bevel), Geo()).merge(geo)

    def add_all(self, d, bevel=0.0):
        for k, g in d.items():
            self.add(k, g, bevel)

    def build(self, root, block=15.0, wet_y=6.0):
        for i, ((key, bevel), g) in enumerate(sorted(self.items.items(), key=lambda kv: kv[0][0])):
            o = part(f"{root.name}_{key}_{i}", g, MAT[key], root, bevel=bevel, sharp_deg=30.0, tile=TILE_OF.get(key, 15.0 if key in CONC_KEYS else 3.0))
            if key in CONC_KEYS or key == "riprap" or key == "rock":
                tint_concrete(o, block, wet_y)
            elif key in ("facade", "facadeShade"):
                tint_plain(o)


def piece_geo(p):
    return Geo(p.v, p.f)


def assemble(site, part_name, opts):
    root, _ = asset_root(f"{site}_{part_name}")
    pieces = load_pieces(site, part_name)
    B = Bucket()
    walls = [p for p in pieces if p.key in ("facade", "facadeShade")]
    bldg_bevel = 0.06
    for i, p in enumerate(pieces):
        if is_lamp_pole(p):
            toward = opts.get("lamp_toward", (0.0, -1.0))
            B.add_all(lamp((p.center[0], p.lo[1], p.center[2]), p.size[1], toward))
            continue
        if is_lamp_head(p):
            continue
        k = p.key
        if k == "glass":
            B.add("glass", piece_geo(p))
            w = owner_box(p, walls)
            thin = int(np.argmin(p.size))
            out = 1.0 if w is None or p.center[thin] >= w.center[thin] else -1.0
            B.add("alu", window_frame(p, out))
            continue
        if k in ("facade", "facadeShade") or k.startswith("roof"):
            B.add(k, piece_geo(p), bldg_bevel)
            if k.startswith("roof") and opts.get("roof_kit", True):
                B.add_all(roof_kit(p, i), 0.0)
            continue
        if k == "asphalt":
            B.add(k, piece_geo(p))
            B.add_all(road_marks(p))
            continue
        if site == "chungju" and part_name == "dam" and p.key == "concrete" and opts.get("face_plates") and len(p.v) == 4:
            B.add("concrete", piece_geo(p))
            B.add("joint", face_joints(p))
            continue
        B.add(k, piece_geo(p))
    for extra in opts.get("extras", []):
        B.add_all(extra(pieces))
    B.build(root, opts.get("block", 15.0), opts.get("wet_y", 6.0))
    return root


# ───────────────────────── 댐별 추가 ─────────────────────────

def soyang_roads(pieces):
    """소양강댐 하류 사면 지그재그 관리도로 (앱 텍스처에 그려지던 노선): 사면 위 띠 + 연석"""
    H, HW, slope = 123.0, 6.0, 2.3
    rd = [p for p in pieces if p.key == "riprap"]
    e0 = min(p.lo[0] for p in rd)
    e1 = max(p.hi[0] for p in rd)
    va, vb = -60.0, 110.0
    edgeL = lambda y: va - (va - e0) * max(0.0, y / H) ** 1.25
    edgeR = lambda y: vb + (e1 - vb) * max(0.0, y / H) ** 1.25
    IN = 14.0
    pts = [(edgeL(113) + IN, 119), (edgeR(87) - IN, 93), (edgeL(60) + IN, 66), (edgeR(37) - IN, 43), (edgeL(15) + IN, 21), (70.0, 4.0)]
    wface = lambda y: HW + slope * (H - y)
    n = Vector((0, 1.0, 1.0 / slope)).normalized()  # 사면 법선 (위·하류)
    g = {"asphalt": Geo(), "concreteLight": Geo()}
    for (u0, y0), (u1, y1) in zip(pts, pts[1:]):
        a = Vector((u0, y0, wface(y0))) + n * 0.35
        b = Vector((u1, y1, wface(y1))) + n * 0.35
        d = (b - a)
        L = d.length
        dn = d.normalized()
        side = n.cross(dn).normalized()  # 사면 안에서 도로 폭 방향
        m = Matrix.Identity(4)
        for i in range(3):
            m[i][0], m[i][1], m[i][2], m[i][3] = side[i], n[i], dn[i], ((a + b) / 2)[i]
        g["asphalt"].merge(box(6.0, 0.4, L + 6.0, m))
        for k in (-1, 1):
            g["concreteLight"].merge(box(0.4, 0.8, L + 6.0, m @ M_t(k * 3.2, 0.3, 0)))
    return g


SITES = {
    "chungju": {
        "dam": {"lamp_toward": (0.0, -1.0), "face_plates": True, "block": 10.0, "wet_y": 4.0},
        "powerhouse": {"doors": ("-z", 22.0, [0.22, 0.48], [0.08, 0.35, 0.62, 0.9])},
    },
    "soyang": {
        "dam": {"lamp_toward": (0.0, -1.0), "extras": [soyang_roads], "block": 30.0, "wet_y": 2.0},
        "powerhouse": {"doors": ("-z", 12.0, [0.3, 0.62], [0.1, 0.45, 0.85])},
    },
    "paldang": {
        "dam": {"lamp_toward": (0.0, -1.0), "block": 25.0, "wet_y": 12.0},
        "powerhouse": {"block": 13.5, "wet_y": 10.0},
    },
}


def add_doors(root_name, pieces_site, spec):
    """주 건물(가장 큰 외벽 상자)에 셔터·출입문"""
    side, ground, sh, pe = spec
    walls = [p for p in pieces_site if p.key == "facade"]
    main = max(walls, key=lambda p: p.size[0] * p.size[1] * p.size[2])
    return doors(main, side, ground, sh, pe)


def build_all(out_path=OUT):
    roots = []
    info = {}
    for site, parts in SITES.items():
        for part_name, opts in parts.items():
            opts = dict(opts)
            if "doors" in opts:
                spec = opts.pop("doors")
                opts.setdefault("extras", []).append(lambda pcs, spec=spec: add_doors(None, pcs, spec))
            r = assemble(site, part_name, opts)
            roots.append(r)
            info[r.name] = stats(r)
    size = export(roots, out_path, vertex_color="ACTIVE")
    return info, size
