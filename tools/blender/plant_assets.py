"""
발전소 내부 핵심 설비 → apps/web/public/models/plant_equipment.glb

노드 (모두 three 좌표, 앱 unitModel.ts 와 같은 치수):
  runner_francis   러너 (크라운·밴드·블레이드 15매·커플링)        호기 원점 기준, 러너 중심 y = TURB_Y
  runner_kaplan    카플란 러너 (허브·노즈콘·가동익 5매)              호기 원점 기준
  guide_vane       가이드베인 1매 (익형·스템·레버)                   피벗 원점 기준
  spiral_casing    스파이럴 케이싱 + 스테이링·스테이베인 + 헤드커버   호기 원점 기준 (절단 재질)
  gen_rotor        발전기 회전자 (림·자극 28·스파이더·브레이크링)     호기 원점 기준
  gen_housing      고정자·배럴 하우징·데크·상부 브래킷·여자기·계단    호기 원점 기준 (일부 절단)
  miv              주입구 밸브 (구형 밸브)                            밸브 중심 기준

오브젝트의 사용자 속성 cut (정수 색) → glTF extras → 앱에서 cutMaterial(단면색) 적용
실행 (Blender): hydro_lib 를 불러온 뒤 H.run('plant_assets.py')
"""
import math
import os

TURB_Y = 8.0
GEN_Y = 22.0
SPIRAL_INLET_R = 7.0

SEC_STEEL = 0xC2410C
SEC_CONC = 0x6B6358
SEC_LAM = 0x8A5A2B
SEC_CU = 0x8A3B12
SEC_YEL = 0x8A6A00
SEC_WHITE = 0x777777

TEX = build_textures()


def P(name, color, metal, rough, kind="paint", nstr=1.0):
    return material("HY_" + name, color, metal, rough, TEX, kind, nstr)


MAT = {
    "casing": P("casing", 0x3F77A6, 0.15, 0.42, "paint", 0.5),
    "casingDark": P("casing_dark", 0x2B5A82, 0.15, 0.45, "paint", 0.5),
    "liner": P("liner", 0x8D9AA6, 0.8, 0.42, "metal", 0.6),
    "stainless": P("stainless", 0xC9CDD2, 1.0, 0.3, "metal", 0.5),
    "machined": P("machined", 0xD8DCE1, 1.0, 0.18, "metal", 0.25),
    "steel": P("steel", 0xAAB6C2, 0.9, 0.32, "metal", 0.5),
    "steelDark": P("steel_dark", 0x46525E, 0.25, 0.5, "paint", 0.6),
    "copper": P("copper", 0xC0703A, 0.95, 0.33, "metal", 0.4),
    "genFrame": P("gen_frame", 0x2F6AA8, 0.15, 0.42, "paint", 0.5),
    "genCover": P("gen_cover", 0xE6E9EC, 0.05, 0.42, "paint", 0.5),
    "lamination": P("lamination", 0x5D6672, 0.45, 0.5, "lam", 0.8),
    "pole": P("pole", 0x5B6774, 0.4, 0.42, "paint", 0.5),
    "barrel": P("barrel", 0x7A1F2B, 0.05, 0.38, "paint", 0.6),
    "barrelBand": P("barrel_band", 0x2A2F36, 0.1, 0.5, "paint", 0.6),
    "deck": P("deck", 0x9AA1A8, 0.85, 0.48, "checker", 1.0),
    "bracket": P("bracket", 0x2D528C, 0.15, 0.38, "paint", 0.5),
    "white": P("white", 0xF1F3F4, 0.05, 0.4, "paint", 0.5),
    "yellow": P("yellow", 0xF2B705, 0.05, 0.45, "paint", 0.5),
    "cone": P("cone", 0xE8833A, 0.05, 0.42, "paint", 0.5),
    "red": P("red", 0xB91C1C, 0.05, 0.45, "paint", 0.5),
    "rubber": material("HY_rubber", 0x1D2126, 0.0, 0.75, kind="plain"),
    "insul": P("insulation", 0x3B2A1E, 0.0, 0.6, "paint", 0.4),
}


