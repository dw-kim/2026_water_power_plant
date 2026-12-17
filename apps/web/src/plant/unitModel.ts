/**
 * 수직축 프란시스 수차-발전기 1기 상세 모델 (컷어웨이)
 *
 * 로컬 좌표 (단위 m): 원점 = 호기 중심축 바닥(EL.50m), y = 표고 − EL.50, +z = 하류
 *   - 배분기(가이드베인) 중심 y = TURB_Y, 발전기실 바닥 y = GEN_Y
 *   - 하류·우측(+x, +z) 사분면을 잘라 내부를 보여준다. 절단면(뒷면)은 단면색으로 칠한다.
 *
 * 구성
 *   수차: 스파이럴 케이싱(단면 점감) · 스테이링/스테이베인 · 가이드베인 20매(익형) · 조속링 · 서보모터 2기
 *         헤드커버 · 러너(크라운·밴드·곡면 블레이드 15매) · 흡출관(콘→엘보→디퓨저) · 주입구 밸브(MIV)
 *   축계: 수차축·발전기축 · 커플링 플랜지/볼트 · 수차 가이드베어링 · 하부 가이드베어링 · 추력베어링
 *   발전기: 고정자 프레임(리브) · 적층 철심 · 권선 단부 · 회전자 림/자극 28극/계자코일 · 스파이더
 *           상부 브래킷(I형 암) · 공기냉각기 · 커버 · 여자기/슬립링 하우징 · 핸드레일
 *   토목: 호기 콘크리트 블록 · 수차 피트 라이너
 *   보조: 조속기 압유탱크·캐비닛, 여자 캐비닛, 현장 제어반
 */
import * as THREE from 'three';
import { type EquipmentLibrary, instantiate, replaceChildren } from '../equipment';

export const TURB_Y = 8;
export const GEN_Y = 22;
/** 스파이럴 입구 중심 반경 (수압관로 접속점) */
export const SPIRAL_INLET_R = 7;

const std = (color: number, metalness: number, roughness: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });

function stripeTexture(base: string, line: string, period = 4, size = 64): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, 4, size);
  g.fillStyle = line;
  for (let y = 0; y < size; y += period) g.fillRect(0, y, 4, 1);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const lamTex = stripeTexture('#5d6672', '#2c3139', 3);
lamTex.repeat.set(1, 8);

const M = {
  casing: std(0x3f77a6, 0.5, 0.38),
  casingDark: std(0x2b5a82, 0.5, 0.42),
  liner: std(0x8d9aa6, 0.55, 0.42),
  steel: std(0xaab6c2, 0.8, 0.3),
  steelDark: std(0x46525e, 0.7, 0.45),
  machined: std(0xd3d9df, 0.95, 0.16),
  bronze: std(0xcfa360, 0.92, 0.24, { side: THREE.DoubleSide }),
  copper: std(0xc0703a, 0.85, 0.32),
  genFrame: std(0x2f6aa8, 0.35, 0.42),
  genCover: std(0xe9ecef, 0.2, 0.45),
  lamination: std(0xffffff, 0.6, 0.38, { map: lamTex }),
  pole: std(0x5b6774, 0.75, 0.35),
  concrete: std(0xb7b2a8, 0, 0.92),
  yellow: std(0xf2b705, 0.25, 0.5),
  black: std(0x1d2126, 0.3, 0.6),
  cabinet: std(0xb9d3bd, 0.2, 0.5),
  tank: std(0xe0701f, 0.35, 0.4),
  barrel: std(0x7a1f2b, 0.25, 0.4),
  barrelBand: std(0x2a2f36, 0.4, 0.5),
  deck: std(0x9aa1a8, 0.5, 0.5),
  bracket: std(0x2d528c, 0.45, 0.35),
  white: std(0xf1f3f4, 0.2, 0.4),
  cone: std(0xe8833a, 0.3, 0.45),
  red: std(0xb91c1c, 0.3, 0.5),
  screen: std(0x0a1a2e, 0, 0.3, { emissive: 0x2a8cff, emissiveIntensity: 1.1 }),
  ledGreen: std(0x22c55e, 0, 0.4, { emissive: 0x22c55e, emissiveIntensity: 1.5 }),
};

// ───────────────────────── 형상 헬퍼 ─────────────────────────

/** 반경이 변하는 튜브 (curve.getPointAt 기준, radius(u)) */
export function varTube(curve: THREE.Curve<THREE.Vector3>, radius: (u: number) => number, tubular: number, radial: number): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tubular, false);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const P = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    const u = i / tubular;
    curve.getPointAt(u, P);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = radius(u);
    for (let j = 0; j <= radial; j++) {
      const v = (j / radial) * Math.PI * 2;
      const s = Math.sin(v);
      const c = -Math.cos(v);
      n.set(c * N.x + s * B.x, c * N.y + s * B.y, c * N.z + s * B.z).normalize();
      pos.push(P.x + r * n.x, P.y + r * n.y, P.z + r * n.z);
      nor.push(n.x, n.y, n.z);
      uv.push(u, j / radial);
    }
  }
  for (let i = 0; i < tubular; i++)
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = (i + 1) * (radial + 1) + j;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** 스파이럴 케이싱 중심선: φ 증가에 따라 단면적이 (1 − φ/2π)에 비례해 줄어든다 */
export class SpiralCurve extends THREE.Curve<THREE.Vector3> {
  constructor(
    readonly innerR: number,
    readonly r0: number,
    readonly span: number,
    readonly y: number,
  ) {
    super();
  }
  section(phi: number) {
    return this.r0 * Math.sqrt(Math.max(0.05, 1 - phi / (Math.PI * 2)));
  }
  getPoint(t: number, target = new THREE.Vector3()) {
    const phi = t * this.span;
    const R = this.innerR + this.section(phi);
    return target.set(-Math.cos(phi) * R, this.y, Math.sin(phi) * R);
  }
  /** getPointAt 매개변수(u) 기준 단면 반경 */
  radiusAt(u: number) {
    return this.section(this.getUtoTmapping(u, 0) * this.span);
  }
}

