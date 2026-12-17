/**
 * MapLibre 커스텀 레이어: 지도 위에 Three.js로 팔당댐 3D 모델을 올린다.
 * 형상·배치는 OSM 팔당댐 부지·공도교와 실사 사진(하류 항공, 하류 우안 정면, 발전소 단면 안내판)을 참고했다.
 *   - 한강 본류를 가로지르는 저낙차 콘크리트 보: 댐 대부분이 테인터(레디얼) 게이트 15문(20 × 16.75m)이다
 *   - 피어 위로 공도교가 지나고, 수문마다 청색 권양기실, 공도교 위에 흰 곡선 아치 거더와 안내판
 *   - 북동쪽 끝(우안, 하류에서 볼 때 왼쪽): 댐과 한 몸인 발전소 (상류 취수구·트래시랙·갠트리 크레인, 하류 흡출관 출구)
 *   - 하류 우안 개폐소 · 154kV 송전선, 남서쪽 끝 비월류부
 *   - 물: 팔당호 수면, 하류 한강, 수문 방류 시 하류 수면의 흰 물보라
 *
 * 좌표계
 *  - 로컬 원점: 댐 축(공도교) 중점, 높이 = 댐 기초 표고(EL.1m)
 *  - 로컬 +X(u): 댐 축 방향(남서쪽), +Z(w): 하류(서북서), +Y: 위. 단위 m
 */
import { MercatorCoordinate, type Map as MLMap } from 'maplibre-gl';
import * as THREE from 'three';
import { SITES, type PlantSnapshot } from '@hydro/shared';
import { unitColor } from '../../ui/format';
import { SprayEmitter, createWaterMaterial, type WaterMaterial } from '../../water/waterMaterials';
import { DamFrame, modelInView, pickModel, sharedMapRenderer, type DamLayer, type SiteMap } from '../damFrame';
import { SpillRise } from '../../spillRise';
import { collectSlot, instantiate, loadEquipment, replaceChildren, useOutdoorReflections } from '../../equipment';

const PLANT = SITES.paldang;
const frame = new DamFrame(PLANT);

// ───────────── 배치 (단위 m, y = 표고 − EL.1) ─────────────
const D = PLANT.dam;
const SP = PLANT.spillway;
const EL = (v: number) => v - D.baseEL;
const L = frame.length;
const U_NE = -L / 2; // 발전소 쪽 끝 (북동)
const U_SW = L / 2;
const PIER = 5; // 위성영상: 수문 구간 381m = 20m × 15문 + 피어 16개
const BAY = SP.gateWidth;
const DECK = EL(D.crestEL); // 공도교 노면
const SILL = EL(SP.crestEL); // 월류부 마루
const GATE_TOP = SILL + 16.75;
/** 지도 표시용: 하류 수면을 시뮬레이터 하류 수위보다 이만큼 낮게 그린다 (m) */
const TAIL_DROP = 10;
const LAYOUT = {
  /** 발전소 블록 (u, 위성영상 실측) — 북동쪽 조립장·제어동 + 4기 (흡출관 출구는 −188 ~ −136) */
  ph0: -222,
  ph1: -135,
  unitU: [-181.5, -168, -154.5, -141],
  /** 수문 구간 시작 (발전소 블록 바로 옆) */
  gate0: -135,
  pierUp: -21, // 피어 상류 끝 (w)
  pierDown: 18, // 피어 하류 끝
  deck: [-9, 5] as [number, number], // 공도교 폭 (w)
  /** 테인터 게이트 트러니언 (w, y)과 반경 */
  trunnion: [10, SILL + 8.5] as [number, number],
  gateR: 17.6,
};
const GATE_U = (i: number) => LAYOUT.gate0 + PIER + i * (BAY + PIER) + BAY / 2; // i번 문 중심
const GATE1 = LAYOUT.gate0 + SP.gates * (BAY + PIER) + PIER; // 수문 구간 끝 (u)
/** 수문 개방 순서: 중앙부터 바깥으로 */
const GATE_ORDER = Array.from({ length: SP.gates }, (_, i) => i).sort((a, b) => Math.abs(a - (SP.gates - 1) / 2) - Math.abs(b - (SP.gates - 1) / 2));

/** 안내판 글씨 (캔버스) */
function signTexture(text: string): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f7fb';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#1d4fa3';
  g.fillRect(8, 8, c.width - 16, c.height - 16);
  g.fillStyle = '#ffffff';
  g.font = 'bold 84px "Noto Sans KR", "Malgun Gothic", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, c.width / 2, c.height / 2 + 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** 오래된 콘크리트 피어: 아래로 갈수록 어두운 물때 + 세로 얼룩 */