class Bucket:
    """재질(+절단색)별로 형상을 모아 오브젝트 하나로 만든다 (드로콜 절약)"""

    def __init__(self, root):
        self.root = root
        self.items = {}

    def add(self, mat, geo, cut=None, bevel=0.0, sharp=32.0):
        key = (mat, cut, bevel, sharp)
        self.items.setdefault(key, Geo()).merge(geo)

    def build(self, parent=None):
        parent = parent or self.root
        objs = []
        for i, ((mat, cut, bevel, sharp), g) in enumerate(self.items.items()):
            objs.append(part(f"{self.root.name}_{mat}_{i}", g, MAT[mat], parent, cut=cut, bevel=bevel, sharp_deg=sharp))
        self.items = {}
        return objs


def catmull(pts, n=8):
    """2D Catmull-Rom (끝점 통과) 로 점열을 부드럽게"""
    out = [pts[0]]
    for i in range(len(pts) - 1):
        p0 = pts[max(0, i - 1)]
        p1, p2 = pts[i], pts[i + 1]
        p3 = pts[min(len(pts) - 1, i + 2)]
        for k in range(1, n + 1):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * (2 * p1[d] + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t3) for d in range(2)))
    return out


def airfoil_shape(c, t, n=10):
    """앱 airfoil() 과 같은 베지어 익형 (x: 코드, y: 두께)"""
    pts = [(-c * 0.5, 0)]
    pts += bezier3((-c * 0.5, 0), (-c * 0.5, t * 0.9), (-c * 0.2, t), (0, t * 0.85), n)
    pts += bezier3((0, t * 0.85), (c * 0.25, t * 0.7), (c * 0.45, t * 0.2), (c * 0.5, 0), n)
    pts += bezier3((c * 0.5, 0), (c * 0.45, -t * 0.1), (c * 0.2, -t * 0.3), (0, -t * 0.45), n)
    pts += bezier3((0, -t * 0.45), (-c * 0.2, -t * 0.6), (-c * 0.5, -t * 0.6), (-c * 0.5, 0), n)
    return pts[:-1]


def airfoil(c, t, h):
    """익형을 y 방향으로 h 만큼 세운 솔리드 (코드 = x, 두께 = z)"""
    return extrude(airfoil_shape(c, t), h, M_rx(math.pi / 2))


def toothed_ring(r_in, r_out, h, slots, depth, frac=0.45, segs_per=4):
    """안쪽 면에 세로 슬롯이 파인 원환 (고정자 철심)"""
    inner = []
    for k in range(slots):
        a0 = k / slots * math.tau
        da = math.tau / slots
        for (f, r) in ((0.0, r_in), ((1 - frac) / 2, r_in), ((1 - frac) / 2, r_in + depth), ((1 + frac) / 2, r_in + depth), ((1 + frac) / 2, r_in)):
            inner.append((a0 + f * da, r))
    n = len(inner)
    g = Geo()
    for y in (-h / 2, h / 2):
        for a, r in inner:
            g.v.append((r * math.sin(a), y, r * math.cos(a)))
        for a, _ in inner:
            g.v.append((r_out * math.sin(a), y, r_out * math.cos(a)))
    # 정점 인덱스: 아래 내측 0..n-1, 아래 외측 n..2n-1, 위 내측 2n.., 위 외측 3n..
    for i in range(n):
        j = (i + 1) % n
        g.f.append((i, j, n + j, n + i))  # 아래면
        g.f.append((2 * n + i, 3 * n + i, 3 * n + j, 2 * n + j))  # 윗면
        g.f.append((i, 2 * n + i, 2 * n + j, j))  # 내측
        g.f.append((n + i, n + j, 3 * n + j, 3 * n + i))  # 외측
    return g


# ═══════════════════════════ 프란시스 러너 ═══════════════════════════

