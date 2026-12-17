/**
 * MapLibre 커스텀 레이어: 지도 위에 Three.js로 충주댐 3D 모델을 올린다.
 * 형상·배치는 충주댐 실사 사진과 위성영상을 참고했다.
 *   - 콘크리트 중력식 댐 본체 (블록 이음·풍화 자국 텍스처, 양안으로 갈수록 기초가 높아지는 계단식 블록)
 *   - 댐 중앙~우안: 여수로 수문 6문(높은 피어·권양기실), 오지 월류부, 급경사 방류면
 *   - 하류: 도류벽으로 둘러싸인 긴 감세지 (남서쪽으로 약 8° 틀어짐)
 *   - 여수로 좌측(북동) 취수탑 4기 + 하류면을 따라 내려오는 콘크리트 피복 수압관로 4조
 *   - 댐 직하류 철구조 개폐소, 감세지 옆 길이 약 120m의 발전소 건물
 *   - 물: GLSL 셰이더 (여수로 급류, 감세지 난류·물보라, 방수로 용승 거품, 하류 하천)
 *
 * 좌표계
 *  - 로컬 원점: 댐 축 중앙 (OSM 좌표), 높이 = 댐 기초 표고(EL.50m)
 *  - 로컬 +X(u): 댐 축 방향(남서쪽), +Z(w): 하류(북서쪽), +Y: 위. 단위 m
 *
 * 공개 DEM(약 30m)은 댐·감세지 주변을 뭉개 실제보다 수십 m 높게 표현하므로
 * 모델은 실제 표고로 그리고, 지형보다 항상 앞에 보이도록 깊이 버퍼를 비운 뒤 렌더링한다.
 */
import { MercatorCoordinate, type Map as MLMap } from 'maplibre-gl';
import * as THREE from 'three';
import { SITES, type PlantSnapshot } from '@hydro/shared';
import { unitColor } from '../../ui/format';
import { SprayEmitter, createWaterMaterial, type WaterMaterial } from '../../water/waterMaterials';
import { DamFrame, modelInView, pickModel, sharedMapRenderer, type DamLayer, type SiteMap } from '../damFrame';
import { SpillRise } from '../../spillRise';
import { HIDDEN, collectSlot, instantiate, loadEquipment, replaceChildren, useOutdoorReflections } from '../../equipment';

const PLANT = SITES.chungju;
const damFrame = new DamFrame(PLANT);


// ───────────── 배치 (위성영상·실사 기준, 단위 m, y = 표고 − EL.50) ─────────────
const D = PLANT.dam;
const SP = PLANT.spillway;
/** 지도 표시용: 하류 물 모델링을 시뮬레이터 하류 수위보다 이만큼 낮게 그린다 (m) */
const TAIL_DROP = 10;
const H = D.height;
const HW = D.crestWidth / 2;
const L = damFrame.length;
const PIER = 5;
const SP_TOTAL = SP.gates * SP.gateWidth + (SP.gates + 1) * PIER;
export const LAYOUT = {
  spill0: 20, // 여수로 범위 (u)
  spill1: 20 + SP_TOTAL,
  spillCrestY: SP.crestEL - D.baseEL,
  penstockU: [-46, -31, -16, -1],
  powerhouse: { u0: -84, u1: 24, w0: 112, w1: 150 },
  switchyard: { u0: -96, u1: 16, w0: 80, w1: 108 },
  beaconU: [-70, -43, -16, 11],
  /** 양안 쪽으로 기초가 높아지기 시작하는 u (계곡 폭) */
  valley: [-95, 150] as [number, number],
  yard: 22, // 발전소 부지 지반 (EL.72m, 추정)
  basinFloor: 6,
  basinLen: 320,
  basinSkew: 0.14, // rad, 감세지가 남서쪽으로 틀어진 각
};
const SP_C = (LAYOUT.spill0 + LAYOUT.spill1) / 2;

/** 하류면 w 좌표 (y: 기초로부터 높이) */
const faceW = (y: number) => HW + D.downstreamSlope * (H - 8 - y);
const SLOPE_ANGLE = Math.atan(1 / D.downstreamSlope);

/** u 위치의 기초 높이 (계곡 중앙 0 → 양안으로 상승) */
function foundationY(u: number): number {
  const [a, b] = LAYOUT.valley;
  if (u < a) return Math.min(H - 12, ((a - u) / (a + L / 2)) * (H - 12));
  if (u > b) return Math.min(H - 12, ((u - b) / (L / 2 - b)) * (H - 12));
  return 0;
}