function pierTexture(): THREE.Texture {
  const W = 256;
  const H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#b9b6ae');
  grad.addColorStop(0.55, '#a29e95');
  grad.addColorStop(1, '#6f6b63');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * W;
    const len = 60 + Math.random() * 260;
    const y = Math.random() * H * 0.5;
    const sg = g.createLinearGradient(0, y, 0, y + len);
    sg.addColorStop(0, 'rgba(50,48,44,0.25)');
    sg.addColorStop(1, 'rgba(50,48,44,0)');
    g.fillStyle = sg;
    g.fillRect(x, y, 1 + Math.random() * 3, len);
  }
  for (let i = 0; i < 3000; i++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '30,30,30'},${Math.random() * 0.08})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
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

  const root = new THREE.Group();
  root.matrixAutoUpdate = false;
  root.matrix.makeBasis(
    new THREE.Vector3(frame.axis[0], 0, -frame.axis[1]),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(frame.down[0], 0, -frame.down[1]),
  );
  scene.add(root);
  scene.add(new THREE.HemisphereLight(0xe0ecfa, 0x4a4334, 1.5));
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.3);
  sun.position.set(-150, 300, 220);
  scene.add(sun);

  const M = {
    concrete: new THREE.MeshStandardMaterial({ color: 0xbcb7ab, roughness: 0.93 }),
    concreteLight: new THREE.MeshStandardMaterial({ color: 0xd6d2c8, roughness: 0.9 }),
    concreteDark: new THREE.MeshStandardMaterial({ color: 0x8d887e, roughness: 0.95 }),
    pier: new THREE.MeshStandardMaterial({ map: pierTexture(), roughness: 0.95 }),
    road: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.6 }),
    arch: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.45, metalness: 0.2 }),
    blue: new THREE.MeshStandardMaterial({ color: 0x2f6fb8, roughness: 0.5 }),
    roofBlue: new THREE.MeshStandardMaterial({ color: 0x5b8fc4, roughness: 0.6 }),
    window: new THREE.MeshStandardMaterial({ color: 0x1c3550, roughness: 0.25, metalness: 0.3, emissive: 0x0b2440, emissiveIntensity: 0.4 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.6, roughness: 0.45 }),
    gate: new THREE.MeshStandardMaterial({ color: 0x55606a, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide }),
    gateArm: new THREE.MeshStandardMaterial({ color: 0x3f474f, metalness: 0.5, roughness: 0.55 }),
    yellow: new THREE.MeshStandardMaterial({ color: 0xf2b705, metalness: 0.3, roughness: 0.5 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.9 }),
    trafo: new THREE.MeshStandardMaterial({ color: 0x7c8a74, roughness: 0.55, metalness: 0.25 }),
    pad: new THREE.MeshStandardMaterial({ color: 0xa7a89f, roughness: 0.95 }),
    lawn: new THREE.MeshStandardMaterial({ color: 0x5e8a46, roughness: 1 }),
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
    const g = new THREE.ExtrudeGeometry(shape, { depth: u1 - u0, bevelEnabled: false, curveSegments: 10 });
    g.rotateY(-Math.PI / 2);
    g.translate(u1, 0, 0);
    const mesh = new THREE.Mesh(g, m);
    parent.add(mesh);
    return mesh;
  };
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, m: THREE.Material, parent: THREE.Object3D) => {
    const dir = b.clone().sub(a);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, dir.length()), m);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    parent.add(mesh);
    return mesh;
  };
  const V = (u: number, y: number, w: number) => new THREE.Vector3(u, y, w);

  // ↓ 월류부 · 피어 · 공도교 · 권양기실 · 아치 · 비월류부 → 슬롯 'dam' (GLB paldang_dam 으로 교체, 수문·안내판은 제외)
  const damStart = root.children.length;
  const signs: THREE.Mesh[] = [];
  // ── 기초·월류부 (오지형, 하류는 물받이 바닥) ──
  {
    const og = new THREE.Shape();
    og.moveTo(-18, -3);
    og.lineTo(-18, SILL - 3);
    og.quadraticCurveTo(-12, SILL, -5, SILL);
    og.quadraticCurveTo(2, SILL, 6, SILL - 2.5);
    og.lineTo(20, 2);
    og.lineTo(46, 1.2);
    og.lineTo(46, -3);
    og.closePath();
    extrudeSection(og, LAYOUT.gate0, GATE1, M.concreteDark, root);
  }

  // ── 피어 16개: 상류 반원 선단 + 하류 쐐기 ──
  {
    const top = DECK - 2;
    const pier = new THREE.Shape();
    const [w0, w1] = [LAYOUT.pierUp, LAYOUT.pierDown];
    pier.moveTo(w0 + PIER / 2, 0);
    pier.lineTo(w0 + PIER / 2, top);
    pier.lineTo(w1 - 4, top);
    pier.lineTo(w1, top - 6);
    pier.lineTo(w1, 0);
    pier.closePath();
    const nose = new THREE.CylinderGeometry(PIER / 2, PIER / 2, top, 20, 1, false, Math.PI, Math.PI);
    for (let i = 0; i <= SP.gates; i++) {
      const u = LAYOUT.gate0 + PIER / 2 + i * (BAY + PIER);
      const p = extrudeSection(pier, u - PIER / 2, u + PIER / 2, M.pier, root);
      p.geometry.computeBoundingBox();
      // 박스 UV 대신 높이 방향 그라디언트가 보이도록 UV를 (w, y) 로 다시 매핑
      const pos = p.geometry.attributes.position as THREE.BufferAttribute;
      const uv = p.geometry.attributes.uv as THREE.BufferAttribute;
      for (let k = 0; k < pos.count; k++) uv.setXY(k, (pos.getZ(k) + pos.getX(k)) / 12, pos.getY(k) / top);
      const n = new THREE.Mesh(nose, M.pier);
      n.position.set(u, top / 2, w0 + PIER / 2);
      root.add(n);
      // 트러니언 받침 (하류측 피어 옆면)
      for (const s of [-1, 1]) box(0.8, 2.4, 2.4, M.gateArm, u + s * (PIER / 2 + 0.4), LAYOUT.trunnion[1], LAYOUT.trunnion[0], root);
    }
  }

  // ── 테인터 게이트 15문: 트러니언(하류) 중심 원호 스킨플레이트 + 암 ──
  const gates: THREE.Group[] = [];
  const cranes: { group: THREE.Group; scale: [number, number, number] }[] = [];
  const trafos: THREE.Group[] = [];
  const [TW, TY] = LAYOUT.trunnion;
  const R = LAYOUT.gateR;
  // 원호 각도 (w = R cos a, y = R sin a, 트러니언 기준): 문비 하단(월류부 마루) ~ 상단(GATE_TOP)
  const aBot = Math.PI + Math.asin((TY - SILL) / R);
  const aTop = Math.PI - Math.asin((GATE_TOP - TY) / R);
  const MAX_LIFT = (62 * Math.PI) / 180;
  {
    const skinGeo = (() => {
      const NA = 18;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let k = 0; k <= NA; k++) {
        const a = aTop + ((aBot - aTop) * k) / NA;
        for (const s of [-1, 1]) pos.push((s * (BAY - 0.6)) / 2, R * Math.sin(a), R * Math.cos(a));
      }
      for (let k = 0; k < NA; k++) {
        const a = k * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    })();
    for (let i = 0; i < SP.gates; i++) {
      const g = new THREE.Group();
      g.position.set(GATE_U(i), TY, TW);
      g.add(new THREE.Mesh(skinGeo, M.gate));
      // 수평 거더 3단 + 암 (양쪽, 위·아래 2개씩 트러니언으로 모인다)
      for (const t of [0.15, 0.5, 0.85]) {
        const a = aTop + (aBot - aTop) * t;
        box(BAY - 1, 0.9, 0.9, M.gateArm, 0, (R - 0.7) * Math.sin(a), (R - 0.7) * Math.cos(a), g);
      }
      for (const s of [-1, 1])
        for (const t of [0.2, 0.8]) {
          const a = aTop + (aBot - aTop) * t;
          beam(V(s * (BAY / 2 - 1.2), 0, 0), V(s * (BAY / 2 - 1.6), (R - 1) * Math.sin(a), (R - 1) * Math.cos(a)), 0.7, 0.9, M.gateArm, g);
        }
      root.add(g);
      gates.push(g);
    }
  }

  // ── 공도교 · 권양기실 · 난간 · 가로등 ──
  {
    const [d0, d1] = LAYOUT.deck;
    const len = U_SW + 6 - (U_NE - 4);
    const cu = (U_NE - 4 + U_SW + 6) / 2;
    box(len, 2.2, d1 - d0, M.concreteLight, cu, DECK - 1.1, (d0 + d1) / 2, root);
    box(len, 0.3, d1 - d0 - 3, M.road, cu, DECK + 0.15, (d0 + d1) / 2, root);
    for (const w of [d0 + 0.3, d1 - 0.3]) box(len, 1.1, 0.4, M.concreteLight, cu, DECK + 0.55, w, root);
    for (let u = U_NE; u < U_SW; u += 26) {
      box(0.3, 7, 0.3, M.steel, u, DECK + 3.5, d1 - 0.5, root);
      box(1.6, 0.3, 0.5, M.white, u - 0.6, DECK + 7, d1 - 0.5, root);
    }
    // 상류측 수문 권양기실 (사진의 청색 박스 열)
    for (let i = 0; i < SP.gates; i++) {
      box(7.5, 3, 4, M.white, GATE_U(i), DECK + 1.5, d0 - 2.2, root);
      box(8, 0.6, 4.6, M.blue, GATE_U(i), DECK + 3.3, d0 - 2.2, root);
    }
    box(GATE1 - LAYOUT.gate0, 1.4, 4.6, M.concreteLight, (GATE1 + LAYOUT.gate0) / 2, DECK - 0.7, d0 - 2.2, root); // 권양기실 받침보
  }

  // ── 곡선 아치 거더 (공도교 위 흰 아치) + 안내판 ──
  {
    const a0 = GATE_U(4) - 6;
    const a1 = GATE_U(12) + 6;
    const archY = (u: number) => {
      const t = (u - a0) / (a1 - a0);
      return DECK + 6 + 15 * (2 * t - 1) ** 2;
    };
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 40; k++) {
      const u = a0 + ((a1 - a0) * k) / 40;
      pts.push(V(u, archY(u), -1.5));
    }
    root.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, 1.0, 10), M.arch));
    for (let k = 0; k <= 8; k++) {
      const u = a0 + 10 + ((a1 - a0 - 20) * k) / 8;
      const y = archY(u);
      beam(V(u, DECK, -1.5), V(u, y, -1.5), 0.6, 0.6, M.arch, root);
      if (k % 2 === 0) beam(V(u - 7, DECK, -1.5), V(u, y, -1.5), 0.45, 0.45, M.arch, root);
    }
    // 안내판 (수문 1~4번 위): 기둥 프레임 + 청색 간판
    const s0 = GATE_U(0) - 6;
    const s1 = GATE_U(3) + 4;
    for (const u of [s0 + 3, (s0 + s1) / 2, s1 - 3]) beam(V(u, DECK, -1), V(u, DECK + 9, -1), 0.6, 0.6, M.arch, root);
    box(s1 - s0, 0.6, 1.2, M.arch, (s0 + s1) / 2, DECK + 7, -1, root);
    // 앞·뒷면 두 장 (양쪽에서 글씨가 바로 읽히도록 단면 재질)
    const signMat = new THREE.MeshStandardMaterial({ map: signTexture('한국수력원자력'), roughness: 0.6 });
    const signGeo = new THREE.PlaneGeometry(s1 - s0 - 4, (s1 - s0 - 4) / 8);
    for (const flip of [0, Math.PI]) {
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set((s0 + s1) / 2, DECK + 7 + (s1 - s0 - 4) / 16 + 0.4, flip ? -0.35 : -0.25);
      sign.rotation.y = flip; // 0: 하류(+w) 쪽 면, π: 상류 쪽 면
      root.add(sign);
      signs.push(sign);
    }
  }

  // ── 남서쪽 비월류부 · 우안 접속부 ──
  {
    const sec = new THREE.Shape();
    sec.moveTo(-14, -2);
    sec.lineTo(-14, DECK);
    sec.lineTo(6, DECK);
    sec.lineTo(6, DECK - 6);
    sec.lineTo(22, 2);
    sec.lineTo(22, -2);
    sec.closePath();
    extrudeSection(sec, GATE1, U_SW + 6, M.concrete, root);
  }

  const damSlot = collectSlot(root, damStart, 'dam', (c) => gates.includes(c as THREE.Group) || signs.includes(c as THREE.Mesh));

  // ── 발전소 블록 (북동 끝, 댐과 한 몸): 취수구 · 상부 건물 · 갠트리 크레인 · 흡출관 출구 ──
  const beacons: { mat: THREE.MeshStandardMaterial; halo: THREE.Mesh }[] = [];
  const OUTLET_W = 30;
  const phStart = root.children.length; // ↓ 발전소 블록 → 슬롯 'powerhouse' (GLB paldang_powerhouse 로 교체, 갠트리 크레인은 제외)
  let phSlot: THREE.Group;
  {
    const [p0, p1] = [LAYOUT.ph0, LAYOUT.ph1];
    const pc = (p0 + p1) / 2;
    const pl = p1 - p0;
    // 하부 구조: 상류 취수 데크(공도교 높이) + 하류 발전기실 바닥
    box(pl, DECK + 3, 20, M.concrete, pc, (DECK - 3) / 2, -12, root);
    box(pl, EL(23) + 3, 30, M.concrete, pc, (EL(23) - 3) / 2, 13, root); // 하부 구조 (밑면은 표시 수면 아래)
    // 트래시랙 (상류면, 호기마다 2문)
    for (const u of LAYOUT.unitU)
      for (const s of [-1, 1]) {
        box(5.6, 16, 0.6, M.dark, u + s * 3.3, EL(25.5) - 9, -22.4, root);
        for (let k = -2; k <= 2; k++) box(0.25, 15, 0.8, M.steel, u + s * 3.3 + k * 1.1, EL(25.5) - 9, -22.6, root);
      }
    // 발전소 건물 (흰 벽, 창 띠, 하늘색 지붕)
    const bTop = DECK + 9;
    box(pl - 4, bTop - EL(23), 20, M.white, pc, (bTop + EL(23)) / 2, 14, root);
    box(pl - 3, 0.9, 21, M.roofBlue, pc, bTop + 0.45, 14, root);
    for (let u = p0 + 6; u < p1 - 4; u += 4.2) box(1.8, 5, 0.2, M.window, u, bTop - 5, 24.1, root);
    box(pl - 4, 1.6, 0.3, M.blue, pc, bTop - 1.2, 24.15, root);
    // 제어동 (조립장 위, 2층)
    box(16, 7, 14, M.white, p0 + 10, DECK + 3.5, -10, root);
    box(16.6, 0.8, 14.6, M.roofBlue, p0 + 10, DECK + 7.4, -10, root);
    // 상류 갠트리 크레인 (취수구 스톱로그·트래시랙 인양) · 하류 갠트리 크레인 (흡출관 게이트)
    // 그룹 원점 = 레일면 중심 (GLB gantry_crane 경간 10m·높이 13m 를 span·h 에 맞춰 늘린다)
    const gantry = (u: number, w: number, span: number, h: number) => {
      const c = new THREE.Group();
      c.position.set(u, DECK, w);
      root.add(c);
      for (const s of [-1, 1]) {
        box(1, h, 1, M.yellow, -4, h / 2, (s * span) / 2, c);
        box(1, h, 1, M.yellow, 4, h / 2, (s * span) / 2, c);
        box(9, 1, 1, M.yellow, 0, 0.8, (s * span) / 2, c);
      }
      box(9.5, 1.6, span + 2, M.yellow, 0, h, 0, c);
      box(4, 2.5, 4, M.yellow, 0, h + 1.6, 0, c);
      cranes.push({ group: c, scale: [1, h / 13, span / 10] });
    };
    gantry(LAYOUT.unitU[1] + 4, -14, 10, 13);
    gantry(LAYOUT.unitU[2] + 2, 26, 8, 9);
    for (const w of [-19, -9, 21.5, 30.5]) box(pl, 0.3, 0.4, M.steel, pc, DECK + 0.2, w, root); // 크레인 레일
    // 하류 데크 (흡출관 게이트 실)
    box(pl, 2, 10, M.concreteLight, pc, DECK - 1, OUTLET_W - 3, root);
    // 흡출관 출구 (하류면 수면 아래)
    for (const u of LAYOUT.unitU) box(11, 6, 0.6, M.dark, u, EL(4), 28.3, root);
    // 방수로 도류벽 (북동쪽, 하류로 약 70m) · 방수로/여수로 분리벽
    const wallTop = EL(15);
    const wall = (a: [number, number], b: [number, number], h: number) => beam(V(a[0], h / 2 - 2, a[1]), V(b[0], h / 2 - 2, b[1]), 2.5, h + 4, M.concrete, root);
    wall([-190, 26], [-186, 97], wallTop);
    wall([-135, 26], [-135, 62], wallTop);
    // 북동쪽 접속부 (조립장 끝 ~ 우안)
    box(20, DECK + 3, 40, M.concrete, LAYOUT.ph0 - 10, (DECK - 3) / 2, 4, root);
    phSlot = collectSlot(root, phStart, 'powerhouse', (c) => cranes.some((k) => k.group === c));
    // 호기 상태 비콘 (지붕)
    LAYOUT.unitU.forEach((u) => {
      const mat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.2 });
      const bc = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 1.4, 24), mat);
      bc.position.set(u, bTop + 1.6, 16);
      root.add(bc);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(2.8, 4.6, 32),
        new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.set(u, bTop + 1.3, 16);
      root.add(halo);
      beacons.push({ mat, halo });
    });
  }

  // ── 하류 우안 개폐소 (주변압기 · 철구) + 송전탑 ──
  {
    const yd = EL(24);
    const [u0, u1, w0, w1] = [-224, -193, 30, 94];
    const uc = (u0 + u1) / 2;
    box(u1 - u0, yd + 3, w1 - w0, M.pad, uc, (yd - 3) / 2, (w0 + w1) / 2, root);
    for (let k = 0; k < 4; k++) {
      // 그룹 원점 = 바닥 중심, 방열기는 −u 쪽 (GLB transformer 를 90° 돌려 0.75배로)
      const t = new THREE.Group();
      t.position.set(uc - 6, yd, w0 + 8 + k * 10);
      root.add(t);
      box(4.5, 6, 6, M.trafo, 0, 3, 0, t);
      for (let f = -2; f <= 2; f++) box(1.2, 4, 0.2, M.dark, -3, 3, f, t);
      trafos.push(t);
    }
    // 철구 (갠트리 프레임)
    for (let k = 0; k < 4; k++) {
      const w = w0 + 12 + k * 15;
      for (const u of [uc + 2, uc + 12]) box(0.6, 14, 0.6, M.steel, u, yd + 7, w, root);
      box(10.5, 0.5, 0.5, M.steel, uc + 7, yd + 14, w, root);
    }
    for (const u of [uc + 2, uc + 12]) box(0.4, 0.4, 46, M.steel, u, yd + 13.5, w0 + 34, root);
  }

  // ── 물 ──
  const waters: { mesh: THREE.Mesh; mat: WaterMaterial; up: boolean }[] = [];
  const addPlane = (u0: number, u1: number, w0: number, w1: number, mat: WaterMaterial, up: boolean, order = 2) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(u1 - u0, w1 - w0, 40, 40).rotateX(-Math.PI / 2), mat);
    mesh.position.set((u0 + u1) / 2, 0, (w0 + w1) / 2);
    mesh.renderOrder = order;
    root.add(mesh);
    waters.push({ mesh, mat, up });
    return mesh;
  };
  /** 평면 다각형 수면: UV를 외접 사각형 기준 0~1로 (v=1이 상류) */
  const planWater = (pts: [number, number][], up: boolean, opts: Omit<Parameters<typeof createWaterMaterial>[0], 'size'>, order = 2) => {
    const us = pts.map((p) => p[0]);
    const ws = pts.map((p) => p[1]);
    const u0 = Math.min(...us);
    const w0 = Math.min(...ws);
    const size: [number, number] = [Math.max(...us) - u0, Math.max(...ws) - w0];
    const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([u, w]) => new THREE.Vector2(u, -w))), 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - u0) / size[0], (pos.getY(i) + w0 + size[1]) / size[1]);
    g.rotateX(-Math.PI / 2);
    const mat = createWaterMaterial({ ...opts, size });
    const mesh = new THREE.Mesh(g, mat);
    mesh.renderOrder = order;
    root.add(mesh);
    waters.push({ mesh, mat, up });
    return { mesh, mat, toSrc: (u: number, w: number): [number, number] => [u - u0, size[1] - (w - w0)] };
  };
  // 팔당호 (위성영상 실측 물가): 수문 스킨플레이트 바로 상류부터, 상류 끝은 페이드
  const RES_W1 = -6;
  planWater(
    [
      [LAYOUT.ph0, RES_W1 - 14], [LAYOUT.gate0, RES_W1 - 14], [LAYOUT.gate0, RES_W1], [GATE1, RES_W1], [262, -8], [300, -40],
      [300, -125], [312, -240], [340, -420], [380, -700], [-330, -700], [-275, -420], [-250, -237], [-231, -62], [LAYOUT.ph0 - 2, -26],
    ],
    true,
    { flowDir: [0, -1], speed: 0.6, deep: 0x1c4f52, shallow: 0x3e8078, foam: 0, opacity: 0.93, fixedView: true, waveHeight: 0.2, edgeFade: [40, 260], edgeSides: [0, 0, 0, 1] },
    1,
  );
  // 하류 한강 (위성영상 실측 물가): 발전소 방수로 + 수문 하류 → 우안 모래톱을 돌아 서울 방향. 하류 끝은 페이드
  const tail = planWater(
    [
      [-188, 28.6], [LAYOUT.gate0, 28.6], [LAYOUT.gate0, 8], [GATE1 + 4, 8], [248, 62], [232, 100], [195, 150], [162, 200], [148, 250], [124, 300], [113, 350], [103, 400], [103, 450], [115, 500],
      [150, 550], [160, 600], [186, 650], [199, 700], [203, 750], [205, 800], [208, 900],
      [-60, 900], [-64, 800], [-65, 750], [-56, 700], [-70, 650], [-85, 600], [-78, 550], [-62, 500], [-62, 450], [-72, 400], [-90, 350], [-108, 300],
      [-124, 250], [-133, 200], [-140, 155], [-158, 110], [-184, 97],
    ],
    false,
    { flowDir: [0, -1], speed: 1.2, stretch: [1, 0.7], deep: 0x2a5a55, shallow: 0x5f8f7a, foam: 0.08, opacity: 0.9, fixedView: true, waveHeight: 0.25, edgeFade: [25, 160], edgeSides: [0, 0, 1, 0] },
  );
  const tailMat = tail.mat;
  LAYOUT.unitU.forEach((u, i) => tailMat.uniforms.uSources.value[i].set(...tail.toSrc(u, OUTLET_W + 2), 0, 9));
  // 수문 하류 물보라: 문비마다 흰 거품 수면 (개도에 따라)
  const boils: { mesh: THREE.Mesh; mat: WaterMaterial }[] = [];
  for (let i = 0; i < SP.gates; i++) {
    const len = 70;
    const mat = createWaterMaterial({
      size: [BAY + 6, len],
      flowDir: [0, -1],
      speed: 6,
      stretch: [1, 0.45],
      deep: 0x6f9a8e,
      shallow: 0xd8ece6,
      foamColor: 0xffffff,
      foam: 0.9,
      opacity: 0,
      fixedView: true,
      waveHeight: 0.6,
      edgeFade: [5, 30],
      edgeSides: [1, 1, 1, 0],
    });
    mat.uniforms.uSources.value[0].set((BAY + 6) / 2, len - 4, 0, BAY * 0.9);
    const mesh = addPlane(GATE_U(i) - (BAY + 6) / 2, GATE_U(i) + (BAY + 6) / 2, 6, 6 + len, mat, false, 3);
    mesh.visible = false;
    boils.push({ mesh, mat });
  }
  const spray = new SprayEmitter(
    600,
    (o) => {
      const open = gates.map((_, i) => i).filter((i) => gateOpen[i] > 0.02);
      const i = open.length ? open[Math.floor(Math.random() * open.length)] : 0;
      o.set(GATE_U(i) + (Math.random() - 0.5) * BAY, tailY + 0.3, 8 + Math.random() * 14);
    },
    (o) => o.set((Math.random() - 0.5) * 3, 2 + Math.random() * 5, 3 + Math.random() * 6),
    { size: 6, attenuate: false, lifetime: 1.8, gravity: 7 },
  );
  root.add(spray.points);
  const unitBoil = new SprayEmitter(
    200,
    (o) => {
      const u = LAYOUT.unitU[Math.floor(Math.random() * LAYOUT.unitU.length)];
      o.set(u + (Math.random() - 0.5) * 10, tailY + 0.2, OUTLET_W + Math.random() * 8);
    },
    (o) => o.set((Math.random() - 0.5) * 1.5, 1 + Math.random() * 2, 1.5 + Math.random() * 2),
    { size: 4, attenuate: false, lifetime: 1.3, gravity: 5 },
  );
  root.add(unitBoil.points);

  const gateOpen = new Array(SP.gates).fill(0);
  let tailY = EL(PLANT.tailwater.baseEL + 1) - TAIL_DROP;
  /** 여수로 방류량에 따른 하류 수면 상승 (표시용) */
  const spillRise = new SpillRise(SP.capacity);

  function animate(dt: number) {
    const snap = getData();
    const t = performance.now() / 1000;
    const spill = snap?.spillFlow ?? 0;
    const sk = Math.min(1, spill / 6000);
    const upY = EL(snap?.upstreamLevel ?? PLANT.sim.initialUpstream);
    tailY = EL(snap?.downstreamLevel ?? PLANT.tailwater.baseEL + 1) - TAIL_DROP + spillRise.update(spill, dt);
    for (const w of waters) {
      w.mesh.position.y = (w.up ? upY : tailY) + (w.mat === tailMat || w.up ? 0 : 0.15);
      w.mat.uniforms.uTime.value = t;
    }
    // 전체 개도(%)를 문비 단위로 분배: 중앙 문비부터 차례로 연다
    const gateEq = ((snap?.spillGate ?? 0) / 100) * SP.gates;
    GATE_ORDER.forEach((bi, rank) => {
      const open = spill > 5 ? Math.max(0, Math.min(1, gateEq - rank)) : 0;
      gateOpen[bi] = open;
      gates[bi].rotation.x = open * MAX_LIFT;
      const b = boils[bi];
      b.mesh.visible = open > 0.02;
      b.mat.uniforms.uOpacity.value = 0.45 + 0.45 * Math.min(1, open * 3);
      b.mat.uniforms.uFoam.value = 0.6 + 0.4 * open;
      b.mat.uniforms.uWave.value = 0.6 * open; // 물결 높이도 개도에 비례 (조금 열면 잔잔하게)
      b.mat.uniforms.uSources.value[0].z = 0.6 + 0.6 * open;
    });
    spray.intensity = Math.min(1, sk * 2 + (gateOpen.some((o) => o > 0.02) ? 0.15 : 0));
    spray.update(dt);
    const total = snap?.totalFlow ?? 0;
    tailMat.uniforms.uSources.value.forEach((v, i) => {
      if (i < LAYOUT.unitU.length) v.z = Math.min(1, (snap?.units[i]?.flow ?? 0) / 200);
    });
    tailMat.uniforms.uSpeed.value = 0.8 + total / 600 + 2 * sk;
    tailMat.uniforms.uFoam.value = 0.06 + 0.2 * sk;
    unitBoil.intensity = Math.min(1, total / 700);
    unitBoil.update(dt);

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
    const mc = MercatorCoordinate.fromLngLat(frame.origin, altitude);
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
    for (const [slot, name] of [[damSlot, 'paldang_dam'], [phSlot, 'paldang_powerhouse']] as const) {
      const o = instantiate(lib, name);
      if (o) replaceChildren(slot, o);
    }
    map?.triggerRepaint();
  });

  // Blender 설비 GLB: 테인터 게이트 · 갠트리 크레인 · 주변압기 (실패하면 절차 모델 유지)
  loadEquipment('site_equipment.glb').then((lib) => {
    if (!lib) return;
    useOutdoorReflections(lib);
    for (const g of gates) {
      const obj = instantiate(lib, 'gate_paldang'); // 원점 = 트러니언 축 (그룹 회전으로 인양)
      if (obj) replaceChildren(g, obj);
    }
    for (const c of cranes) {
      const obj = instantiate(lib, 'gantry_crane');
      if (!obj) continue;
      obj.scale.set(...c.scale);
      replaceChildren(c.group, obj);
    }
    for (const t of trafos) {
      const obj = instantiate(lib, 'transformer');
      if (!obj) continue;
      obj.rotation.y = Math.PI / 2; // 방열기 −z → −u
      obj.scale.setScalar(0.75);
      replaceChildren(t, obj);
    }
    map?.triggerRepaint();
  });

  return {
    id: 'paldang-dam-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = sharedMapRenderer(m.getCanvas(), gl); // 모든 댐 레이어가 렌더러 하나를 공유
    },
    render(_gl, args) {
      const now = performance.now();
      // 멀리 있거나 화면 밖이면 그리기·애니메이션·연속 리페인트를 모두 건너뛴다 (댐이 늘어도 전국 화면이 무거워지지 않게)
      drawn = modelInView(map, frame.origin);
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
      // 지형 미사용 시 하류 수면을 지도 평면(0m)에 맞춘다
      altitude = on ? D.baseEL : -EL(PLANT.tailwater.baseEL);
      updateModelMatrix();
      map?.triggerRepaint();
    },
  };
}

