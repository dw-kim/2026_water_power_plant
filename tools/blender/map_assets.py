"""
지도·외부 설비 → apps/web/public/models/site_equipment.glb

노드 (three 좌표, 단위 m):
  gate_chungju / gate_soyang   레디얼 게이트. 원점 = 트러니언 축, 폭 방향 x, 스킨 플레이트는 (y, z) = R(sin a, cos a)
  gate_paldang                 테인터 게이트 (같은 규칙, 팔당 LAYOUT 의 반경·각도)
  transmission_tower           154kV 격자 철탑 (높이 48m, 원점 = 기초 중심)
  transformer                  주변압기 (본체 8×7×6m, 방열기는 −z 쪽, 원점 = 바닥 중심)
  gantry_crane                 갠트리 크레인 (경간 10m, 높이 13m, 레일 방향 x, 원점 = 레일면 중심)

실행 (Blender): hydro_lib 를 불러온 뒤 H.run('map_assets.py')
"""
import math
import os

TEX = build_textures()


def P(name, color, metal, rough, kind="paint", nstr=1.0):
    return material("HY_" + name, color, metal, rough, TEX, kind, nstr)


MAT = {
    "gateCJ": P("gate_chungju", 0x5A6B78, 0.15, 0.45, "paint", 0.6),
    "gateSY": P("gate_soyang", 0x2F8F8A, 0.15, 0.42, "paint", 0.6),
    "gatePD": P("gate_paldang", 0x55606A, 0.15, 0.48, "paint", 0.6),
    "arm": P("gate_arm", 0x3F474F, 0.2, 0.5, "paint", 0.6),
    "machined": P("machined", 0xD8DCE1, 1.0, 0.18, "metal", 0.25),
    "rubber": material("HY_rubber", 0x1D2126, 0.0, 0.75, kind="plain"),
    "galv": P("galvanized", 0xA4ACB3, 0.85, 0.42, "metal", 0.5),
    "trafo": P("trafo", 0x7C8A74, 0.1, 0.5, "paint", 0.6),
    "trafoDark": P("trafo_dark", 0x4E5A4A, 0.1, 0.55, "paint", 0.6),
    "porcelain": material("HY_porcelain", 0x6B3A2A, 0.0, 0.25, kind="plain"),
    "steelDark": P("steel_dark", 0x46525E, 0.25, 0.5, "paint", 0.6),
    "yellow": P("yellow", 0xF2B705, 0.05, 0.45, "paint", 0.6),
    "concrete": P("concrete_pad", 0xA8A397, 0.0, 0.9, "paint", 1.5),
    "glass": material("HY_glass", 0x2A3A48, 0.6, 0.1, kind="plain"),
}


class Bucket:
    def __init__(self, root):
        self.root = root
        self.items = {}

    def add(self, mat, geo, bevel=0.0, sharp=32.0):
        self.items.setdefault((mat, bevel, sharp), Geo()).merge(geo)

    def build(self):
        for i, ((mat, bevel, sharp), g) in enumerate(self.items.items()):
            part(f"{self.root.name}_{mat}_{i}", g, MAT[mat], self.root, bevel=bevel, sharp_deg=sharp, tile=3.0)
        self.items = {}


def beam(a, b, w, h=None, m_extra=None):
    """a→b 를 잇는 각재 (단면 w×h)"""
    a, b = Vector(a), Vector(b)
    d = b - a
    h = w if h is None else h
    g = box(w, d.length, h)
    up = Vector((0, 1, 0))
    q = up.rotation_difference(d.normalized()).to_matrix().to_4x4()
    return g.copy(M_t(*((a + b) / 2)) @ q)


def angle_member(a, b, w, t=None):
    """ㄱ형강: 두 판을 직각으로 붙인 부재"""
    t = t or w * 0.18
    a, b = Vector(a), Vector(b)
    d = b - a
    g = box(w, d.length, t, M_t(w / 2 - t / 2, 0, 0)).merge(box(t, d.length, w, M_t(0, 0, w / 2 - t / 2)))
    q = Vector((0, 1, 0)).rotation_difference(d.normalized()).to_matrix().to_4x4()
    return g.copy(M_t(*((a + b) / 2)) @ q)