/** 60m(블록 4개) × 하류면 전체 높이를 나타내는 절차적 콘크리트 텍스처 */
function damFaceTexture(): THREE.Texture {
  const W = 512;
  const Hh = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const g = c.getContext('2d')!;
  g.fillStyle = '#b4afa3';
  g.fillRect(0, 0, W, Hh);
  for (let i = 0; i < 2500; i++) {
    const v = 150 + Math.random() * 60;
    g.fillStyle = `rgba(${v},${v - 4},${v - 12},${0.05 + Math.random() * 0.08})`;
    g.fillRect(Math.random() * W, Math.random() * Hh, 2 + Math.random() * 6, 2 + Math.random() * 6);
  }
  for (let y = 0; y < Hh; y += 6) {
    g.fillStyle = 'rgba(90,85,78,0.08)';
    g.fillRect(0, y, W, 1);
  }
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * W;
    const w = 2 + Math.random() * 10;
    const len = Hh * (0.3 + Math.random() * 0.7);
    const y0 = Math.random() < 0.6 ? 0 : Math.random() * Hh * 0.4;
    const grad = g.createLinearGradient(0, y0, 0, y0 + len);
    const dark = Math.random() < 0.75;
    grad.addColorStop(0, dark ? 'rgba(60,58,52,0.28)' : 'rgba(235,232,222,0.25)');
    grad.addColorStop(1, 'rgba(60,58,52,0)');
    g.fillStyle = grad;
    g.fillRect(x, y0, w, len);
  }
  const wet = g.createLinearGradient(0, Hh * 0.7, 0, Hh);
  wet.addColorStop(0, 'rgba(70,72,60,0)');
  wet.addColorStop(1, 'rgba(70,72,60,0.35)');
  g.fillStyle = wet;
  g.fillRect(0, 0, W, Hh);
  for (let k = 0; k < 4; k++) {
    const x = (k * W) / 4;
    g.fillStyle = 'rgba(40,38,34,0.55)';
    g.fillRect(x, 0, 2, Hh);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(x + 2, 0, 2, Hh);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function createDamLayer(getData: () => PlantSnapshot | null): DamLayer {
  let map: MLMap;
  let renderer: THREE.WebGLRenderer;
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const modelMatrix = new THREE.Matrix4();
  let active = true;
  let altitude: number = D.baseEL;
  let last = performance.now();
  let drawn = false; // 마지막 프레임에 모델을 그렸는지 (안 그렸으면 피킹도 하지 않음)

  // ── 루트: 로컬(u, y, w) → three 월드(x=east, y=up, z=south) ──
  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  root.matrix.makeBasis(
    new THREE.Vector3(damFrame.axis[0], 0, -damFrame.axis[1]),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(damFrame.down[0], 0, -damFrame.down[1]),
  );
  scene.add(root);
  scene.add(new THREE.HemisphereLight(0xe0ecfa, 0x4a4334, 1.5));
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.3);
  sun.position.set(-150, 300, 220);
  scene.add(sun);

  const M = {
    concrete: new THREE.MeshStandardMaterial({ color: 0xbcb7ab, roughness: 0.93 }),
    concreteLight: new THREE.MeshStandardMaterial({ color: 0xd3cfc5, roughness: 0.9 }),
    concreteDark: new THREE.MeshStandardMaterial({ color: 0x8d887e, roughness: 0.95 }),
    face: new THREE.MeshStandardMaterial({ map: damFaceTexture(), roughness: 0.95 }),
    road: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.6 }),
    whiteShade: new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.65 }),
    window: new THREE.MeshStandardMaterial({ color: 0x1c3550, roughness: 0.25, metalness: 0.3, emissive: 0x0b2440, emissiveIntensity: 0.4 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.6, roughness: 0.45 }),
    gate: new THREE.MeshStandardMaterial({ color: 0x5a6b78, metalness: 0.55, roughness: 0.45, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.9 }),
    trafo: new THREE.MeshStandardMaterial({ color: 0x7c8a74, roughness: 0.55, metalness: 0.25 }),
    roofRed: new THREE.MeshStandardMaterial({ color: 0x9a3a2e, roughness: 0.7 }),
    roofGreen: new THREE.MeshStandardMaterial({ color: 0x5c9a84, roughness: 0.6 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x9a9b94, roughness: 0.95 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x6e6a5e, roughness: 1 }),
  };
  for (const [k, m] of Object.entries(M)) m.name = k;

  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  /** (w, y) 단면 Shape을 u 방향으로 u0~u1 만큼 압출 */
  const extrudeSection = (shape: THREE.Shape, u0: number, u1: number, m: THREE.Material, parent: THREE.Object3D) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: u1 - u0, bevelEnabled: false });
    g.rotateY(-Math.PI / 2); // shape x → +z(w), extrude → -x
    g.translate(u1, 0, 0);
    const mesh = new THREE.Mesh(g, m);
    parent.add(mesh);
    return mesh;
  };

  // ↓ 댐 본체 · 마루 · 여수로 피어·권양기실 → 슬롯 'dam' (GLB chungju_dam 으로 교체, 수문은 제외)
  const damStart = root.children.length;
  // ── 댐 본체: 10m 블록 단위로 기초 높이를 달리해 양안 지형에 맞춘다 ──
  {
    const slopeLen = (H - 8) / Math.sin(SLOPE_ANGLE);
    const segs: [number, number][] = [];
    for (let u = -L / 2; u < LAYOUT.spill0 - 0.01; u += 10) segs.push([u, Math.min(u + 10, LAYOUT.spill0)]);
    for (let u = LAYOUT.spill1; u < L / 2 - 0.01; u += 10) segs.push([u, Math.min(u + 10, L / 2)]);
    for (const [u0, u1] of segs) {
      const yb = Math.min(foundationY((u0 + u1) / 2), H - 10);
      const s = new THREE.Shape();
      s.moveTo(-HW - 3, yb);
      s.lineTo(faceW(yb), yb);
      s.lineTo(HW, H - 8);
      s.lineTo(HW, H);
      s.lineTo(-HW, H);
      s.closePath();
      extrudeSection(s, u0, u1, M.concrete, root);
      // 하류면 텍스처 판
      const len = (H - 8 - yb) / Math.sin(SLOPE_ANGLE);
      const g = new THREE.PlaneGeometry(u1 - u0, len);
      const uv = g.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setX(i, (u0 + uv.getX(i) * (u1 - u0)) / 60);
        uv.setY(i, 1 - (1 - uv.getY(i)) * (len / slopeLen));
      }
      const m = new THREE.Mesh(g, M.face);
      m.rotation.x = -(Math.PI / 2 - SLOPE_ANGLE);
      const yMid = (H - 8 + yb) / 2;
      m.position.set((u0 + u1) / 2, yMid + 0.12 * Math.cos(SLOPE_ANGLE), faceW(yMid) + 0.12 * Math.sin(SLOPE_ANGLE));
      root.add(m);
      // 기초 암반 (블록 하부를 지형과 이어 줌)
      if (yb > 2) box(u1 - u0, yb, faceW(yb) + HW + 20, M.rock, (u0 + u1) / 2, yb / 2 - 0.5, (faceW(yb) - HW - 3) / 2 + 4, root);
    }

    // 월류부: 오지(ogee) 마루
    const yc = LAYOUT.spillCrestY;
    const og = new THREE.Shape();
    og.moveTo(-HW - 3, 0);
    og.lineTo(faceW(0), 0);
    og.lineTo(faceW(yc - 4), yc - 4);
    og.quadraticCurveTo(faceW(yc) - 4, yc + 1.5, 0, yc + 2);
    og.quadraticCurveTo(-4, yc + 2, -HW, yc - 1);
    og.closePath();
    extrudeSection(og, LAYOUT.spill0, LAYOUT.spill1, M.concreteLight, root);
  }

  // ── 마루: 도로, 난간, 가로등, 관리동 ──
  {
    box(L, 0.5, D.crestWidth - 2, M.road, 0, H + 0.25, 0, root);
    for (const w of [-HW + 0.3, HW - 0.3]) box(L, 1.3, 0.45, M.concreteLight, 0, H + 0.9, w, root);
    for (let u = -L / 2 + 10; u < L / 2; u += 24) {
      if (u > LAYOUT.spill0 - 4 && u < LAYOUT.spill1 + 4) continue;
      box(0.35, 7, 0.35, M.steel, u, H + 3.5, HW - 0.6, root);
      box(1.8, 0.35, 0.6, M.white, u - 0.7, H + 7, HW - 0.6, root);
    }
    box(16, 6, 10, M.white, -L / 2 - 14, H + 3, -14, root);
    box(17, 1.2, 11, M.roofRed, -L / 2 - 14, H + 6.6, -14, root);
  }

  // ── 여수로: 피어, 권양기실, 레디얼 게이트, 교량 ──
  const gates: THREE.Mesh[] = [];
  const trafos: THREE.Group[] = [];
  {
    const yc = LAYOUT.spillCrestY;
    const top = H + 15;
    for (let i = 0; i <= SP.gates; i++) {
      const u = LAYOUT.spill0 + PIER / 2 + i * (SP.gateWidth + PIER);
      const pier = new THREE.Shape();
      pier.moveTo(-HW - 4, yc - 6);
      pier.lineTo(-HW - 7, yc + 4);
      pier.lineTo(-HW - 4, top);
      pier.lineTo(14, top);
      pier.lineTo(24, yc + 6);
      pier.lineTo(faceW(yc - 8), yc - 8);
      pier.closePath();
      extrudeSection(pier, u - PIER / 2, u + PIER / 2, M.concreteLight, root);
      box(PIER + 1.5, 5, 9, M.white, u, top + 2.5, 4, root);
      box(PIER + 2, 0.6, 9.6, M.roofGreen, u, top + 5.2, 4, root);
      for (const k of [-1, 1]) box(0.1, 1.6, 6, M.window, u + k * (PIER / 2 + 0.76), top + 2.8, 4, root);
      if (i < SP.gates) {
        const uc = u + (SP.gateWidth + PIER) / 2;
        const gate = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, SP.gateWidth - 0.4, 24, 1, true, Math.PI * 0.58, Math.PI * 0.36), M.gate);
        gate.rotation.z = Math.PI / 2;
        gate.position.set(uc, yc + 7, 14);
        gate.userData.baseY = yc + 7;
        root.add(gate);
        gates.push(gate);
      }
    }
    box(SP_TOTAL, 1.6, 8, M.concreteLight, SP_C, H, 0, root);
    box(SP_TOTAL, 1.4, 4, M.concreteLight, SP_C, top - 0.7, 10, root);
    for (const w of [-4, 4]) box(SP_TOTAL, 1.1, 0.4, M.concreteLight, SP_C, H + 1.3, w, root);
  }

  const damSlot = collectSlot(root, damStart, 'dam', (c) => gates.includes(c as THREE.Mesh));

  // ── 취수탑 4기 (마루 위로 솟은 블록) ──
  for (const u of LAYOUT.penstockU) {
    box(11, 34, 16, M.concrete, u, H - 3, -7, root);
    box(11.6, 1, 16.6, M.concreteDark, u, H + 14.5, -7, root);
    box(7, 5, 9, M.white, u, H + 17.5, -8, root);
    box(7.4, 0.6, 9.4, M.concreteDark, u, H + 20.3, -8, root);
    box(0.1, 1.6, 5, M.window, u + 3.55, H + 18, -8, root);
  }

  // ── 수압관로 (콘크리트 피복, 하류면 위로 돌출 → 부지로 진입) ──
  const YARD = LAYOUT.yard;
  for (const u of LAYOUT.penstockU) {
    const yTop = 64;
    const t = 4.5;
    const nx = Math.sin(SLOPE_ANGLE);
    const ny = Math.cos(SLOPE_ANGLE);
    const sh = new THREE.Shape();
    sh.moveTo(faceW(yTop) - 0.5, yTop);
    sh.lineTo(faceW(yTop) + t * nx, yTop + t * ny);
    sh.lineTo(faceW(YARD) + t * nx, YARD + t * ny);
    sh.lineTo(faceW(YARD) + 10, YARD + 1);
    sh.lineTo(faceW(YARD) + 10, YARD - 2);
    sh.lineTo(faceW(YARD) - 0.5, YARD - 2);
    sh.closePath();
    extrudeSection(sh, u - 4.2, u + 4.2, M.concreteLight, root);
  }

  // ── 발전소 부지 (성토 블록) + 개폐소 ──
  {
    const p = LAYOUT.powerhouse;
    const sy = LAYOUT.switchyard;
    const u0 = Math.min(p.u0, sy.u0) - 6;
    const u1 = p.u1 + 2;
    const w0 = faceW(YARD) - 2;
    const w1 = p.w1;
    box(u1 - u0, YARD, w1 - w0, M.pad, (u0 + u1) / 2, YARD / 2, (w0 + w1) / 2, root);
    // 부지 앞(하류) 옹벽
    box(u1 - u0, YARD - 4, 1.2, M.concreteDark, (u0 + u1) / 2, (YARD - 4) / 2 + 4, w1 + 0.6, root);

    const parts: THREE.Matrix4[] = [];
    const add = (x: number, y: number, z: number, sx: number, sy2: number, sz: number) =>
      parts.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy2, sz)));
    const hgt = 13;
    for (let u = sy.u0 + 4; u <= sy.u1 - 3; u += 11) {
      for (let w = sy.w0 + 3; w <= sy.w1 - 2; w += 9) {
        add(u, YARD + hgt / 2, w, 0.5, hgt, 0.5);
        add(u, YARD + hgt, w + 4.5, 0.4, 0.4, 9);
        add(u + 5.5, YARD + hgt, w, 11, 0.4, 0.4);
        add(u + 5.5, YARD + hgt * 0.65, w, 11, 0.25, 0.25);
        add(u, YARD + hgt * 0.5, w + 4.5, 0.25, 0.25, 9);
        add(u + 3, YARD + 3, w + 3, 1.2, 5, 1.2);
      }
    }
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), M.steel, parts.length);
    parts.forEach((m, i) => inst.setMatrixAt(i, m));
    root.add(inst);
  }

  // ── 발전소 건물 (평지붕, 2단, 하류면 세로창) ── → 슬롯 'powerhouse' (GLB chungju_powerhouse 로 교체)
  const beacons: { mat: THREE.MeshStandardMaterial; halo: THREE.Mesh }[] = [];
  const phStart = root.children.length;
  let phSlot: THREE.Group;
  {
    const p = LAYOUT.powerhouse;
    const cu = (p.u0 + p.u1) / 2;
    const cw = (p.w0 + p.w1) / 2;
    const pu = p.u1 - p.u0;
    const pw = p.w1 - p.w0;
    const base = 6;
    const top = YARD + 20;
    box(pu, top - base, pw, M.white, cu, (top + base) / 2, cw, root);
    box(pu + 0.6, 1.2, pw + 0.6, M.roofGreen, cu, top + 0.6, cw, root);
    box(pu - 30, 6, pw - 12, M.white, cu + 6, top + 3, cw - 2, root);
    box(pu - 29.4, 0.9, pw - 11.4, M.roofGreen, cu + 6, top + 6.4, cw - 2, root);
    box(14, 4, 10, M.whiteShade, p.u0 + 10, top + 2, cw + 6, root);
    for (let u = p.u0 + 4; u <= p.u1 - 4; u += 5) box(1.8, 12, 0.2, M.window, u, top - 9, p.w1 + 0.12, root);
    for (let w = p.w0 + 4; w <= p.w1 - 4; w += 5) box(0.2, 12, 1.8, M.window, p.u0 - 0.12, top - 9, w, root);
    box(pu - 6, 1.6, 0.25, M.window, cu, YARD + 3, p.w1 + 0.12, root);
    for (const u of LAYOUT.beaconU) box(12, 6, 0.6, M.dark, u, 10, p.w1 + 0.4, root);
    phSlot = collectSlot(root, phStart, 'powerhouse');
    // 주변압기 (건물 상류측 부지) — 그룹 원점 = 바닥 중심 (GLB transformer 로 교체)
    for (let k = 0; k < 4; k++) {
      const t = new THREE.Group();
      t.position.set(LAYOUT.beaconU[k], YARD, p.w0 - 5);
      root.add(t);
      box(8, 7, 6, M.trafo, 0, 3.5, 0, t);
      for (let f = -3; f <= 3; f++) box(0.25, 5, 1.4, M.dark, f, 3.2, -3.6, t);
      trafos.push(t);
    }
    for (const u of LAYOUT.beaconU) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.2 });
      const b = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.6, 24), mat);
      b.position.set(u, top + 2, p.w1 - 6);
      root.add(b);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(3, 5, 32),
        new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.set(u, top + 1.7, p.w1 - 6);
      root.add(halo);
      beacons.push({ mat, halo });
    }
  }

  // ── 물 표현 ──
  const waters: { mesh: THREE.Mesh; mat: WaterMaterial; offset: number }[] = [];
  const addWater = (mesh: THREE.Mesh, mat: WaterMaterial, offset: number) => {
    mesh.renderOrder = 2;
    waters.push({ mesh, mat, offset });
    return mesh;
  };

  // 방수로 + 하류 하천 (위성영상 실측 윤곽): 발전소 앞 방수로와 감세지 물이 합쳐져
  // 폭 150~200m로 북서쪽으로 흐르며 좌안(+u) 쪽으로 휘어 나간다. 하류 끝은 페이드로 위성영상 하천에 잇는다
  const p = LAYOUT.powerhouse;
  const riverPlan: [number, number][] = [
    [p.u0, p.w1], [145, p.w1],
    // 좌안(+u, 감세지 우측 도류벽 → 하류) 물가
    [149, 239], [156, 353], [175, 381], [192, 429], [200, 476], [222, 524], [246, 571], [267, 638], [277, 713], [284, 800],
    // 우안(−u) 물가 → 상류
    [85, 800], [64, 732], [45, 657], [30, 590], [18, 505], [10, 419], [4, 353], [-10, 305], [-34, 258], [-50, 230], [-62, 195],
  ];
  const river = (() => {
    const us = riverPlan.map((q) => q[0]);
    const ws = riverPlan.map((q) => q[1]);
    const u0 = Math.min(...us);
    const w0 = Math.min(...ws);
    const size: [number, number] = [Math.max(...us) - u0, Math.max(...ws) - w0];
    const g = new THREE.ShapeGeometry(new THREE.Shape(riverPlan.map(([u, w]) => new THREE.Vector2(u, -w))), 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    // UV: 외접 사각형 기준 0~1 (v=1이 상류)
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - u0) / size[0], (pos.getY(i) + w0 + size[1]) / size[1]);
    g.rotateX(-Math.PI / 2);
    const mat = createWaterMaterial({ size, flowDir: [0, -1], speed: 1.6, stretch: [1, 0.7], deep: 0x1d5560, shallow: 0x3b8a90, foam: 0.12, opacity: 0.86, fixedView: true, waveHeight: 0.25, edgeFade: [25, 110], edgeSides: [0, 0, 1, 0] });
    const mesh = new THREE.Mesh(g, mat);
    return { mesh, mat, toSrc: (u: number, w: number): [number, number] => [u - u0, size[1] - (w - w0)] };
  })();
  // 흡출관 출구 4곳 용승 거품
  river.mat.uniforms.uSources.value.forEach((v, i) => v.set(...river.toSrc(LAYOUT.beaconU[i], p.w1 + 1), 0, 10));
  river.mesh.renderOrder = 1;
  root.add(addWater(river.mesh, river.mat, 0));
  const boil = new SprayEmitter(
    320,
    (o) => {
      const u = LAYOUT.beaconU[Math.floor(Math.random() * 4)];
      o.set(u + (Math.random() - 0.5) * 10, waterY + 0.2, p.w1 + 2 + Math.random() * 12);
    },
    (o) => o.set((Math.random() - 0.5) * 1.5, 1.5 + Math.random() * 2.5, 2 + Math.random() * 3),
    { size: 5, attenuate: false, lifetime: 1.4, gravity: 5 },
  );
  root.add(boil.points);

  // 여수로 방류면 (오지 마루 → 하류면 → 감세지) 리본 메시
  const yc = LAYOUT.spillCrestY;
  const chU0 = LAYOUT.spill0 + PIER;
  const chU1 = LAYOUT.spill1 - PIER;
  const chWidth = chU1 - chU0;
  const CHUTE_END_Y = 17;
  const chuteToeW = faceW(CHUTE_END_Y);
  const chuteWater = createWaterMaterial({
    size: [chWidth, 1],
    flowDir: [0, 1],
    speed: 14,
    stretch: [1.2, 0.18],
    deep: 0x6fa9c0,
    shallow: 0xd9eef5,
    foamColor: 0xffffff,
    foam: 0.8,
    opacity: 0,
    fixedView: true,
  });
  /** 문비별 방류 리본 (실사처럼 개방된 문비에서만 물줄기가 떨어진다) */
  const bays: { mesh: THREE.Mesh; mat: WaterMaterial; u: number; open: number }[] = [];
  {
    const path: THREE.Vector2[] = []; // (w, y)
    for (let k = 0; k <= 10; k++) {
      const t = k / 10;
      path.push(new THREE.Vector2(-2 + t * (faceW(yc - 4) + 2), yc + 2.6 - 6.6 * t * t));
    }
    const steps = 26;
    for (let k = 1; k <= steps; k++) {
      const y = yc - 4 - ((yc - 4 - CHUTE_END_Y) * k) / steps;
      path.push(new THREE.Vector2(faceW(y) + 0.8, y + 0.6));
    }
    for (let k = 1; k <= 6; k++) path.push(new THREE.Vector2(chuteToeW + 0.8 + k * 3, CHUTE_END_Y + 0.6 - k * 0.08));
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]));
    const total = cum[cum.length - 1];
    const bayW = SP.gateWidth;
    for (let i = 0; i < SP.gates; i++) {
      const b0 = LAYOUT.spill0 + PIER + i * (bayW + PIER);
      const mat = chuteWater.clone() as WaterMaterial;
      mat.uniforms.uSize.value.set(bayW, total);
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const cols = 6;
      path.forEach((p2, k) => {
        // 물줄기는 낙하하며 옆으로 조금 퍼진다
        const spread = 1 + 0.25 * (cum[k] / total);
        for (let c = 0; c <= cols; c++) {
          const f = c / cols - 0.5;
          pos.push(b0 + bayW / 2 + f * bayW * spread, p2.y + 0.5, p2.x);
          uv.push(i + c / cols, cum[k] / total);
        }
      });
      for (let k = 0; k < path.length - 1; k++)
        for (let c = 0; c < cols; c++) {
          const a = k * (cols + 1) + c;
          idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = 3;
      m.visible = false;
      root.add(m);
      bays.push({ mesh: m, mat, u: b0 + bayW / 2, open: 0 });
    }
  }
  /** 문비 개방 순서: 중앙 → 바깥 */
  const GATE_ORDER = [2, 3, 1, 4, 0, 5];

  // 방류면 양측 도류벽
  for (const u of [LAYOUT.spill0 - 1.5, LAYOUT.spill1 + 1.5]) {
    const sh = new THREE.Shape();
    sh.moveTo(faceW(yc - 8), yc - 8);
    sh.lineTo(faceW(yc - 8) + 3, yc + 3);
    sh.lineTo(chuteToeW + 4, CHUTE_END_Y + 9);
    sh.lineTo(chuteToeW + 4, LAYOUT.basinFloor);
    sh.lineTo(faceW(LAYOUT.basinFloor), LAYOUT.basinFloor);
    sh.closePath();
    extrudeSection(sh, u - 1.5, u + 1.5, M.concreteLight, root);
  }

  // 감세지 (남서쪽으로 틀어진 긴 수로) — 별도 그룹
  const basin = new THREE.Group();
  basin.position.set(SP_C, 0, chuteToeW);
  basin.rotation.y = LAYOUT.basinSkew;
  root.add(basin);
  const bWidth = SP_TOTAL - 6;
  const bLen = LAYOUT.basinLen;
  box(bWidth + 8, 1.2, 150, M.concreteDark, 0, LAYOUT.basinFloor, 75, basin); // 감세지 바닥 (도류벽 구간)
  // 도류벽: 발전소 쪽(북동)은 방수로와 나누는 짧은 벽, 우안(남서)은 하류까지 긴 벽 (실사 기준)
  for (const [s, len] of [[-1, 95], [1, bLen]] as const) {
    box(3, 26, len, M.concreteLight, s * (bWidth / 2 + 1.5), LAYOUT.basinFloor + 13, len / 2, basin);
    box(3.6, 0.8, len, M.concreteDark, s * (bWidth / 2 + 1.5), LAYOUT.basinFloor + 26.4, len / 2, basin);
  }
  for (let k = 0; k < 5; k++) box(4, 5, 4, M.concrete, -bWidth / 2 + 12 + k * ((bWidth - 24) / 4), LAYOUT.basinFloor + 2.5, 40, basin); // 감세 블록
  box(bWidth, 4, 3, M.concrete, 0, LAYOUT.basinFloor + 2, 70, basin); // 끝턱
  // 감세지 수면: 도류벽 구간(약 170m)만 그리고 끝은 페이드로 하천 수면에 섞는다
  const bwLen = 170;
  const basinWater = createWaterMaterial({
    size: [bWidth, bwLen],
    edgeFade: [15, 60],
    edgeSides: [0, 0, 1, 0],
    flowDir: [0, -1],
    speed: 4,
    stretch: [1, 0.55],
    deep: 0x2a6f74,
    shallow: 0x8fc7c4,
    foam: 0.2,
    opacity: 0.88,
    fixedView: true,
    waveHeight: 0.7,
  });
  basinWater.uniforms.uSources.value[0].set(bWidth / 2, bwLen, 0, bWidth * 0.6);
  basinWater.uniforms.uSources.value[1].set(bWidth * 0.2, bwLen - 25, 0, bWidth * 0.25);
  basinWater.uniforms.uSources.value[2].set(bWidth * 0.8, bwLen - 25, 0, bWidth * 0.25);
  {
    const g = new THREE.PlaneGeometry(bWidth, bwLen, 48, 60);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, basinWater);
    m.position.set(0, 0, bwLen / 2);
    basin.add(addWater(m, basinWater, 0.8));
  }
  const openBays = () => bays.filter((b) => b.open > 0.02);
  const spray = new SprayEmitter(
    1500,
    (o) => {
      const ob = openBays();
      const b = ob.length ? ob[Math.floor(Math.random() * ob.length)] : bays[2];
      o.set(b.u - SP_C + (Math.random() - 0.5) * SP.gateWidth * 1.6, waterY + 1, 1 + Math.random() * 22);
    },
    (o) => o.set((Math.random() - 0.5) * 4, 6 + Math.random() * 13, 4 + Math.random() * 10),
    { size: 9, attenuate: false, lifetime: 2.4, gravity: 7 },
  );
  basin.add(spray.points);


  // 저수지 (상류): 상류 수위로 댐 상류면·기초·취수구 하부를 잠기게 한다.
  // 댐 쪽 변은 페이드 없이 상류면에 붙이고, 양옆·먼 쪽은 지형(위성영상 호수)과 섞이도록 페이드
  const RES: [number, number] = [L + 360, 700];
  const RES_W0 = -HW - 2.6; // 상류면 바로 앞
  const resWater = createWaterMaterial({
    size: RES,
    flowDir: [0, -1],
    speed: 0.5,
    deep: 0x1b4d4a,
    shallow: 0x37796f,
    foam: 0,
    opacity: 0.94,
    fixedView: true,
    waveHeight: 0.25,
    edgeFade: [150, 260],
    edgeSides: [1, 1, 0, 1],
  });
  const resMesh = new THREE.Mesh(new THREE.PlaneGeometry(RES[0], RES[1], 60, 60).rotateX(-Math.PI / 2), resWater);
  resMesh.position.set(0, 0, RES_W0 - RES[1] / 2);
  resMesh.renderOrder = 1;
  root.add(resMesh);

  let waterY = 17;
  /** 여수로 방류량에 따른 하류 수면 상승 (표시용) */
  const spillRise = new SpillRise(SP.capacity);

  function animate(dt: number) {
    const snap = getData();
    const t = performance.now() / 1000;
    const spill = snap?.spillFlow ?? 0;
    const sk = Math.min(1, spill / 3000);
    const gateOpen = snap?.spillGate ?? 0;
    waterY = (snap?.downstreamLevel ?? 67) - D.baseEL - TAIL_DROP + spillRise.update(spill, dt);
    resMesh.position.y = (snap?.upstreamLevel ?? 136) - D.baseEL;
    resWater.uniforms.uTime.value = t;
    for (const w of waters) {
      w.mesh.position.y = waterY + w.offset;
      w.mat.uniforms.uTime.value = t;
    }
    // 전체 개도(%)를 문비 단위로 분배: 중앙 문비부터 차례로 연다
    const gateEq = (gateOpen / 100) * SP.gates;
    GATE_ORDER.forEach((bi, rank) => {
      const open = spill > 5 ? Math.max(0, Math.min(1, gateEq - rank)) : 0;
      const bay = bays[bi];
      bay.open = open;
      gates[bi].position.y = (gates[bi].userData.baseY as number) + open * 16;
      bay.mesh.visible = open > 0.02;
      const u = bay.mat.uniforms;
      u.uTime.value = t;
      u.uOpacity.value = 0.55 + 0.4 * Math.min(1, open * 2);
      u.uFoam.value = 0.7 + 0.3 * open;
      u.uSpeed.value = 12 + 6 * open;
    });

    // 감세지: 개방 문비 아래에서 난류 거품
    const ob = openBays();
    basinWater.uniforms.uFoam.value = 0.12 + 0.5 * sk;
    basinWater.uniforms.uSources.value.forEach((v, i) => {
      const b = ob[i];
      if (!b) return void (v.z = 0);
      v.set(b.u - SP_C + bWidth / 2, bwLen - 6, 0.6 + 0.6 * b.open, SP.gateWidth * 1.8);
    });
    basinWater.uniforms.uSpeed.value = 2 + 5 * sk;
    spray.intensity = sk;
    spray.update(dt);

    const total = snap?.totalFlow ?? 0;
    river.mat.uniforms.uSources.value.forEach((v, i) => (v.z = Math.min(1, (snap?.units[i]?.flow ?? 0) / 150)));
    river.mat.uniforms.uSpeed.value = 0.8 + total / 300 + 2 * sk;
    river.mat.uniforms.uFoam.value = 0.06 + 0.3 * sk;
    boil.intensity = Math.min(1, total / 600);
    boil.update(dt);

    snap?.units.forEach((unit, k) => {
      const b = beacons[k];
      if (!b) return;
      const alarm = unitColor(snap, unit) === '#ef4444';
      const color = new THREE.Color(unitColor(snap, unit));
      const blink = alarm ? (Math.sin(t * 7) > 0 ? 1 : 0.15) : 1;
      b.mat.color.copy(color);
      b.mat.emissive.copy(color);
      b.mat.emissiveIntensity = 1.4 * blink;
      (b.halo.material as THREE.MeshBasicMaterial).color.copy(color);
      b.halo.scale.setScalar(1 + 0.25 * Math.sin(t * 3 + k));
    });
  }

  const updateModelMatrix = () => {
    const mc = MercatorCoordinate.fromLngLat(damFrame.origin, altitude);
    const s = mc.meterInMercatorCoordinateUnits();
    modelMatrix
      .makeTranslation(mc.x, mc.y, mc.z)
      .multiply(new THREE.Matrix4().makeScale(s, -s, s))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
  };
  updateModelMatrix();

  // Blender 구조물 GLB: 댐 본체 · 발전소 건물 (실패하면 절차 모델 유지)
  loadEquipment('site_structures.glb').then((lib) => {
    if (!lib) return;
    for (const [slot, name] of [[damSlot, 'chungju_dam'], [phSlot, 'chungju_powerhouse']] as const) {
      const o = instantiate(lib, name);
      if (o) replaceChildren(slot, o);
    }
    map?.triggerRepaint();
  });

  // Blender 설비 GLB: 레디얼 게이트 · 주변압기 (실패하면 절차 모델 유지)
  loadEquipment('site_equipment.glb').then((lib) => {
    if (!lib) return;
    useOutdoorReflections(lib);
    for (const gate of gates) {
      const g = instantiate(lib, 'gate_chungju');
      if (!g) break;
      g.rotation.z = -Math.PI / 2; // 게이트 메쉬(원통 단면)의 z 회전을 되돌린다. 원점 = 트러니언 축
      gate.add(g);
      gate.material = HIDDEN; // 수문 높이 애니메이션·클릭 판정은 기존 메쉬로
    }
    for (const t of trafos) {
      const g = instantiate(lib, 'transformer');
      if (g) replaceChildren(t, g);
    }
    map?.triggerRepaint();
  });

  return {
    id: 'chungju-dam-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = sharedMapRenderer(m.getCanvas(), gl); // 모든 댐 레이어가 렌더러 하나를 공유
    },
    render(_gl, args) {
      const now = performance.now();
      // 멀리 있거나 화면 밖이면 그리기·애니메이션·연속 리페인트를 모두 건너뛴다 (댐이 늘어도 전국 화면이 무거워지지 않게)
      drawn = modelInView(map, damFrame.origin);
      if (!drawn) {
        last = now;
        return;
      }
      animate(Math.min((now - last) / 1000, 0.1));
      last = now;
      camera.projectionMatrix = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix as unknown as number[]).multiply(modelMatrix);
      renderer.resetState();
      renderer.clearDepth(); // DEM 오차로 모델이 지형에 묻히지 않도록 항상 지형 위에 그림
      renderer.render(scene, camera);
      if (active) map.triggerRepaint();
    },
    setActive(a: boolean) {
      active = a;
      if (a && map) map.triggerRepaint();
    },
    pick(x: number, y: number) {
      return drawn && !!map && pickModel(camera, root, map.getCanvas(), x, y);
    },
    setTerrain(on: boolean) {
      // 지형 미사용 시 발전소 부지를 지도 평면(0m)에 맞춘다
      altitude = on ? D.baseEL : -LAYOUT.yard;
      updateModelMatrix();
      map?.triggerRepaint();
    },
  };
}