def build_runner_francis():
    root, _ = asset_root("runner_francis")
    B = Bucket(root)
    T = TURB_Y
    up = catmull([(1.3, 1.25), (2.4, 1.0), (3.0, 0.85), (3.05, 0.75)], 6)
    low = catmull([(3.05, 0.75), (2.6, 0.5), (1.8, 0.25), (1.2, -0.3), (0.75, -1.0), (0.35, -1.8), (0.0, -2.1)], 8)
    crown = [(0.0, 1.25)] + up + low[1:]
    B.add("stainless", lathe(crown, 96, m=M_t(0, T, 0)), bevel=0.02)
    band = catmull([(3.05, -0.75), (2.98, -1.5), (2.85, -2.25)], 6) + catmull([(2.7, -2.25), (2.82, -1.5), (2.9, -0.75)], 6) + [(3.05, -0.75)]
    B.add("stainless", lathe(band, 96, m=M_t(0, T, 0)), bevel=0.015)
    # 래비린스 실 링 (크라운 상부 · 밴드 하부)
    for r, y in ((2.75, 1.08), (2.95, 0.93)):
        B.add("machined", ring(r - 0.05, r + 0.05, 0.12, 96, m=M_t(0, T + y, 0)))
    B.add("machined", ring(2.84, 2.95, 0.3, 96, m=M_t(0, T - 2.1, 0)))
    # 블레이드 15매: 크라운→밴드(t), 입구→출구(s). 양끝을 살짝 늘려 크라운·밴드에 파묻는다
    NT, NS = 20, 30
    S = []
    for i in range(NT + 1):
        t = -0.04 + 1.08 * i / NT
        row = []
        ir, iy = 3.0, 0.75 - 1.5 * t
        orr, oy = 1.25 + 1.5 * t, -0.25 - 1.95 * t
        for j in range(NS + 1):
            s = j / NS
            r = ir + (orr - ir) * s - 0.18 * math.sin(math.pi * s) * (1 - t)
            y = iy + (oy - iy) * s - 0.15 * math.sin(math.pi * s) * t
            th = s ** 1.2 * (0.95 + 0.35 * t)
            row.append(Vector((r * math.cos(th), y, r * math.sin(th))))
        S.append(row)
    chord = lambda s: (s / 0.3) ** 0.5 if s < 0.3 else ((1 - s) / 0.7) ** 1.2
    thick = lambda tt, s: 0.025 + 0.11 * chord(s) * (1 - 0.3 * tt)
    blade = grid_solid(S, thick)
    for k in range(15):
        B.items.setdefault(("stainless", None, 0.0, 55.0), Geo()).merge(blade, M_t(0, T, 0) @ M_ry(k / 15 * math.tau))
    # 커플링 플랜지 + 볼트 · 크라운 균압공
    B.add("machined", cyl(1.6, 0.45, 72, m=M_t(0, T + 1.5, 0)), bevel=0.02)
    B.add("steelDark", bolts(12, 1.3, T + 1.725, head=0.11, length=0.2))
    B.add("rubber", cyl(0.12, 0.02, 16).radial(8, 2.0, T + 1.2, phase=0.2))
    B.build()
    return root


# ═══════════════════════════ 카플란 러너 ═══════════════════════════

def build_runner_kaplan():
    root, _ = asset_root("runner_kaplan")
    B = Bucket(root)
    T = TURB_Y
    hub = [(0.0, 1.25), (1.35, 1.25)] + catmull([(1.35, 1.25), (1.45, 0.9), (1.45, -1.0)], 4)[1:] + catmull([(1.45, -1.0), (1.2, -1.6), (0.75, -2.3), (0.3, -2.75), (0.0, -2.85)], 8)[1:]
    B.add("stainless", lathe(hub, 96, m=M_t(0, T, 0)), bevel=0.02)
    NR, NC = 16, 22
    S = []
    for i in range(NR + 1):
        r = 1.36 + 1.69 * i / NR
        half = 0.62 - 0.12 * (i / NR)
        pitch = 1.45 / r
        row = []
        for j in range(NC + 1):
            t = j / NC - 0.5
            th = t * 2 * half
            y = -0.45 - t * pitch * 1.6 + 0.12 * math.sin((j / NC) * math.pi)
            row.append(Vector((r * math.cos(th), y, r * math.sin(th))))
        S.append(row)
    thick = lambda rr, s: (0.06 + 0.16 * (1 - rr)) * (0.25 + 0.75 * math.sin(math.pi * min(1, max(0, s))) ** 0.5)
    blade = grid_solid(S, thick)
    for k in range(5):
        B.items.setdefault(("stainless", None, 0.0, 55.0), Geo()).merge(blade, M_t(0, T, 0) @ M_ry(k / 5 * math.tau))
    # 블레이드 트러니언 플랜지
    fl = cyl(0.42, 0.14, 32, m=M_rz(math.pi / 2))
    B.add("machined", fl.radial(5, 1.46, T - 0.45), bevel=0.01)
    B.add("machined", cyl(1.6, 0.45, 72, m=M_t(0, T + 1.5, 0)), bevel=0.02)
    B.add("steelDark", bolts(12, 1.3, T + 1.725, head=0.11, length=0.2))
    B.build()
    return root