# ═══════════════════════════ 레디얼 / 테인터 게이트 ═══════════════════════════

def build_gate(name, R, W, a0, a1, mat):
    root, _ = asset_root(name)
    B = Bucket(root)
    NA = 48
    arc = lambda a, r: (r * math.sin(a), r * math.cos(a))
    # 스킨 플레이트 (두께 50mm)
    skin = Geo()
    for k in range(NA + 1):
        a = a0 + (a1 - a0) * k / NA
        for r in (R, R - 0.05):
            y, z = arc(a, r)
            skin.v += [(-W / 2, y, z), (W / 2, y, z)]
    for k in range(NA):
        i, j = k * 4, (k + 1) * 4
        skin.f += [(i, i + 1, j + 1, j), (i + 2, j + 2, j + 3, i + 3)]
    for k in (0, NA):
        i = k * 4
        skin.f.append((i, i + 2, i + 3, i + 1))
    for s in (0, 1):
        for k in range(NA):
            i, j = k * 4 + s, (k + 1) * 4 + s
            skin.f.append((i, j, j + 2, i + 2) if s == 0 else (i, i + 2, j + 2, j))
    B.add(mat, skin, sharp=50)
    # 세로 리브 (스킨 뒤 원호 판)
    nrib = max(4, int(W / 1.4))
    for k in range(nrib + 1):
        x = -W / 2 + 0.2 + (W - 0.4) * k / nrib
        rib = Geo()
        for i in range(NA + 1):
            a = a0 + (a1 - a0) * i / NA
            for r in (R - 0.05, R - 0.55):
                y, z = arc(a, r)
                rib.v += [(x - 0.012, y, z), (x + 0.012, y, z)]
        for i in range(NA):
            p, q = i * 4, (i + 1) * 4
            rib.f += [(p, q, q + 2, p + 2), (p + 1, p + 3, q + 3, q + 1), (p + 2, q + 2, q + 3, p + 3), (p, p + 1, q + 1, q)]
        B.add(mat, rib)
    # 수평 거더 3단 (I형: 웨브 + 플랜지)
    girders = []
    for t in (0.15, 0.5, 0.85):
        a = a0 + (a1 - a0) * t
        y, z = arc(a, R - 0.95)
        m = M_t(0, y, z) @ M_rx(-a)  # 로컬 z(웨브 깊이) → 반경 방향 (sin a, cos a)
        g = box(W - 0.6, 0.06, 0.8).merge(box(W - 0.6, 0.9, 0.05, M_t(0, 0, 0.4))).merge(box(W - 0.6, 0.9, 0.05, M_t(0, 0, -0.4)))
        B.add("arm", g.copy(m), bevel=0.01)
        girders.append(a)
    # 암 (양쪽 2개씩 트러니언으로) + 암 사이 사재
    for s in (-1, 1):
        xa = s * (W / 2 - 1.2)
        hub = Vector((s * (W / 2 - 0.5), 0, 0))
        ends = []
        for t in (0.2, 0.8):
            a = a0 + (a1 - a0) * t
            y, z = arc(a, R - 1.3)
            e = Vector((xa, y, z))
            ends.append(e)
            B.add("arm", beam(hub, e, 0.7, 0.9), bevel=0.02)
        for f in (0.35, 0.6, 0.85):
            p0 = hub.lerp(ends[0], f)
            p1 = hub.lerp(ends[1], f)
            B.add("arm", beam(p0, p1, 0.25))
            if f < 0.8:
                B.add("arm", beam(p0, hub.lerp(ends[1], f + 0.25), 0.2))
        # 트러니언 허브 · 핀
        B.add("arm", cyl(0.75, 0.9, 32, m=M_t(s * (W / 2 - 0.5), 0, 0) @ M_rz(math.pi / 2)), bevel=0.03)
        B.add("machined", cyl(0.3, 1.6, 20, m=M_t(s * (W / 2 - 0.2), 0, 0) @ M_rz(math.pi / 2)))
    # 측면 수밀 고무 · 하단 고무 · 인양 러그
    for s in (-1, 1):
        side = Geo()
        for k in range(NA + 1):
            a = a0 + (a1 - a0) * k / NA
            for r in (R + 0.04, R - 0.12):
                y, z = arc(a, r)
                side.v += [(s * W / 2, y, z), (s * (W / 2 + 0.06), y, z)]
        for k in range(NA):
            p, q = k * 4, (k + 1) * 4
            side.f += [(p, q, q + 1, p + 1), (p + 2, p + 3, q + 3, q + 2), (p, p + 2, q + 2, q), (p + 1, q + 1, q + 3, p + 3)]
        B.add("rubber", side)
    yb, zb = arc(a1, R - 0.05)
    B.add("rubber", box(W, 0.12, 0.2, M_t(0, yb - 0.04, zb)))
    yt, zt = arc(a0, R - 0.3)
    for s in (-1, 1):
        B.add("steelDark", box(0.3, 0.8, 0.6, M_t(s * (W / 2 - 1.5), yt + 0.2, zt)), bevel=0.03)
    B.build()
    return root