/** 기본 구도(정면): 하류 정면 상공에서 상류(충주호)를 바라본다. 좌측 발전소, 우측 여수로 */
const FRONT_DIR: [number, number] = [0.12, -1]; // 로컬 (u, w) 시선 방향
/** 측면 구도: 하류 좌안(북동쪽) 언덕에서 댐을 비스듬히 내려다본다 */
const PHOTO_DIR: [number, number] = [160, -210];

export const chungjuMap: SiteMap = {
  frame: damFrame,
  createLayer: createDamLayer,
  hit: damFrame.rect(-damFrame.length / 2 - 10, damFrame.length / 2 + 10, -30, 210),
  markerAt: damFrame.toLngLat(20, 0),
  views: {
    overview: { center: damFrame.toLngLat(20, 60), zoom: 16.35, pitch: 68, bearing: damFrame.bearingOf(...FRONT_DIR) },
    side: { center: damFrame.toLngLat(45, 40), zoom: 16.15, pitch: 62, bearing: damFrame.bearingOf(...PHOTO_DIR) },
    intro: { center: damFrame.toLngLat(150, -900), zoom: 13.6, pitch: 45, bearing: damFrame.bearingOf(...FRONT_DIR) - 30 },
    enter: { center: damFrame.toLngLat(-30, 110), zoom: 17.9, pitch: 70, bearing: damFrame.bearingOf(...FRONT_DIR) },
  },
  sideLabel: '측면',
};