/** 기본 구도(정면): 하류 상공에서 상류(팔당호)를 바라본다. 왼쪽 발전소, 오른쪽 남서 끝 */
const FRONT_DIR: [number, number] = [0.05, -1];
/** 측면 구도: 하류 좌안(남서) 상공에서 수문과 발전소를 비스듬히 */
const SIDE_DIR: [number, number] = [-0.6, -1];

export const paldangMap: SiteMap = {
  frame,
  createLayer: createDamLayer,
  hit: frame.rect(U_NE - 20, U_SW + 10, -30, 90),
  markerAt: frame.toLngLat(0, 0),
  views: {
    overview: { center: frame.toLngLat(-10, 140), zoom: 15.75, pitch: 60, bearing: frame.bearingOf(...FRONT_DIR) },
    side: { center: frame.toLngLat(40, 120), zoom: 15.9, pitch: 64, bearing: frame.bearingOf(...SIDE_DIR) },
    intro: { center: frame.toLngLat(0, -1100), zoom: 13.4, pitch: 45, bearing: frame.bearingOf(...FRONT_DIR) - 30 },
    enter: { center: frame.toLngLat(LAYOUT.unitU[1] + 11, 10), zoom: 17.8, pitch: 66, bearing: frame.bearingOf(...FRONT_DIR) },
  },
  sideLabel: '측면',
};