# ═══════════════════════════ 가이드베인 ═══════════════════════════

def build_guide_vane():
    root, _ = asset_root("guide_vane")
    B = Bucket(root)
    B.add("stainless", airfoil(1.15, 0.2, 1.6), bevel=0.012, sharp=40)
    # 상·하부 트러니언 (스템)
    B.add("machined", cyl(0.09, 2.0, 20, m=M_t(0, 1.75, 0)), bevel=0.008)
    B.add("machined", cyl(0.085, 0.45, 20, m=M_t(0, -1.02, 0)))
    B.add("steelDark", cyl(0.16, 0.18, 20, m=M_t(0, 1.95, 0)), bevel=0.01)  # 스템 부싱 칼라
    # 레버 (끝이 둥근 판) + 핀 + 너트
    lever = [(-0.12, -0.15), (0.62, -0.13)] + [(0.62 + 0.13 * math.cos(a), 0.13 * math.sin(a)) for a in (-math.pi / 2 + math.pi * i / 10 for i in range(1, 10))] + [(0.62, 0.13), (-0.12, 0.15)] + [(-0.12 - 0.15 * math.sin(a), 0.15 * math.cos(a)) for a in (math.pi * i / 8 for i in range(1, 8))]
    B.add("steelDark", extrude(lever, 0.14, M_t(0, 2.55, 0) @ M_rx(math.pi / 2)), bevel=0.012)
    B.add("machined", cyl(0.06, 0.32, 16, m=M_t(0.62, 2.62, 0)))
    B.add("steelDark", cyl(0.12, 0.1, 6, m=M_t(0, 2.8, 0)), bevel=0.01)
    B.build()
    return root


# ═══════════════════════════ 스파이럴 케이싱 · 배분기 · 헤드커버 ═══════════════════════════

def build_spiral():
    root, _ = asset_root("spiral_casing")
    B = Bucket(root)
    T = TURB_Y
    inner, r0, span = 4.4, 2.6, math.pi * 1.86
    sec = lambda phi: r0 * math.sqrt(max(0.05, 1 - phi / math.tau))
    pt = lambda phi: Vector((-math.cos(phi) * (inner + sec(phi)), T, math.sin(phi) * (inner + sec(phi))))
    N = 260
    pts = [pt(span * i / N) for i in range(N + 1)]
    B.add("casing", tube(pts, lambda u: sec(span * u), 56), cut=SEC_STEEL, sharp=60)
    # 용접 이음 (세그먼트 경계) 비드
    _, Tn, _, _ = frames_along(pts)
    for k in range(1, 22):
        i = int(N * k / 22)
        p = pts[i]
        r = sec(span * i / N)
        B.add("casingDark", torus(r + 0.015, 0.035, 56, 6, m=M_look(p, Tn[i]) @ M_rx(math.pi / 2)), cut=SEC_STEEL)
    # 입구 연장관 + 플랜지 + 볼트
    B.add("casing", tube([Vector((-SPIRAL_INLET_R, T, -1.2)), Vector((-SPIRAL_INLET_R, T, 0.02))], 2.6, 56), cut=SEC_STEEL)
    fl = M_t(-SPIRAL_INLET_R, T, -0.6) @ M_rx(math.pi / 2)
    B.add("casingDark", ring(2.6, 2.95, 0.5, 72, m=fl), cut=SEC_STEEL, bevel=0.02)
    B.add("steelDark", bolts(36, 2.8, 0.25, head=0.07, length=0.16).copy(fl))
    # 맨홀 (스파이럴 바깥쪽)
    phi = 0.45 * math.pi
    p = pt(phi)
    out = Vector((-math.cos(phi), 0, math.sin(phi)))
    mh = M_look(p + out * (sec(phi) - 0.05), out) @ M_rx(math.pi / 2)
    B.add("casingDark", cyl(0.45, 0.35, 32, m=mh @ M_t(0, 0.15, 0)), cut=SEC_STEEL, bevel=0.015)
    B.add("steelDark", bolts(16, 0.38, 0.33, head=0.04, length=0.06).copy(mh))
    # 스테이링 상·하 + 스테이베인 16
    for y in (T + 0.98, T - 0.98):
        B.add("casing", ring(3.85, 5.0, 0.35, 96, m=M_t(0, y, 0)), cut=SEC_STEEL, bevel=0.02)
    stay = airfoil(1.0, 0.26, 1.6)
    for k in range(16):
        a = k / 16 * math.tau
        B.add("casingDark", stay.copy(M_t(math.cos(a) * 4.45, T, math.sin(a) * 4.45) @ M_ry(math.pi / 2 - a - 0.45)), cut=SEC_STEEL, bevel=0.01, sharp=40)
    B.add("casingDark", ring(3.0, 4.9, 0.4, 96, m=M_t(0, T - 1.0, 0)), cut=SEC_STEEL, bevel=0.02)
    # 헤드커버 + 리브 16 + 볼트 48 + 가이드베인 스템 부싱 20
    head = [(1.35, 0.8), (4.95, 0.8), (4.95, 1.2)] + catmull([(4.95, 1.2), (4.3, 1.55), (2.3, 1.75), (1.35, 1.8)], 6)[1:] + [(1.35, 0.8)]
    B.add("casing", lathe(head, 96, m=M_t(0, T, 0)), cut=SEC_STEEL, bevel=0.02)
    rib = extrude([(-1.35, -0.25), (1.35, -0.25), (1.35, 0.05), (0.4, 0.25), (-1.35, 0.25)], 0.12)
    for k in range(16):
        a = k / 16 * math.tau
        B.add("casingDark", rib.copy(M_t(math.cos(a) * 3.2, T + 1.85, math.sin(a) * 3.2) @ M_ry(-a)), cut=SEC_STEEL, bevel=0.015)
    B.add("steelDark", bolts(48, 4.75, T + 1.2, head=0.07, length=0.18))
    B.add("steelDark", cyl(0.2, 0.35, 16).radial(20, 3.62, T + 1.95), cut=SEC_STEEL, bevel=0.01)
    B.build()
    return root