# ═══════════════════════════ 송전 철탑 ═══════════════════════════

def build_tower():
    root, _ = asset_root("transmission_tower")
    B = Bucket(root)
    H = 48.0
    hw = lambda y: 5.0 - 3.8 * y / H
    corner = lambda sx, sz, y: Vector((sx * hw(y), y, sz * hw(y)))
    legs = ((-1, -1), (1, -1), (1, 1), (-1, 1))
    for sx, sz in legs:
        B.add("galv", angle_member(corner(sx, sz, 0), corner(sx, sz, H), 0.4, 0.05).copy(M_t(0, 0, 0)))
        # 기초 (콘크리트 받침)
        B.add("concrete", box(1.6, 1.0, 1.6, M_t(sx * 5.1, 0.2, sz * 5.1)), bevel=0.05)
    # 패널: 수평재 + X 브레이싱 (아래 패널은 크고 위로 갈수록 작게)
    levels = [0, 6, 11.5, 16.5, 21, 25, 29, 32.5, 36, 38, 41, 44, 46, 48]
    faces = (((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1)))
    for i in range(1, len(levels)):
        y0, y1 = levels[i - 1], levels[i]
        for (ax, az), (bx, bz) in faces:
            B.add("galv", angle_member(corner(ax, az, y1), corner(bx, bz, y1), 0.16, 0.025))
            B.add("galv", angle_member(corner(ax, az, y0), corner(bx, bz, y1), 0.12, 0.02))
            B.add("galv", angle_member(corner(bx, bz, y0), corner(ax, az, y1), 0.12, 0.02))
        # 수평 격벽 (다이어프램)
        if i % 3 == 0:
            B.add("galv", angle_member(corner(-1, -1, y1), corner(1, 1, y1), 0.12, 0.02))
            B.add("galv", angle_member(corner(1, -1, y1), corner(-1, 1, y1), 0.12, 0.02))
    # 완금 2단 (삼각 트러스, ±9m) + 애자련
    for ya in (H - 10, H - 2):
        for s in (-1, 1):
            tip = Vector((s * 9, ya, 0))
            for sz in (-1, 1):
                root_lo = corner(s, sz, ya)
                root_hi = corner(s, sz, ya + 2.2)
                B.add("galv", angle_member(root_lo, Vector((s * 9, ya, sz * 0.25)), 0.16, 0.025))
                B.add("galv", angle_member(root_hi, Vector((s * 9, ya, sz * 0.25)), 0.14, 0.022))
                for f in (0.3, 0.6):
                    p = root_lo.lerp(Vector((s * 9, ya, sz * 0.25)), f)
                    q = root_hi.lerp(Vector((s * 9, ya, sz * 0.25)), f)
                    B.add("galv", angle_member(p, q, 0.1, 0.02))
            # 현수 애자련 (자기 원판 12) + 클램프
            for k in range(12):
                B.add("porcelain", cyl(0.14, 0.05, 16, m=M_t(s * 8.6, ya - 0.3 - k * 0.17, 0)), bevel=0.01)
            B.add("steelDark", cyl(0.03, 2.3, 8, m=M_t(s * 8.6, ya - 1.25, 0)))
            B.add("steelDark", box(0.3, 0.15, 0.6, M_t(s * 8.6, ya - 2.45, 0)), bevel=0.02)
    # 정상부 가공지선 지지대
    B.add("galv", angle_member(Vector((-1.6, H, 0)), Vector((1.6, H, 0)), 0.14, 0.022))
    for s in (-1, 1):
        B.add("galv", angle_member(corner(s, -1, H), Vector((s * 1.6, H + 2.5, 0)), 0.12, 0.02))
        B.add("galv", angle_member(corner(s, 1, H), Vector((s * 1.6, H + 2.5, 0)), 0.12, 0.02))
    B.build()
    return root