const lathe = (pts: [number, number][], segs = 48, phiStart = 0, phiLen = Math.PI * 2) =>
  new THREE.LatheGeometry(
    pts.map(([r, y]) => new THREE.Vector2(r, y)),
    segs,
    phiStart,
    phiLen,
  );
/** 두께 있는 원환 (r0~r1, 높이 h, 중심 y=0) */
const annulus = (r0: number, r1: number, h: number, segs = 48) =>
  lathe(
    [
      [r0, -h / 2],
      [r1, -h / 2],
      [r1, h / 2],
      [r0, h / 2],
      [r0, -h / 2],
    ],
    segs,
  );

function airfoil(chord: number, thick: number, height: number): THREE.BufferGeometry {
  const c = chord;
  const t = thick;
  const s = new THREE.Shape();
  s.moveTo(-c * 0.5, 0);
  s.bezierCurveTo(-c * 0.5, t * 0.9, -c * 0.2, t, 0, t * 0.85);
  s.bezierCurveTo(c * 0.25, t * 0.7, c * 0.45, t * 0.2, c * 0.5, 0);
  s.bezierCurveTo(c * 0.45, -t * 0.1, c * 0.2, -t * 0.3, 0, -t * 0.45);
  s.bezierCurveTo(-c * 0.2, -t * 0.6, -c * 0.5, -t * 0.6, -c * 0.5, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -height / 2);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 프란시스 러너 블레이드 곡면 (TURB_Y 기준 상대 좌표) */
/** 카플란 가동익: 허브(r 1.45)에서 챔버(r 3.05)까지 뻗은 비틀린 판. 팁은 평평, 뿌리는 경사가 큼 */
function kaplanBladeGeometry(): THREE.BufferGeometry {
  const NR = 10;
  const NC = 12;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NR; i++) {
    const r = 1.4 + (1.65 * i) / NR;
    const half = 0.62 - 0.12 * (i / NR); // 각도 폭(반)
    const pitch = 1.45 / r; // 뿌리일수록 비틀림 큼
    for (let j = 0; j <= NC; j++) {
      const t = j / NC - 0.5;
      const th = t * 2 * half;
      const y = -0.45 - t * pitch * 1.6 + 0.12 * Math.sin((j / NC) * Math.PI);
      pos.push(r * Math.cos(th), y, r * Math.sin(th));
    }
  }
  for (let i = 0; i < NR; i++)
    for (let j = 0; j < NC; j++) {
      const a = i * (NC + 1) + j;
      const b = a + NC + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function bladeGeometry(): THREE.BufferGeometry {
  const NT = 7;
  const NS = 12;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NT; i++) {
    const t = i / NT; // 크라운 → 밴드
    const ir = 3.0;
    const iy = 0.75 - 1.5 * t;
    const or = 1.25 + 1.5 * t;
    const oy = -0.25 - 1.95 * t;
    for (let j = 0; j <= NS; j++) {
      const s = j / NS; // 입구 → 출구
      let r = ir + (or - ir) * s;
      let y = iy + (oy - iy) * s;
      r -= 0.18 * Math.sin(Math.PI * s) * (1 - t);
      y -= 0.15 * Math.sin(Math.PI * s) * t;
      const th = Math.pow(s, 1.2) * (0.95 + 0.35 * t);
      pos.push(r * Math.cos(th), y, r * Math.sin(th));
    }
  }
  for (let i = 0; i < NT; i++)
    for (let j = 0; j < NS; j++) {
      const a = i * (NS + 1) + j;
      const b = a + NS + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 원주 배치 InstancedMesh: 로컬 +x가 반경 바깥을 향한다 */
function radialInstances(geo: THREE.BufferGeometry, mat: THREE.Material, n: number, r: number, y: number, tweak?: (k: number, obj: THREE.Object3D) => void): THREE.InstancedMesh {
  const im = new THREE.InstancedMesh(geo, mat, n);
  const o = new THREE.Object3D();
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    o.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    o.rotation.set(0, -a, 0);
    o.scale.set(1, 1, 1);
    tweak?.(k, o);
    o.updateMatrix();
    im.setMatrixAt(k, o.matrix);
  }
  im.castShadow = true;
  im.receiveShadow = true;
  return im;
}

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
const boxGeo = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (r: number, h: number, segs = 32, open = false) => new THREE.CylinderGeometry(r, r, h, segs, 1, open);

// ───────────────────────── 컷어웨이 재질 ─────────────────────────

/** 하류·우측 사분면(x > cx, z > cz)을 잘라내고 내부(뒷면)를 단면색으로 칠하는 재질 */
function cutMaterial(base: THREE.MeshStandardMaterial, planes: THREE.Plane[], section: number): THREE.MeshStandardMaterial {
  const m = base.clone();
  m.side = THREE.DoubleSide;
  m.clippingPlanes = planes;
  m.clipIntersection = true;
  m.clipShadows = true;
  const c = new THREE.Color(section);
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
       if (!gl_FrontFacing) gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(${c.r.toFixed(3)}, ${c.g.toFixed(3)}, ${c.b.toFixed(3)}), 0.78);`,
    );
  };
  m.customProgramCacheKey = () => `cut-${section}`;
  return m;
}

export interface UnitModel {
  group: THREE.Group;
  rotor: THREE.Group;
  gen: THREE.Group;
  vanes: THREE.Object3D[];
  opRing: THREE.Object3D;
  servoRods: THREE.Object3D[];
  statusRing: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  selectRing: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  pickParts: THREE.Object3D[];
  spiral: SpiralCurve;
  draft: THREE.CatmullRomCurve3;
  draftRadius: (u: number) => number;
  blockMat: THREE.MeshStandardMaterial;
  /** Blender GLB 설비로 핵심 부품 교체 (러너·가이드베인·스파이럴·발전기·MIV) */
  applyEquipment: (lib: EquipmentLibrary) => void;
  /** 절단 평면 [x, z]. setHalfSection(true)면 하류측 절반 전체를 잘라 축 단면을 보여준다 */
  setHalfSection: (on: boolean) => void;
}

/** 호기 1기 생성. worldX/worldZ = 호기 중심의 월드 좌표 (절단 평면 기준) */
export function buildUnitModel(worldX: number, worldZ: number, runner: 'francis' | 'kaplan' = 'francis'): UnitModel {
  const group = new THREE.Group();
  group.position.set(worldX, 0, worldZ);
  const planes = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), worldX), new THREE.Plane(new THREE.Vector3(0, 0, -1), worldZ)];
  const SEC_STEEL = 0xc2410c;
  const SEC_CONC = 0x6b6358;
  const C = {
    casing: cutMaterial(M.casing, planes, SEC_STEEL),
    casingDark: cutMaterial(M.casingDark, planes, SEC_STEEL),
    liner: cutMaterial(M.liner, planes, SEC_STEEL),
    concrete: cutMaterial(M.concrete, planes, SEC_CONC),
    genFrame: cutMaterial(M.genFrame, planes, SEC_STEEL),
    genCover: cutMaterial(M.genCover, planes, SEC_STEEL),
    lamination: cutMaterial(M.lamination, planes, 0x8a5a2b),
    copper: cutMaterial(M.copper, planes, 0x8a3b12),
    steelDark: cutMaterial(M.steelDark, planes, SEC_STEEL),
    yellow: cutMaterial(M.yellow, planes, 0x8a6a00),
    barrel: cutMaterial(M.barrel, planes, SEC_CONC),
    barrelBand: cutMaterial(M.barrelBand, planes, SEC_CONC),
    deck: cutMaterial(M.deck, planes, SEC_STEEL),
    white: cutMaterial(M.white, planes, 0x777777),
  };
  const T = TURB_Y;
  const G = GEN_Y;

  // ═════════ 토목: 호기 블록 + 수차 피트 ═════════
  const civil = new THREE.Group();
  group.add(civil);
  // 호기 블록은 별도 재질: 호기 선택 시 반투명으로 바꿔 스파이럴·피트를 보여준다
  const blockMat = cutMaterial(M.concrete, planes, SEC_CONC);
  mesh(boxGeo(24.6, 20.4, 26), blockMat, civil, 0, 10.2, 1);
  mesh(cyl(5.9, 20.4 - (T + 1.8), 48, true), C.concrete, civil, 0, (20.4 + T + 1.8) / 2, 0);
  // 피트 내 점검 통로(링 갤러리)와 사다리
  mesh(annulus(4.9, 5.9, 0.25), C.steelDark, civil, 0, 14.2, 0);
  for (let k = 0; k < 12; k++) mesh(boxGeo(0.06, 1.1, 0.06), C.yellow, civil, Math.cos((k / 12) * Math.PI * 2) * 5.0, 14.85, Math.sin((k / 12) * Math.PI * 2) * 5.0);
  const rail = new THREE.Mesh(new THREE.TorusGeometry(5.0, 0.05, 6, 64), C.yellow);
  rail.rotation.x = -Math.PI / 2;
  rail.position.y = 15.4;
  civil.add(rail);
  for (let y = 14.6; y < 20.4; y += 0.45) mesh(boxGeo(0.7, 0.06, 0.06), M.steelDark, civil, -5.5, y, -2.2);

  // ═════════ 스파이럴 케이싱 ═════════
  // distributor: 스파이럴·스테이링·헤드커버 묶음 (GLB spiral_casing 로 교체되는 슬롯)
  const distributor = new THREE.Group();
  group.add(distributor);
  const spiral = new SpiralCurve(4.4, 2.6, Math.PI * 1.86, T);
  mesh(
    varTube(spiral, (u) => spiral.radiusAt(u), 220, 36),
    C.casing,
    distributor,
  );
  // 용접 이음 띠 (단면이 줄어드는 세그먼트 표시)
  for (let k = 1; k < 16; k++) {
    const u = k / 16;
    const p = spiral.getPointAt(u);
    const r = spiral.radiusAt(u);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(r + 0.03, 0.06, 6, 36), C.casingDark);
    seam.position.copy(p);
    seam.lookAt(p.clone().add(spiral.getTangentAt(u)));
    distributor.add(seam);
  }
  // 입구 플랜지 (수압관로 접속)
  const inFl = mesh(cyl(2.95, 0.5, 40), M.casingDark, distributor, -SPIRAL_INLET_R, T, -0.6);
  inFl.rotation.x = Math.PI / 2;

  // ═════════ 배분기: 스테이링, 스테이베인, 가이드베인 ═════════
  mesh(annulus(3.85, 5.0, 0.35), C.casing, distributor, 0, T + 0.98);
  mesh(annulus(3.85, 5.0, 0.35), C.casing, distributor, 0, T - 0.98);
  const stayGeo = airfoil(1.0, 0.26, 1.6);
  const stays = radialInstances(stayGeo, C.casingDark, 16, 4.45, T, (k, o) => {
    const a = (k / 16) * Math.PI * 2;
    o.rotation.y = Math.PI / 2 - a - 0.45;
  });
  distributor.add(stays);

  const vanes: THREE.Object3D[] = [];
  const vaneSlots: THREE.Object3D[] = [];
  const gvGeo = airfoil(1.15, 0.2, 1.6);
  const stemGeo = cyl(0.09, 2.0, 10);
  const leverGeo = boxGeo(0.85, 0.14, 0.26);
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * Math.PI * 2;
    const pivot = new THREE.Object3D();
    pivot.position.set(Math.cos(a) * 3.62, T, Math.sin(a) * 3.62);
    pivot.userData.base = -a;
    // 피벗(회전) 아래 슬롯: GLB guide_vane 로 교체
    const vg = new THREE.Group();
    pivot.add(vg);
    mesh(gvGeo, M.machined, vg);
    mesh(stemGeo, M.steel, vg, 0, 1.75, 0);
    mesh(leverGeo, M.steelDark, vg, 0.35, 2.55, 0);
    group.add(pivot);
    vanes.push(pivot);
    vaneSlots.push(vg);
  }
  // 하부링(바텀링)
  mesh(annulus(3.0, 4.9, 0.4), C.casingDark, distributor, 0, T - 1.0);

  // ═════════ 헤드커버 + 조속링 + 서보모터 ═════════
  const headProfile: [number, number][] = [
    [1.35, 0.8],
    [4.95, 0.8],
    [4.95, 1.2],
    [4.3, 1.55],
    [2.3, 1.75],
    [1.35, 1.8],
    [1.35, 0.8],
  ];
  mesh(lathe(headProfile), C.casing, distributor, 0, T);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const rib = mesh(boxGeo(2.7, 0.5, 0.12), C.casingDark, distributor, Math.cos(a) * 3.2, T + 1.85, Math.sin(a) * 3.2);
    rib.rotation.y = -a;
  }
  // 헤드커버 볼트
  distributor.add(radialInstances(cyl(0.07, 0.25, 6), M.steelDark, 48, 4.75, T + 1.32));

  const opRing = new THREE.Group();
  opRing.position.y = T + 2.55;
  group.add(opRing);
  mesh(annulus(4.15, 4.6, 0.3), M.casingDark, opRing);
  // 링크 (조속링 → 가이드베인 레버)
  opRing.add(radialInstances(boxGeo(0.7, 0.1, 0.16), M.steel, 20, 4.05, 0, (k, o) => (o.rotation.y += 1.15)));
  const servoRods: THREE.Object3D[] = [];
  for (const deg of [125, 305]) {
    const a = (deg * Math.PI) / 180;
    const sv = new THREE.Group();
    sv.position.set(Math.cos(a) * 4.7, T + 2.55, Math.sin(a) * 4.7);
    sv.rotation.y = -a;
    const body = mesh(cyl(0.42, 2.6, 20), M.casingDark, sv, 0, 0, 2.3);
    body.rotation.x = Math.PI / 2;
    const cap = mesh(cyl(0.5, 0.25, 20), M.steelDark, sv, 0, 0, 3.65);
    cap.rotation.x = Math.PI / 2;
    const rod = new THREE.Group();
    const rodM = mesh(cyl(0.12, 1.3, 10), M.machined, rod, 0, 0, 0.65);
    rodM.rotation.x = Math.PI / 2;
    sv.add(rod);
    servoRods.push(rod);
    mesh(boxGeo(0.9, 1.1, 0.5), M.steelDark, sv, 0, 0, 3.9); // 피트벽 브래킷
    // 압유 배관
    const pipe = mesh(cyl(0.07, 2.4, 8), M.steel, sv, 0.4, 0.5, 2.3);
    pipe.rotation.x = Math.PI / 2;
    group.add(sv);
  }

  // ═════════ 러너 챔버 · 흡출관 ═════════
  mesh(cyl(3.12, 1.6, 48, true), C.liner, group, 0, T - 1.6);
  const draftPts = [
    new THREE.Vector3(0, T - 2.3, 0),
    new THREE.Vector3(0, 4.9, 0),
    new THREE.Vector3(0, 4.0, 1.3),
    new THREE.Vector3(0, 3.5, 3.8),
    new THREE.Vector3(0, 3.4, 10),
    new THREE.Vector3(0, 3.7, 20),
    new THREE.Vector3(0, 4.0, 28.5),
  ];
  const draft = new THREE.CatmullRomCurve3(draftPts, false, 'centripetal');
  const draftRadius = (u: number) => 2.9 + 0.5 * Math.min(1, u * 3) + 0.25 * u;
  mesh(varTube(draft, draftRadius, 120, 36), C.liner, group);
  // 흡출관 맨홀·보강링
  for (const u of [0.25, 0.45, 0.65, 0.85]) {
    const p = draft.getPointAt(u);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(draftRadius(u) + 0.05, 0.1, 6, 40), C.steelDark);
    ring.position.copy(p);
    ring.lookAt(p.clone().add(draft.getTangentAt(u)));
    group.add(ring);
  }

  // ═════════ 회전체: 러너 + 축계 + 발전기 회전자 ═════════
  const rotor = new THREE.Group();
  group.add(rotor);
  const crownProfile: [number, number][] = [
    [0.0, 1.25],
    [1.3, 1.25],
    [2.4, 1.0],
    [3.0, 0.85],
    [3.05, 0.75],
    [2.6, 0.5],
    [1.8, 0.25],
    [1.2, -0.3],
    [0.75, -1.0],
    [0.35, -1.8],
    [0.0, -2.1],
  ];
  // 러너 슬롯 (회전체 안, GLB runner_francis / runner_kaplan 로 교체)
  const runnerSlot = new THREE.Group();
  rotor.add(runnerSlot);
  if (runner === 'kaplan') {
    // 카플란: 허브 + 노즈콘 + 가동익 5매 (저낙차·대유량)
    const hubProfile: [number, number][] = [
      [0.0, 1.25],
      [1.35, 1.25],
      [1.45, 0.9],
      [1.45, -1.0],
      [1.2, -1.6],
      [0.75, -2.3],
      [0.3, -2.75],
      [0.0, -2.85],
    ];
    mesh(lathe(hubProfile, 48), M.bronze, runnerSlot, 0, T);
    const kb = kaplanBladeGeometry();
    for (let k = 0; k < 5; k++) {
      const b = mesh(kb, M.bronze, runnerSlot, 0, T);
      b.rotation.y = (k / 5) * Math.PI * 2;
    }
    runnerSlot.add(radialInstances(cyl(0.38, 0.3, 16), M.machined, 5, 1.42, T - 0.2, (_k, o) => o.rotateZ(Math.PI / 2)));
  } else {
    mesh(lathe(crownProfile, 56), M.bronze, runnerSlot, 0, T);
    const bandProfile: [number, number][] = [
      [3.05, -0.75],
      [2.98, -1.5],
      [2.85, -2.25],
      [2.7, -2.25],
      [2.82, -1.5],
      [2.9, -0.75],
      [3.05, -0.75],
    ];
    mesh(lathe(bandProfile, 56), M.bronze, runnerSlot, 0, T);
    const blade = bladeGeometry();
    for (let k = 0; k < 15; k++) {
      const b = mesh(blade, M.bronze, runnerSlot, 0, T);
      b.rotation.y = (k / 15) * Math.PI * 2;
    }
  }
  // 러너 커플링 플랜지 + 볼트
  mesh(cyl(1.6, 0.45, 40), M.machined, runnerSlot, 0, T + 1.5);
  runnerSlot.add(radialInstances(cyl(0.1, 0.65, 8), M.steelDark, 12, 1.3, T + 1.55));
  // 수차축 / 커플링 / 발전기축
  mesh(cyl(0.9, 13 - (T + 1.7), 32), M.machined, rotor, 0, (13 + T + 1.7) / 2);
  mesh(cyl(1.55, 0.5, 40), M.machined, rotor, 0, 12.85);
  mesh(cyl(1.55, 0.5, 40), M.machined, rotor, 0, 13.4);
  rotor.add(radialInstances(cyl(0.1, 1.4, 8), M.steelDark, 12, 1.25, 13.1));
  mesh(cyl(0.95, G + 12.2 - 13.6, 32), M.machined, rotor, 0, (G + 12.2 + 13.6) / 2);
  mesh(boxGeo(0.12, 16, 0.3), M.yellow, rotor, 0.95, 18, 0); // 회전 확인 마킹

  // 수차 가이드베어링 · 축봉수 장치 (고정)
  mesh(cyl(1.45, 0.6, 32), M.steelDark, group, 0, T + 2.1);
  mesh(cyl(1.95, 1.2, 32), M.casingDark, group, 0, T + 3.1);
  mesh(cyl(2.3, 0.3, 32), M.steelDark, group, 0, T + 3.85);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const st = mesh(boxGeo(2.9, 0.35, 0.3), M.steelDark, group, Math.cos(a) * 3.3, T + 3.1, Math.sin(a) * 3.3);
    st.rotation.y = -a;
  }
  // 하부 브래킷 (발전기 아래, 하부 가이드베어링)
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
    const arm = mesh(boxGeo(4.4, 0.9, 0.5), M.genFrame, group, Math.cos(a) * 3.6, 19.3, Math.sin(a) * 3.6);
    arm.rotation.y = -a;
  }
  mesh(cyl(1.7, 1.2, 32), M.genFrame, group, 0, 19.3);

  // ═════════ 발전기 (고정자 · 상부 구조) ═════════
  const gen = new THREE.Group();
  group.add(gen);
  // 고정자 프레임
  mesh(cyl(8.3, 7, 48, true), C.genFrame, gen, 0, G + 3.7);
  mesh(annulus(7.55, 8.75, 0.35), C.genFrame, gen, 0, G + 7.25);
  mesh(annulus(7.55, 8.75, 0.35), C.genFrame, gen, 0, G + 0.35);
  gen.add(radialInstances(boxGeo(0.55, 6.6, 0.22), C.genFrame, 24, 8.5, G + 3.75));
  gen.add(radialInstances(boxGeo(1.2, 0.35, 0.9), C.steelDark, 12, 8.8, G + 0.18)); // 솔플레이트
  // 적층 철심 (안쪽 면 + 바깥 면)
  mesh(cyl(6.95, 5.0, 64, true), C.lamination, gen, 0, G + 3.7);
  mesh(cyl(7.75, 5.0, 64, true), C.lamination, gen, 0, G + 3.7);
  mesh(annulus(6.95, 7.75, 0.08), C.steelDark, gen, 0, G + 6.2);
  mesh(annulus(6.95, 7.75, 0.08), C.steelDark, gen, 0, G + 1.2);
  // 권선 단부 (바스켓형 코일 엔드) 상·하
  const coilGeo = boxGeo(0.1, 0.95, 0.32);
  for (const [y, tilt] of [
    [G + 0.75, 0.55],
    [G + 6.65, -0.55],
  ] as const) {
    gen.add(
      radialInstances(coilGeo, C.copper, 120, 7.3, y, (k, o) => {
        o.rotateX(k % 2 ? tilt : -tilt);
      }),
    );
    const ringBus = new THREE.Mesh(new THREE.TorusGeometry(7.95, 0.12, 8, 72), C.copper);
    ringBus.rotation.x = -Math.PI / 2;
    ringBus.position.y = y + (tilt > 0 ? -0.35 : 0.35);
    gen.add(ringBus);
  }
  // 공기냉각기 8기
  gen.add(
    radialInstances(boxGeo(0.9, 4.4, 2.6), C.steelDark, 8, 9.0, G + 3.7, (k, o) => {
      o.rotation.y += Math.PI / 8 / 1;
    }),
  );
  gen.add(radialInstances(cyl(0.12, 4.6, 8), C.copper, 16, 9.55, G + 3.7)); // 냉각수 배관
  // ── 발전기 배럴 하우징 (실사: 바닥 위 원통형 외함 + 상부 데크 + 흰 난간) ──
  const BR = 9.95;
  const BH = 7.45;
  mesh(cyl(BR, BH - 0.9, 72, true), C.barrel, gen, 0, G + 0.9 + (BH - 0.9) / 2);
  mesh(cyl(BR + 0.05, 0.9, 72, true), C.barrelBand, gen, 0, G + 0.45); // 하부 걸레받이 띠
  gen.add(radialInstances(boxGeo(0.06, 0.45, 1.3), C.steelDark, 24, BR + 0.06, G + 0.45)); // 통풍 그릴
  mesh(annulus(BR - 0.1, BR + 0.25, 0.3), C.barrelBand, gen, 0, G + BH - 0.15); // 상단 테두리
  // 상부 데크 (체커 플레이트)
  mesh(annulus(2.6, BR, 0.25), C.deck, gen, 0, G + BH);
  // 데크 난간 (상·중간 레일 + 지주)
  for (const dy of [1.1, 0.55]) {
    const r = new THREE.Mesh(new THREE.TorusGeometry(BR - 0.35, 0.055, 6, 96), C.white);
    r.rotation.x = -Math.PI / 2;
    r.position.y = G + BH + dy;
    gen.add(r);
  }
  gen.add(radialInstances(cyl(0.05, 1.1, 6), C.white, 40, BR - 0.35, G + BH + 0.6));
  // 상부 브래킷: 데크에서 중앙 허브로 휘어 올라가는 암 8개 (파란 도장)
  const armShape = new THREE.Shape();
  armShape.moveTo(2.0, 3.2);
  armShape.lineTo(2.0, 0.6);
  armShape.lineTo(BR - 0.9, 0.12);
  armShape.lineTo(BR - 0.9, 0.75);
  armShape.quadraticCurveTo(5.0, 1.0, 2.6, 3.2);
  armShape.closePath();
  const armGeo = new THREE.ExtrudeGeometry(armShape, { depth: 0.75, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2, curveSegments: 12 });
  armGeo.translate(0, 0, -0.375);
  for (let k = 0; k < 8; k++) {
    const arm = mesh(armGeo, M.bracket, gen, 0, G + BH, 0);
    arm.rotation.y = -((k / 8) * Math.PI * 2 + Math.PI / 8);
  }
  // 허브 (추력베어링 하우징)
  mesh(cyl(2.4, 3.3, 48), M.bracket, gen, 0, G + BH + 1.75);
  mesh(cyl(2.7, 0.35, 48), M.steelDark, gen, 0, G + BH + 3.5);
  // 여자기 · 슬립링 하우징 + 상단 콘
  const EX = G + BH + 3.7;
  mesh(cyl(1.9, 2.0, 40), M.genCover, gen, 0, EX + 1.0);
  gen.add(
    radialInstances(boxGeo(0.05, 1.3, 0.4), M.steelDark, 16, 1.92, EX + 1.0, (_k, o) => {
      o.rotation.y += Math.PI / 2;
    }),
  );
  mesh(new THREE.CylinderGeometry(0.5, 1.6, 1.6, 32), M.cone, gen, 0, EX + 2.8);
  mesh(cyl(0.25, 0.8, 12), M.steelDark, gen, 0, EX + 4.0);
  // 데크로 오르는 계단 (−x 측)
  const stair = new THREE.Group();
  stair.position.set(-BR - 0.2, G, -4.5);
  gen.add(stair);
  const steps = 14;
  for (let i = 0; i < steps; i++) mesh(boxGeo(1.1, 0.08, 0.32), M.deck, stair, -0.6 - (steps - i) * 0.27, (i + 1) * (BH / steps), 0);
  const runLen = Math.hypot(steps * 0.27, BH);
  for (const dz of [-0.6, 0.6]) {
    const str = mesh(boxGeo(runLen, 0.3, 0.06), M.steelDark, stair, -0.6 - (steps * 0.27) / 2, BH / 2, dz);
    str.rotation.z = -Math.atan2(BH, steps * 0.27);
    const hrl = mesh(boxGeo(runLen, 0.06, 0.06), M.white, stair, -0.6 - (steps * 0.27) / 2, BH / 2 + 1.0, dz);
    hrl.rotation.z = str.rotation.z;
  }
  // 명판·점검구
  mesh(boxGeo(0.05, 1.0, 1.8), M.machined, gen, -10.0, G + 4.5, 2.5);
  mesh(boxGeo(1.4, 2.2, 0.08), M.barrelBand, gen, 0, G + 2.0, -10.0); // 점검문
  // 지금까지의 하우징 부품을 슬롯으로 묶는다 (GLB gen_housing 으로 교체, 상태 링은 슬롯 밖)
  const housingSlot = new THREE.Group();
  housingSlot.add(...gen.children);
  gen.add(housingSlot);

  // ═════════ 발전기 회전자 ═════════
  const rotorBase = rotor.children.length;
  mesh(cyl(6.1, 5.6, 64, true), M.steelDark, rotor, 0, G + 3.7);
  mesh(annulus(5.3, 6.1, 0.2), M.steelDark, rotor, 0, G + 6.5);
  mesh(annulus(5.3, 6.1, 0.2), M.steelDark, rotor, 0, G + 0.9);
  rotor.add(radialInstances(boxGeo(0.45, 4.8, 0.85), M.pole, 28, 6.35, G + 3.7)); // 자극 몸체
  rotor.add(radialInstances(boxGeo(0.4, 4.3, 1.15), M.copper, 28, 6.4, G + 3.7)); // 계자 코일
  rotor.add(radialInstances(boxGeo(0.16, 5.0, 1.25), M.steel, 28, 6.75, G + 3.7)); // 자극편
  rotor.add(radialInstances(boxGeo(0.3, 0.3, 0.3), M.copper, 28, 6.0, G + 6.3, (_k, o) => o.rotateY(Math.PI / 28))); // 극간 접속
  // 스파이더 (허브 + 암 8개)
  mesh(cyl(1.7, 5.4, 32), M.steel, rotor, 0, G + 3.7);
  rotor.add(radialInstances(boxGeo(4.0, 4.8, 0.32), M.steel, 8, 3.65, G + 3.7));
  // 브레이크 링
  mesh(annulus(5.0, 5.9, 0.25), M.machined, rotor, 0, G + 0.6);
  // 팬 블레이드 (상부)
  rotor.add(radialInstances(boxGeo(1.0, 0.6, 0.08), M.steel, 24, 5.7, G + 6.85, (_k, o) => o.rotateY(0.6)));
  // 발전기 회전자 부품을 슬롯으로 묶는다 (GLB gen_rotor 로 교체)
  const genRotorSlot = new THREE.Group();
  genRotorSlot.add(...rotor.children.slice(rotorBase));
  rotor.add(genRotorSlot);

  // 상태 링 / 선택 링
  const statusRing = new THREE.Mesh(new THREE.TorusGeometry(10.05, 0.2, 10, 96), new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.5 }));
  statusRing.rotation.x = -Math.PI / 2;
  statusRing.position.y = G + 6.9;
  gen.add(statusRing);
  const selectRing = new THREE.Mesh(new THREE.TorusGeometry(11.6, 0.35, 8, 96), new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.9 }));
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.position.y = G + 0.3;
  selectRing.visible = false;
  group.add(selectRing);

  // ═════════ 주입구 밸브 (MIV, 스파이럴 상류) ═════════
  const miv = new THREE.Group();
  miv.position.set(-SPIRAL_INLET_R, T, -15.5);
  group.add(miv);
  const body = mesh(new THREE.SphereGeometry(3.3, 32, 20), M.casing, miv);
  body.scale.set(1, 1, 0.8);
  for (const z of [-2.7, 2.7]) {
    const fl = mesh(cyl(3.2, 0.55, 40), M.casingDark, miv, 0, 0, z);
    fl.rotation.x = Math.PI / 2;
  }
  const trunnion = mesh(cyl(0.7, 8, 20), M.steelDark, miv, 0, 0, 0);
  trunnion.rotation.z = Math.PI / 2;
  const lever = mesh(boxGeo(0.4, 3.5, 0.8), M.steelDark, miv, 4.05, 1.6, 0);
  lever.rotation.x = -0.4;
  const mServo = mesh(cyl(0.45, 3.2, 16), M.casingDark, miv, 4.05, 3.6, -1.6);
  mServo.rotation.x = 1.0;
  mesh(boxGeo(1.6, 0.8, 1.0), M.red, miv, 0, 3.6, 0); // 바이패스 밸브

  // ═════════ 보조 설비 (발전기실 바닥) ═════════
  const aux = new THREE.Group();
  aux.position.y = G;
  group.add(aux);
  // 조속기: 압유탱크 + 캐비닛 + 펌프
  mesh(cyl(0.85, 3.2, 24), M.tank, aux, -10.6, 1.9, -9.0);
  mesh(new THREE.SphereGeometry(0.85, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.tank, aux, -10.6, 3.5, -9.0);
  mesh(boxGeo(2.2, 2.3, 1.1), M.cabinet, aux, -10.6, 1.15, -11.4);
  mesh(boxGeo(1.0, 0.6, 0.05), M.screen, aux, -10.6, 1.65, -10.83);
  mesh(boxGeo(1.6, 1.0, 1.4), M.tank, aux, -8.4, 0.5, -11.2);
  mesh(boxGeo(0.12, 0.12, 0.12), M.ledGreen, aux, -11.4, 2.05, -10.83);
  // 여자 캐비닛 3면
  for (let k = 0; k < 3; k++) {
    mesh(boxGeo(1.2, 2.3, 0.9), M.cabinet, aux, 6.6 + k * 1.25, 1.15, -11.6);
    mesh(boxGeo(0.9, 0.4, 0.04), M.screen, aux, 6.6 + k * 1.25, 1.8, -11.13);
    mesh(boxGeo(0.1, 0.1, 0.05), k === 1 ? M.red : M.ledGreen, aux, 6.95 + k * 1.25, 2.15, -11.13);
  }
  // 현장 제어반 (데스크 + 모니터 2)
  const desk = new THREE.Group();
  desk.position.set(-11.2, 0, 7.5);
  desk.rotation.y = Math.PI / 2;
  aux.add(desk);
  mesh(boxGeo(2.6, 0.9, 1.0), M.cabinet, desk, 0, 0.45, 0);
  for (const dx of [-0.6, 0.6]) {
    const scr = mesh(boxGeo(1.0, 0.65, 0.06), M.screen, desk, dx, 1.35, 0.15);
    scr.rotation.x = -0.15;
  }

  const pickParts = [distributor, gen, rotor, civil, miv];

  /** Blender GLB 설비로 절차 모델을 교체 (equipment.ts). 절단 재질은 이 호기의 절단 평면을 쓴다 */
  const applyEquipment = (lib: EquipmentLibrary) => {
    const cutCache = new Map<string, THREE.Material>();
    const prep = (name: string) => {
      const obj = instantiate(lib, name);
      obj?.traverse((o) => {
        const m = o as THREE.Mesh;
        const sec = o.userData.cut as number | undefined;
        if (!m.isMesh || sec === undefined) return;
        const base = m.material as THREE.MeshStandardMaterial;
        const key = `${base.uuid}-${sec}`;
        let cm = cutCache.get(key);
        if (!cm) cutCache.set(key, (cm = cutMaterial(base, planes, sec)));
        m.material = cm;
      });
      return obj;
    };
    const swap = (slot: THREE.Object3D, name: string) => {
      const obj = prep(name);
      if (obj) replaceChildren(slot, obj);
    };
    swap(runnerSlot, runner === 'kaplan' ? 'runner_kaplan' : 'runner_francis');
    swap(distributor, 'spiral_casing');
    swap(genRotorSlot, 'gen_rotor');
    swap(housingSlot, 'gen_housing');
    swap(miv, 'miv');
    for (const vs of vaneSlots) swap(vs, 'guide_vane');
  };

  return {
    group,
    rotor,
    gen,
    vanes,
    opRing,
    servoRods,
    statusRing,
    selectRing,
    pickParts,
    spiral,
    draft,
    draftRadius,
    blockMat,
    applyEquipment,
    setHalfSection: (on) => {
      // x 평면을 무한히 밀어내면 z 평면만 남아 하류측 절반이 잘린다 (정면에서도 내부가 보임)
      planes[0].constant = on ? -1e6 : worldX;
    },
  };
}