# ═══════════════════════════ 발전기 회전자 ═══════════════════════════

def build_gen_rotor():
    root, _ = asset_root("gen_rotor")
    B = Bucket(root)
    G = GEN_Y
    B.add("lamination", ring(5.45, 6.1, 5.6, 112, m=M_t(0, G + 3.7, 0)), bevel=0.02)
    for y in (G + 6.5, G + 0.9):
        B.add("steelDark", ring(5.3, 6.15, 0.2, 112, m=M_t(0, y, 0)), bevel=0.015)
    B.add("steelDark", bolts(56, 5.75, G + 6.6, head=0.05, length=0.1))
    # 자극 28: 몸체 + 계자코일(층 줄무늬는 절연판) + 자극편(바깥 원호면)
    B.add("pole", box(0.45, 4.8, 0.85).radial(28, 6.35, G + 3.7), bevel=0.02)
    coil = Geo()
    for k in range(9):
        coil.merge(box(0.42, 0.42, 1.15, M_t(0, -2.0 + k * 0.5, 0)))
    B.add("copper", coil.radial(28, 6.4, G + 3.7), bevel=0.03)
    ins = Geo()
    for k in range(10):
        ins.merge(box(0.44, 0.06, 1.17, M_t(0, -2.25 + k * 0.5, 0)))
    B.add("insul", ins.radial(28, 6.4, G + 3.7))
    shoe = [(-0.08, -0.625)] + [(0.08 - 0.04 * (2 * i / 12 - 1) ** 2, -0.625 + 1.25 * i / 12) for i in range(13)] + [(-0.08, 0.625)]
    B.add("steel", extrude(shoe, 5.0, M_rx(math.pi / 2)).radial(28, 6.75, G + 3.7), bevel=0.015)
    B.add("copper", box(0.3, 0.3, 0.3).radial(28, 6.0, G + 6.3, tweak=lambda k: M_ry(math.pi / 28)), bevel=0.03)
    # 스파이더: 허브 + I형 암 8 (웨브 + 상·하 플랜지)
    B.add("steel", cyl(1.7, 5.4, 64, m=M_t(0, G + 3.7, 0)), bevel=0.02)
    arm = box(4.0, 4.8, 0.32).merge(box(4.0, 0.14, 0.9, M_t(0, 2.33, 0))).merge(box(4.0, 0.14, 0.9, M_t(0, -2.33, 0)))
    B.add("steel", arm.radial(8, 3.65, G + 3.7), bevel=0.015)
    B.add("machined", ring(5.0, 5.9, 0.25, 112, m=M_t(0, G + 0.6, 0)), bevel=0.01)
    B.add("steel", box(1.0, 0.6, 0.06).radial(24, 5.7, G + 6.85, tweak=lambda k: M_ry(0.6)), bevel=0.01)
    B.build()
    return root