# ═══════════════════════════ 주변압기 ═══════════════════════════

def build_transformer():
    root, _ = asset_root("transformer")
    B = Bucket(root)
    # 받침 레일 + 본체 탱크 (보강 띠) + 덮개
    for x in (-2.5, 2.5):
        B.add("steelDark", box(0.4, 0.35, 6.2, M_t(x, 0.175, 0)), bevel=0.02)
    B.add("trafo", box(8, 5.2, 4.6, M_t(0, 0.35 + 2.6, 0.4)), bevel=0.06)
    for y in (1.4, 2.9, 4.4):
        B.add("trafo", box(8.12, 0.2, 4.72, M_t(0, y, 0.4)), bevel=0.03)
    for x in (-3, -1, 1, 3):
        B.add("trafo", box(0.18, 5.2, 4.72, M_t(x, 2.95, 0.4)), bevel=0.03)
    B.add("trafo", box(8.3, 0.25, 4.9, M_t(0, 5.67, 0.4)), bevel=0.04)
    # 방열기 뱅크 (−z): 패널 10장 × 2 뱅크 + 상하 헤더관
    for bx in (-2.1, 2.1):
        for k in range(10):
            B.add("trafo", box(0.08, 4.4, 1.6, M_t(bx - 1.6 + k * 0.36, 2.9, -2.8)), bevel=0.02)
        for y in (0.75, 5.05):
            B.add("trafoDark", cyl(0.12, 3.8, 12, m=M_t(bx, y, -2.8) @ M_rz(math.pi / 2)))
            B.add("trafoDark", cyl(0.12, 1.2, 12, m=M_t(bx, y, -2.4) @ M_rx(math.pi / 2)))
    # 콘서베이터 (상부 원통 탱크) + 받침 + 배관
    B.add("trafo", cyl(0.65, 5.0, 32, m=M_t(0.5, 7.3, 1.9) @ M_rz(math.pi / 2)), bevel=0.04)
    for x in (-1.3, 2.3):
        B.add("steelDark", box(0.2, 1.5, 0.2, M_t(x, 6.4, 1.9)))
    B.add("trafoDark", cyl(0.08, 1.6, 12, m=M_t(-1.0, 6.5, 1.3) @ M_rx(0.5)))
    # 고압 부싱 3 (자기 갓) + 저압 부싱 3
    for k in (-1, 0, 1):
        bx = k * 1.8 - 0.4
        B.add("steelDark", cyl(0.32, 0.3, 24, m=M_t(bx, 5.95, -0.6)), bevel=0.02)
        for j in range(11):
            B.add("porcelain", cyl(0.34 if j % 2 == 0 else 0.26, 0.12, 24, m=M_t(bx, 6.25 + j * 0.2, -0.6)), bevel=0.02)
        B.add("porcelain", cyl(0.2, 2.3, 16, m=M_t(bx, 7.25, -0.6)))
        B.add("machined", cyl(0.1, 0.4, 12, m=M_t(bx, 8.6, -0.6)))
        for j in range(4):
            B.add("porcelain", cyl(0.2 if j % 2 == 0 else 0.15, 0.1, 16, m=M_t(k * 1.2 + 1.5, 5.95 + j * 0.16, 2.0)))
    # 제어함 (측면)
    B.add("trafoDark", box(1.2, 1.6, 0.5, M_t(4.4, 2.0, 1.6)), bevel=0.03)
    B.build()
    return root


# ═══════════════════════════ 갠트리 크레인 ═══════════════════════════