# ═══════════════════════════ 발전기 하우징 (고정자 · 상부 구조) ═══════════════════════════

def build_gen_housing():
    root, _ = asset_root("gen_housing")
    B = Bucket(root)
    G = GEN_Y
    # 고정자 프레임 + 플랜지 + 리브 + 솔플레이트
    B.add("genFrame", ring(8.2, 8.3, 7.0, 112, m=M_t(0, G + 3.7, 0)), cut=SEC_STEEL)
    for y in (G + 7.25, G + 0.35):
        B.add("genFrame", ring(7.55, 8.75, 0.35, 112, m=M_t(0, y, 0)), cut=SEC_STEEL, bevel=0.02)
    B.add("genFrame", box(0.55, 6.6, 0.22).radial(24, 8.5, G + 3.75), cut=SEC_STEEL, bevel=0.015)
    B.add("steelDark", box(1.2, 0.35, 0.9).radial(12, 8.8, G + 0.18), cut=SEC_STEEL, bevel=0.02)
    # 적층 철심 (슬롯 120) + 슬롯 권선 바 + 클램핑 링
    B.add("lamination", toothed_ring(6.95, 7.75, 5.0, 120, 0.16, 0.42).copy(M_t(0, G + 3.7, 0)), cut=SEC_LAM, sharp=60)
    B.add("copper", box(0.12, 5.0, 0.1).radial(120, 7.04, G + 3.7, phase=math.tau / 240), cut=SEC_CU)
    for y in (G + 6.24, G + 1.16):
        B.add("steelDark", ring(6.98, 7.75, 0.08, 112, m=M_t(0, y, 0)), cut=SEC_STEEL)
    # 권선 단부 (바스켓형) 상·하 + 링 버스
    for y, tilt in ((G + 0.75, 0.55), (G + 6.65, -0.55)):
        B.add("copper", box(0.1, 0.95, 0.32).radial(120, 7.3, y, phase=math.tau / 240, tweak=lambda k, t=tilt: M_rx(t if k % 2 else -t)), cut=SEC_CU, bevel=0.015)
        for dy in (0.0, 0.18):
            B.add("copper", torus(7.95, 0.09, 112, 8, m=M_t(0, y + (-0.35 if tilt > 0 else 0.35) + (dy if tilt < 0 else -dy), 0)), cut=SEC_CU)
    # 공기냉각기 8 (핀 코어 + 헤더) + 냉각수관
    cooler = box(0.9, 4.4, 2.6).merge(box(0.3, 0.5, 2.8, M_t(0.35, 2.3, 0))).merge(box(0.3, 0.5, 2.8, M_t(0.35, -2.3, 0)))
    B.add("steelDark", cooler.radial(8, 9.0, G + 3.7, phase=math.pi / 8), cut=SEC_STEEL, bevel=0.02)
    B.add("lamination", box(0.05, 3.8, 2.2, M_t(-0.47, 0, 0)).radial(8, 9.0, G + 3.7, phase=math.pi / 8), cut=SEC_LAM)
    B.add("copper", cyl(0.12, 4.6, 12).radial(16, 9.55, G + 3.7), cut=SEC_CU)
    # 배럴 하우징: 원통 외함(패널 이음) + 걸레받이 띠 + 통풍 그릴 + 상단 테두리
    BR, BH = 9.95, 7.45
    B.add("barrel", ring(BR - 0.08, BR, BH - 0.9, 144, m=M_t(0, G + 0.9 + (BH - 0.9) / 2, 0)), cut=SEC_CONC)
    B.add("barrelBand", box(0.05, BH - 0.9, 0.12).radial(24, BR + 0.02, G + 0.9 + (BH - 0.9) / 2, phase=math.pi / 24), cut=SEC_CONC)
    B.add("barrelBand", ring(BR - 0.05, BR + 0.05, 0.9, 144, m=M_t(0, G + 0.45, 0)), cut=SEC_CONC)
    grille = Geo()
    for k in range(6):
        grille.merge(box(0.05, 0.05, 1.2, M_t(0.02, -0.15 + k * 0.06, 0)))
    grille.merge(box(0.03, 0.5, 1.35))
    B.add("steelDark", grille.radial(24, BR + 0.04, G + 0.45), cut=SEC_STEEL)
    B.add("barrelBand", ring(BR - 0.1, BR + 0.25, 0.3, 144, m=M_t(0, G + BH - 0.15, 0)), cut=SEC_CONC, bevel=0.02)
    # 상부 데크 (체커 플레이트) + 난간 (상·중간 레일, 지주, 발끝막이)
    B.add("deck", ring(2.6, BR, 0.25, 144, m=M_t(0, G + BH, 0)), cut=SEC_STEEL, bevel=0.01)
    for dy in (1.1, 0.55):
        B.add("white", torus(BR - 0.35, 0.03, 160, 8, m=M_t(0, G + BH + dy, 0)), cut=SEC_WHITE)
    B.add("white", cyl(0.03, 1.1, 10).radial(40, BR - 0.35, G + BH + 0.6), cut=SEC_WHITE)
    B.add("yellow", ring(BR - 0.37, BR - 0.33, 0.15, 160, m=M_t(0, G + BH + 0.2, 0)), cut=SEC_YEL)
    # 상부 브래킷 암 8 (곡선 판 + 웨브 보강) → 허브 (추력베어링 하우징)
    arm = [(2.0, 3.2), (2.0, 0.6), (BR - 0.9, 0.12), (BR - 0.9, 0.75)] + bezier2((BR - 0.9, 0.75), (5.0, 1.0), (2.6, 3.2), 16)
    armG = extrude(arm, 0.75)
    for k in range(8):
        B.add("bracket", armG.copy(M_t(0, G + BH, 0) @ M_ry(-(k / 8 * math.tau + math.pi / 8))), bevel=0.04)
    B.add("bracket", cyl(2.4, 3.3, 96, m=M_t(0, G + BH + 1.75, 0)), bevel=0.03)
    B.add("steelDark", cyl(2.7, 0.35, 96, m=M_t(0, G + BH + 3.5, 0)), bevel=0.02)
    B.add("steelDark", bolts(32, 2.5, G + BH + 3.675, head=0.06, length=0.12))
    # 여자기 · 슬립링 하우징 + 냉각 핀 + 상단 콘 + 통기관
    EX = G + BH + 3.7
    B.add("genCover", cyl(1.9, 2.0, 96, m=M_t(0, EX + 1.0, 0)), bevel=0.03)
    B.add("steelDark", box(0.05, 1.3, 0.4, M_ry(math.pi / 2)).radial(16, 1.92, EX + 1.0), bevel=0.01)
    B.add("cone", cyl(1.6, 1.6, 96, r_top=0.5, m=M_t(0, EX + 2.8, 0)), bevel=0.02)
    B.add("steelDark", cyl(0.25, 0.8, 24, m=M_t(0, EX + 4.0, 0)))
    # 계단 (−x 측) : 체커 디딤판 + 측판 + 손잡이
    sx, sz = -BR - 0.2, -4.5
    steps = 14
    for i in range(steps):
        B.add("deck", box(1.1, 0.06, 0.3, M_t(sx - 0.6 - (steps - i) * 0.27, G + (i + 1) * (BH / steps), sz)), bevel=0.008)
    run_len = math.hypot(steps * 0.27, BH)
    ang = math.atan2(BH, steps * 0.27)  # 앞쪽(+x)으로 갈수록 높아진다
    for dz in (-0.6, 0.6):
        mid = M_t(sx - 0.6 - steps * 0.27 / 2, G + BH / 2, sz + dz) @ M_rz(ang)
        B.add("steelDark", box(run_len, 0.3, 0.05).copy(mid), bevel=0.01)
        B.add("white", cyl(0.03, run_len, 10, m=M_rz(math.pi / 2)).copy(M_t(sx - 0.6 - steps * 0.27 / 2, G + BH / 2 + 1.0, sz + dz) @ M_rz(ang)))
        for i in (2, 7, 12):
            B.add("white", cyl(0.025, 1.0, 8, m=M_t(sx - 0.6 - (steps - i) * 0.27, G + (i + 1) * (BH / steps) + 0.5, sz + dz)))
    # 명판 · 점검문
    B.add("machined", box(0.05, 1.0, 1.8, M_t(-10.0, G + 4.5, 2.5)), bevel=0.01)
    B.add("barrelBand", box(1.4, 2.2, 0.08, M_t(0, G + 2.0, -10.0)), bevel=0.01)
    B.add("machined", box(0.08, 0.3, 0.06, M_t(0.5, G + 2.0, -10.06)))
    B.build()
    return root