def build_crane():
    root, _ = asset_root("gantry_crane")
    B = Bucket(root)
    span, h = 10.0, 13.0
    for sz in (-1, 1):
        z = sz * span / 2
        # 새들(주행 대차) + 바퀴
        B.add("yellow", box(9.0, 1.0, 1.1, M_t(0, 0.8, z)), bevel=0.05)
        for x in (-3.6, -2.2, 2.2, 3.6):
            B.add("steelDark", cyl(0.35, 0.3, 20, m=M_t(x, 0.35, z) @ M_rx(math.pi / 2)))
        # 다리 (A형, 위로 좁아짐)
        for sx in (-1, 1):
            B.add("yellow", beam((sx * 3.8, 1.3, z), (sx * 1.6, h - 0.8, z), 0.9, 0.9), bevel=0.04)
        B.add("yellow", beam((-3.0, 4.5, z), (3.0, 4.5, z), 0.45, 0.45), bevel=0.02)
        # 사다리
        for k in range(18):
            B.add("steelDark", box(0.5, 0.04, 0.04, M_t(-4.4, 1.5 + k * 0.6, z + sz * 0.55)))
        for dx in (-0.25, 0.25):
            B.add("steelDark", box(0.05, 11, 0.05, M_t(-4.4 + dx, 7.0, z + sz * 0.55)))
    # 주 거더 2 (박스형) + 끝 보 + 주행로 난간
    for gx in (-1.4, 1.4):
        B.add("yellow", box(1.0, 1.6, span + 2, M_t(gx, h + 0.2, 0)), bevel=0.05)
    for sz in (-1, 1):
        B.add("yellow", box(4.6, 1.4, 1.2, M_t(0, h + 0.2, sz * span / 2)), bevel=0.05)
    for gx in (-2.1, 2.1):
        B.add("yellow", box(0.05, 0.05, span + 2, M_t(gx, h + 2.1, 0)))
        for k in range(7):
            B.add("yellow", box(0.05, 1.0, 0.05, M_t(gx, h + 1.5, -span / 2 - 1 + k * (span + 2) / 6)))
    # 트롤리 + 권상기실 + 훅 블록
    B.add("yellow", box(3.6, 0.6, 2.6, M_t(0, h + 1.3, 0.5)), bevel=0.04)
    B.add("yellow", box(3.2, 2.0, 2.2, M_t(0, h + 2.6, 0.5)), bevel=0.05)
    B.add("glass", box(0.05, 0.7, 1.6, M_t(1.63, h + 2.9, 0.5)))
    for dx in (-0.4, 0.4):
        B.add("steelDark", cyl(0.025, 6.0, 8, m=M_t(dx, h - 2.0, 0.5)))
    B.add("steelDark", box(1.2, 0.9, 0.5, M_t(0, h - 5.2, 0.5)), bevel=0.05)
    B.add("yellow", box(0.15, 0.6, 0.3, M_t(0, h - 5.9, 0.5)), bevel=0.04)
    B.build()
    return root


def gate_angles_paldang():
    R = 17.6
    sill, top, ty = 0.0, 16.75, 8.5  # 월류부 마루 기준 (트러니언은 마루 + 8.5m)
    a_bot = math.pi + math.asin((ty - sill) / R)
    a_top = math.pi - math.asin((top - ty) / R)
    return R, a_top, a_bot


def build_all(out_path):
    Rp, atp, abp = gate_angles_paldang()
    roots = [
        build_gate("gate_chungju", 15.0, 14 - 0.4, math.pi * 0.58, math.pi * 0.94, "gateCJ"),
        build_gate("gate_soyang", 13.0, 10.5 - 0.4, math.pi * 0.55, math.pi * 0.97, "gateSY"),
        build_gate("gate_paldang", Rp, 20 - 0.6, atp, abp, "gatePD"),
        build_tower(),
        build_transformer(),
        build_crane(),
    ]
    info = {r.name: stats(r) for r in roots}
    size = export(roots, out_path)
    return info, size


OUT = os.path.normpath(os.path.join(ROOT, "..", "..", "apps", "web", "public", "models", "site_equipment.glb"))