# ═══════════════════════════ 주입구 밸브 (MIV) ═══════════════════════════

def build_miv():
    root, _ = asset_root("miv")
    B = Bucket(root)
    body = []
    for i in range(25):
        a = -math.pi / 2 + math.pi * i / 24
        body.append((3.3 * math.cos(a), 3.3 * math.sin(a)))
    # 구형 몸체 (z 방향 0.8 납작): lathe 는 y축 회전이므로 x축으로 눕혀 만든다
    sph = lathe([(r, y) for r, y in body], 72)
    B.add("casing", sph.copy(M_s(1, 1, 0.8) @ M_rx(math.pi / 2)), bevel=0.0)
    for z in (-2.7, 2.7):
        fl = M_t(0, 0, z) @ M_rx(math.pi / 2)
        B.add("casingDark", ring(2.55, 3.2, 0.55, 96, m=fl), bevel=0.02)
        B.add("steelDark", bolts(32, 2.95, 0.275, head=0.08, length=0.16).copy(fl if z > 0 else fl @ M_rx(math.pi)))
    # 트러니언 + 베어링 하우징
    B.add("steelDark", cyl(0.7, 8, 32, m=M_rz(math.pi / 2)), bevel=0.02)
    for x in (-3.4, 3.4):
        B.add("casingDark", cyl(1.0, 0.7, 48, m=M_t(x, 0, 0) @ M_rz(math.pi / 2)), bevel=0.03)
    # 레버 + 서보모터 + 로드
    B.add("steelDark", box(0.4, 3.5, 0.8, M_t(4.05, 1.6, 0) @ M_rx(-0.4)), bevel=0.03)
    srv = M_t(4.05, 3.6, -1.6) @ M_rx(1.0)
    B.add("casingDark", cyl(0.45, 3.2, 32).copy(srv), bevel=0.03)
    B.add("steelDark", cyl(0.55, 0.25, 32, m=M_t(0, 1.6, 0)).copy(srv), bevel=0.02)
    B.add("machined", cyl(0.12, 1.6, 16, m=M_t(0, -2.2, 0)).copy(srv))
    # 바이패스 밸브 + 배관
    B.add("red", box(1.6, 0.8, 1.0, M_t(0, 3.6, 0)), bevel=0.05)
    B.add("red", cyl(0.35, 0.5, 6, m=M_t(0, 4.2, 0)), bevel=0.02)
    B.add("steel", cyl(0.18, 6.4, 20, m=M_t(0, 3.6, 0) @ M_rx(math.pi / 2)))
    # 받침대 (콘크리트 위 강재 새들)
    B.add("steelDark", box(5.0, 0.6, 3.0, M_t(0, -3.0, 0)), bevel=0.03)
    B.add("steelDark", box(0.3, 1.2, 2.4, M_t(-1.5, -2.4, 0)).merge(box(0.3, 1.2, 2.4, M_t(1.5, -2.4, 0))), bevel=0.02)
    B.build()
    return root


def build_all(out_path):
    roots = [build_runner_francis(), build_runner_kaplan(), build_guide_vane(), build_spiral(), build_gen_rotor(), build_gen_housing(), build_miv()]
    info = {r.name: stats(r) for r in roots}
    size = export(roots, out_path)
    return info, size


OUT = os.path.normpath(os.path.join(ROOT, "..", "..", "apps", "web", "public", "models", "plant_equipment.glb"))
