/**
 * MapLibre 커스텀 레이어: 지도 위에 Three.js로 소양강댐 3D 모델을 올린다.
 * 형상·배치는 OSM 댐 부지·발전소 폴리곤과 실사 사진(하류 정면 항공, 하류 좌측 항공, 댐 마루에서 하류 조망)을 참고했다.
 *   - 소양호는 동쪽, 댐 마루는 호숫가를 따라 북서→남동으로 놓이고 하류는 서남서
 *   - 중앙 차수벽형 사력댐: 마루 폭 12m, 상류면 1:2.5, 하류면 1:2.3, 하류면 지그재그 관리도로
 *   - 남동쪽 끝 (하류에서 볼 때 오른쪽): 여수로 수문 5문 + 급경사 방류 수로 + 감세지
 *   - 북서쪽 (왼쪽): 저수지 안 취수탑 → (도수터널) → 산 중턱 조압수조 → 경사 수압관로 건물 → 하류 끝 발전소
 *   - 발전소(초록 지붕) 앞 방수로, 곡선 도류벽(초록 상판)으로 하천과 분리, 댐 직하류 광장, 송전탑
 *   - 물: GLSL 셰이더 (여수로 급류, 감세지 난류·물보라, 방수로 용승 거품, 하류 하천)
 *
 * 좌표계
 *  - 로컬 원점: 댐 축 중앙 (OSM 부지 폴리곤의 호숫가 변 중점), 높이 = 댐 기초 표고(EL.80m)
 *  - 로컬 +X(u): 댐 축 방향(남동쪽), +Z(w): 하류(서남서), +Y: 위. 단위 m
 *
 * 공개 DEM(약 30m)은 실제 지형과 수십 m 차이가 나므로, 모델은 실제 표고로 그리고
 * 지형보다 항상 앞에 보이도록 깊이 버퍼를 비운 뒤 렌더링한다 (충주댐과 동일).
 */
import { MercatorCoordinate, type Map as MLMap } from 'maplibre-gl';
import * as THREE from 'three';
import { SITES, type PlantSnapshot } from '@hydro/shared';
import { unitColor } from '../../ui/format';
import { SprayEmitter, createWaterMaterial, type WaterMaterial } from '../../water/waterMaterials';
import { DamFrame, modelInView, pickModel, sharedMapRenderer, type DamLayer, type SiteMap } from '../damFrame';
import { SpillRise } from '../../spillRise';
import { HIDDEN, collectSlot, instantiate, loadEquipment, replaceChildren, useOutdoorReflections } from '../../equipment';
import { buildHillFill } from '../hillFill';
import { fbm } from '../../plant/environment';

const PLANT = SITES.soyang;
const frame = new DamFrame(PLANT);

// ───────────── 배치 (단위 m, y = 표고 − EL.80) ─────────────
const D = PLANT.dam;
const SP = PLANT.spillway;
/** 지도 표시용: 하류 물 모델링을 시뮬레이터 하류 수위보다 이만큼 낮게 그린다 (m) */
const TAIL_DROP = 5;
const H = D.height;
const HW = D.crestWidth / 2;
const L = frame.length;
const PIER = 2.6;
const SP_TOTAL = SP.gates * SP.gateWidth + (SP.gates + 1) * PIER;
const LAYOUT = {
  /** 사력댐 몸체 범위 (u). 좌안 끝에서 마루 도로가 여수로 교량으로 이어진다 */
  embank0: -L / 2,
  embank1: 214,
  /** 여수로 구조물 자체 좌표 (u': 수문 폭 방향, w': 방류 방향). 실제 배치는 SPILL_POSE 로 옮긴다 */
  spill0: 196,
  spill1: 196 + SP_TOTAL,
  spillCrestY: SP.crestEL - D.baseEL,
  /** 계곡 바닥 (u) — 양안으로 갈수록 기초가 높아진다 */
  valley: [-60, 110] as [number, number],
  yard: 12, // 댐 직하류 광장·발전소 부지 (EL.92m, 추정)
  chuteEnd: 180,
  basin: { w0: 182, w1: 216, floor: -6 },
  /** 발전소 건물 (OSM 폴리곤 기준: 하류 끝 북쪽, 긴 변이 하류 방향, 방수로는 남동쪽(+u)을 향함) */
  powerhouse: { u: -47, w: 390, len: 62, depth: 24, rot: 1.2 },
  intake: { u: -190, w: -90 },
  surge: { u: -150, w: 262, y: 95 },
  tower: { u: 12, w: 322 },
};
const SP_C = (LAYOUT.spill0 + LAYOUT.spill1) / 2;
/**
 * 여수로 실제 배치 (위성영상 실측): 사력댐 좌안 끝에서 하류로 떨어진 암반 위,
 * 수문 중앙 마루가 댐 로컬 (u 272, w 64)에 오고 방류 방향이 하류에서 16° 우안(−u) 쪽으로 틀어져 있다.
 */
const SPILL_POSE = { u: 272, w: 64, rot: (16 * Math.PI) / 180 };
/** 여수로 좌표 (u', w') → 댐 로컬 (u, w) */
const spPoint = (u: number, w: number): [number, number] => {
  const c = Math.cos(SPILL_POSE.rot);
  const s = Math.sin(SPILL_POSE.rot);
  const du = u - SP_C;
  return [SPILL_POSE.u + du * c - w * s, SPILL_POSE.w + du * s + w * c];
};

/** 하류면 w (y: 기초로부터 높이) */
const downW = (y: number) => HW + D.downstreamSlope * (H - y);
/** 상류면 w */
const upW = (y: number) => -HW - D.upstreamSlope * (H - y);

/** u 위치의 기초 높이 (계곡 바닥 0 → 양안 접합부에서 마루 높이) */
function foundationY(u: number): number {
  const [a, b] = LAYOUT.valley;
  if (u < a) return Math.min(H, H * ((a - u) / (a - LAYOUT.embank0)) ** 0.8);
  if (u > b) return Math.min(H, H * ((u - b) / (LAYOUT.embank1 - b)) ** 0.8);
  return 0;
}

/** 발전소 건물 로컬 → 댐 로컬 (u, w) */
const PH = LAYOUT.powerhouse;
const phAxis: [number, number] = [Math.cos(PH.rot), -Math.sin(PH.rot)]; // 건물 길이 방향
const phFront: [number, number] = [Math.sin(PH.rot), Math.cos(PH.rot)]; // 하류(방수로) 방향
const phPoint = (x: number, z: number): [number, number] => [PH.u + x * phAxis[0] + z * phFront[0], PH.w + x * phAxis[1] + z * phFront[1]];
/** 흡출관 출구 (호기별) */
const OUTLETS = [-1, 1].map((k) => phPoint(k * 12, PH.depth / 2 + 3));

/** 사력댐 하류면: 쇄석 질감 + 지그재그 관리도로 (u: −L/2~여수로, v: 높이) */
function rockfillTexture(roads: boolean): THREE.Texture {
  const W = 2048;
  const Hh = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = Hh;
  const g = c.getContext('2d')!;
  g.fillStyle = roads ? '#8d867a' : '#9a958b';
  g.fillRect(0, 0, W, Hh);
  // 쇄석: 크고 작은 돌 반점
  for (let i = 0; i < 60000; i++) {
    const v = 95 + Math.random() * 90;
    const warm = Math.random() * 14;
    g.fillStyle = `rgba(${v + warm},${v + warm * 0.4},${v - 6},${0.25 + Math.random() * 0.35})`;
    const s = 1 + Math.random() * 3.2;
    g.fillRect(Math.random() * W, Math.random() * Hh, s, s * (0.6 + Math.random() * 0.6));
  }
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `rgba(40,38,34,${0.15 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * W, Math.random() * Hh, 1 + Math.random() * 2, 1 + Math.random());
  }
  const toX = (u: number) => ((u - LAYOUT.embank0) / (LAYOUT.embank1 - LAYOUT.embank0)) * W;
  const toY = (y: number) => (1 - y / H) * Hh;
  if (roads) {
    // 사진 기준: 마루 우안 끝에서 시작해 좌우로 꺾이며 내려가는 관리도로 (소단)
    // 꺾이는 점은 그 높이에서 사면이 끝나는 양안 기초선(foundationY)보다 안쪽이어야 도로가 끊기지 않는다
    const [va, vb] = LAYOUT.valley;
    const edgeL = (y: number) => va - (va - LAYOUT.embank0) * Math.max(0, y / H) ** 1.25; // foundationY 역함수 (우안)
    const edgeR = (y: number) => vb + (LAYOUT.embank1 - vb) * Math.max(0, y / H) ** 1.25; // (좌안)
    const IN = 14; // 기초선에서 안쪽 여유 (m)
    const turnL = (y: number): [number, number] => [edgeL(y - 6) + IN, y];
    const turnR = (y: number): [number, number] => [edgeR(y - 6) - IN, y];
    const path: [number, number][] = [turnL(119), turnR(93), turnL(66), turnR(43), turnL(21), [70, 4]];
    const stroke = (width: number, color: string) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineJoin = 'round';
      g.beginPath();
      path.forEach(([u, y], i) => (i ? g.lineTo(toX(u), toY(y)) : g.moveTo(toX(u), toY(y))));
      g.stroke();
    };
    stroke(16, 'rgba(70,66,58,0.55)'); // 도로 비탈 그림자
    stroke(11, '#c4bdae'); // 포장 노면
    stroke(1.5, 'rgba(255,255,255,0.35)');
    // 하단(계곡부) 식생과 젖은 기초부
    const veg = g.createLinearGradient(0, Hh * 0.86, 0, Hh);
    veg.addColorStop(0, 'rgba(60,82,48,0)');
    veg.addColorStop(1, 'rgba(60,82,48,0.55)');
    g.fillStyle = veg;
    g.fillRect(0, 0, W, Hh);
    // 좌안 여수로 접합부의 밝은 절토면 (사진의 흰 비탈)
    const cut = g.createLinearGradient(W * 0.86, 0, W, 0);
    cut.addColorStop(0, 'rgba(225,222,214,0)');
    cut.addColorStop(1, 'rgba(225,222,214,0.75)');
    g.fillStyle = cut;
    g.fillRect(0, Hh * 0.08, W, Hh);
  } else {
    // 상류면: 수위 변동으로 생긴 밝은 띠 (저수위~만수위)
    const yLo = toY(PLANT.reservoir.lowWL - D.baseEL);
    const yHi = toY(PLANT.reservoir.normalWL - D.baseEL);
    const band = g.createLinearGradient(0, yHi, 0, yLo);
    band.addColorStop(0, 'rgba(232,226,210,0.55)');
    band.addColorStop(1, 'rgba(232,226,210,0.1)');
    g.fillStyle = band;
    g.fillRect(0, yHi, W, yLo - yHi);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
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
  /** 산비탈을 지도 지형(DEM) 고도에 맞춰 다시 만든다. 지형 타일이 아직 없으면 false */
  let fitHillToTerrain: (m: MLMap) => boolean = () => true;
  let hillOnTerrain = false;
  let hillTry = 0;
  let last = performance.now();
  let drawn = false; // 마지막 프레임에 모델을 그렸는지 (안 그렸으면 피킹도 하지 않음)

  // ── 루트: 로컬(u, y, w) → three 월드(x=east, y=up, z=south) ──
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
    chute: new THREE.MeshStandardMaterial({ color: 0xc9c5bb, roughness: 0.85, side: THREE.DoubleSide }),
    rockDown: new THREE.MeshStandardMaterial({ map: rockfillTexture(true), roughness: 1, side: THREE.DoubleSide }),
    rockUp: new THREE.MeshStandardMaterial({ map: rockfillTexture(false), roughness: 1, side: THREE.DoubleSide }),
    road: new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.6 }),
    whiteShade: new THREE.MeshStandardMaterial({ color: 0xdcdcd6, roughness: 0.65 }),
    blue: new THREE.MeshStandardMaterial({ color: 0x2563a8, roughness: 0.5 }),
    window: new THREE.MeshStandardMaterial({ color: 0x1c3550, roughness: 0.25, metalness: 0.3, emissive: 0x0b2440, emissiveIntensity: 0.4 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xaab4be, metalness: 0.6, roughness: 0.45 }),
    gate: new THREE.MeshStandardMaterial({ color: 0x2f8f8a, metalness: 0.45, roughness: 0.45, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.9 }),
    trafo: new THREE.MeshStandardMaterial({ color: 0x7c8a74, roughness: 0.55, metalness: 0.25 }),
    roofGreen: new THREE.MeshStandardMaterial({ color: 0x6fbf7a, roughness: 0.6 }),
    roofTeal: new THREE.MeshStandardMaterial({ color: 0x3aa596, roughness: 0.6 }),
    pad: new THREE.MeshStandardMaterial({ color: 0xa7a89f, roughness: 0.95 }),
    lawn: new THREE.MeshStandardMaterial({ color: 0x5e8a46, roughness: 1 }),
    rock: new THREE.MeshStandardMaterial({ color: 0x6e6a5e, roughness: 1 }),
  };
  for (const [k, m] of Object.entries(M)) m.name = k;

  const box =(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  /** (w, y) 단면 Shape을 u 방향으로 u0~u1 만큼 압출 */
  const extrudeSection = (shape: THREE.Shape, u0: number, u1: number, m: THREE.Material, parent: THREE.Object3D) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: u1 - u0, bevelEnabled: false });
    g.rotateY(-Math.PI / 2);
    g.translate(u1, 0, 0);
    const mesh = new THREE.Mesh(g, m);
    parent.add(mesh);
    return mesh;
  };
  /** 평면 (u, w) 다각형을 y0~y1 높이로 압출 */
  const extrudePlan = (pts: [number, number][], y0: number, y1: number, m: THREE.Material, parent: THREE.Object3D) => {
    const s = new THREE.Shape(pts.map(([u, w]) => new THREE.Vector2(u, -w)));
    const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); // shape (u, −w) → (u, ·, w), 압출 → +y
    g.translate(0, y0, 0);
    const mesh = new THREE.Mesh(g, m);
    parent.add(mesh);
    return mesh;
  };
  /** a → b 를 잇는 직육면체 (폭 w, 높이 h) */
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, m: THREE.Material, parent: THREE.Object3D) => {
    const dir = b.clone().sub(a);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, dir.length()), m);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    parent.add(mesh);
    return mesh;
  };

  // ↓ 사력댐 몸체 · 마루 · 정상 광장 → 슬롯 'dam' (GLB soyang_dam 으로 교체)
  const damStart = root.children.length;
  // ── 사력댐 몸체: u 방향 격자, 각 열은 기초 높이 ~ 마루까지의 상·하류 사면 ──
  {
    const COLS = 104;
    const ROWS = 28;
    const face = (side: 'up' | 'down') => {
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= COLS; i++) {
        const u = LAYOUT.embank0 + ((LAYOUT.embank1 - LAYOUT.embank0) * i) / COLS;
        const yb = foundationY(u);
        for (let j = 0; j <= ROWS; j++) {
          const y = H - ((H - yb) * j) / ROWS;
          pos.push(u, y, side === 'down' ? downW(y) : upW(y));
          uv.push(i / COLS, y / H);
        }
      }
      for (let i = 0; i < COLS; i++)
        for (let j = 0; j < ROWS; j++) {
          const a = i * (ROWS + 1) + j;
          const b = a + ROWS + 1;
          // 바깥쪽(하류면 +w, 상류면 −w)으로 법선이 향하도록 감는 방향을 맞춘다
          if (side === 'down') idx.push(a, a + 1, b, b, a + 1, b + 1);
          else idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      root.add(new THREE.Mesh(g, side === 'down' ? M.rockDown : M.rockUp));
    };
    face('down');
    face('up');
  }

  // ── 마루: 도로, 난간, 가로등, 우안 전망 광장 ──
  {
    const u0 = LAYOUT.embank0 - 30;
    const u1 = LAYOUT.embank1 + 10;
    for (const [a, b] of [[u0, u1]]) {
      const len = b - a;
      const cu = (a + b) / 2;
      box(len, 3, D.crestWidth, M.concreteLight, cu, H - 1.5, 0, root); // 마루 콘크리트
      box(len, 0.4, D.crestWidth - 3, M.road, cu, H + 0.2, 0, root);
      for (const w of [-HW + 0.3, HW - 0.3]) box(len, 1.2, 0.45, M.concreteLight, cu, H + 0.6, w, root);
    }
    for (let u = u0 + 8; u < u1; u += 24) {
      box(0.35, 7, 0.35, M.steel, u, H + 3.5, HW - 0.6, root);
      box(1.8, 0.35, 0.6, M.white, u - 0.7, H + 7, HW - 0.6, root);
    }
    // 우안 끝 정상 광장·관리동
    box(34, 3, 30, M.pad, LAYOUT.embank0 - 40, H - 1.5, -6, root);
    box(16, 7, 11, M.white, LAYOUT.embank0 - 44, H + 3.5, -12, root);
    box(17, 1, 12, M.roofTeal, LAYOUT.embank0 - 44, H + 7.4, -12, root);
  }

  const damSlot = collectSlot(root, damStart, 'dam');

  // ── 여수로: 피어, 권양기실, 레디얼 게이트 5문 (spG: 여수로 자체 좌표 → SPILL_POSE 로 회전·이동) ──
  const spG = new THREE.Group();
  {
    const [pu, pw] = spPoint(0, 0);
    spG.rotation.y = -SPILL_POSE.rot;
    // spPoint(0,0) 은 u'=0 의 위치이므로, 그룹 원점 = 여수로 좌표 원점
    spG.position.set(pu, 0, pw);
  }
  root.add(spG);
  const gates: THREE.Mesh[] = [];
  const trafos: THREE.Group[] = [];
  let towerLattice: THREE.InstancedMesh | null = null;
  const yc = LAYOUT.spillCrestY;
  {
    // 오지 월류부 (사력댐과 별개의 콘크리트 구조물, 좌안 암반 위)
    const og = new THREE.Shape();
    og.moveTo(-26, yc - 30);
    og.lineTo(-26, yc - 3);
    og.quadraticCurveTo(-6, yc + 2, 0, yc + 2);
    og.quadraticCurveTo(10, yc + 2, 24, yc - 8);
    og.lineTo(24, yc - 30);
    og.closePath();
    extrudeSection(og, LAYOUT.spill0, LAYOUT.spill1, M.concreteLight, spG);
    const top = H + 1;
    for (let i = 0; i <= SP.gates; i++) {
      const u = LAYOUT.spill0 + PIER / 2 + i * (SP.gateWidth + PIER);
      const pier = new THREE.Shape();
      pier.moveTo(-22, yc - 4);
      pier.lineTo(-25, yc + 4);
      pier.lineTo(-22, top);
      pier.lineTo(16, top);
      pier.lineTo(20, yc + 4);
      pier.lineTo(20, yc - 4);
      pier.closePath();
      extrudeSection(pier, u - PIER / 2, u + PIER / 2, M.concreteLight, spG);
      if (i < SP.gates) {
        const uc = u + (SP.gateWidth + PIER) / 2;
        // 레디얼 게이트: 하류측 트러니언(w=13.5) 중심, 상류로 볼록한 스킨플레이트가 월류부 마루(yc+2)에 닿는다
        const gate = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, SP.gateWidth - 0.4, 24, 1, true, Math.PI * 0.55, Math.PI * 0.42), M.gate);
        gate.rotation.z = Math.PI / 2;
        gate.position.set(uc, yc + 0.8, 13.5);
        gate.userData.baseY = yc + 0.8;
        spG.add(gate);
        gates.push(gate);
      }
    }
    // 권양기실 (사진의 청록색 지붕 연속 건물)
    box(SP_TOTAL + 2, 6, 8, M.white, SP_C, top + 3, -4, spG);
    box(SP_TOTAL + 3, 0.8, 9, M.roofTeal, SP_C, top + 6.4, -4, spG);
    for (let k = 0; k < SP.gates; k++) box(5, 2, 0.1, M.window, LAYOUT.spill0 + PIER + SP.gateWidth / 2 + k * (SP.gateWidth + PIER), top + 3.4, 0.06, spG);
    box(SP_TOTAL + 6, 1.2, 9, M.concreteLight, SP_C, top - 0.6, 17, spG); // 교량 (수문 하류측)
    for (const w of [12.8, 21.2]) box(SP_TOTAL + 6, 1.1, 0.4, M.concreteLight, SP_C, top + 0.5, w, spG);
    // 마루 도로 → 교량 연결 램프
    for (const u of [LAYOUT.spill0 - 6, LAYOUT.spill1 + 6]) box(10, 1.2, 22, M.concreteLight, u, top - 0.6, 9, spG);
    // 댐 마루 좌안 끝 → 여수로 교량 접속 도로
    const [cu, cw] = spPoint(LAYOUT.spill0 - 6, -2);
    beam(new THREE.Vector3(LAYOUT.embank1 + 8, H - 0.6, 0), new THREE.Vector3(cu, top - 0.6, cw), 10, 1.4, M.concreteLight, root);
    beam(new THREE.Vector3(LAYOUT.embank1 + 8, H + 0.2, 0), new THREE.Vector3(cu, top + 0.2, cw), 7, 0.4, M.road, root);
  }

  // ── 방류 수로 (급경사 슈트) + 도류벽 + 감세지 ──
  const chutePath: THREE.Vector2[] = []; // (w, y) 수로 바닥
  {
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      chutePath.push(new THREE.Vector2(t * 30, yc + 2 - 12 * t * t));
    }
    const yTop = yc - 10;
    const yBot = 4;
    const steps = 30;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const w = 30 + (LAYOUT.chuteEnd - 30) * t;
      // 하단에서 완만해지는 포물선 (감세지 진입)
      const y = yTop + (yBot - yTop) * (1 - (1 - t) ** 1.25);
      chutePath.push(new THREE.Vector2(w, y));
    }
    chutePath.push(new THREE.Vector2(LAYOUT.basin.w0, LAYOUT.basin.floor + 0.5));
    // 수로 바닥 판
    const pos: number[] = [];
    const idx: number[] = [];
    chutePath.forEach((p) => {
      pos.push(LAYOUT.spill0, p.y - 0.4, p.x, LAYOUT.spill1, p.y - 0.4, p.x);
    });
    for (let k = 0; k < chutePath.length - 1; k++) {
      const a = k * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    spG.add(new THREE.Mesh(g, M.chute));
    // 양측 도류벽 (수로를 따라 높이 7m) + 하부 받침 (지형과 이어 줌)
    for (const u of [LAYOUT.spill0 - 1.5, LAYOUT.spill1 + 1.5]) {
      for (let k = 0; k < chutePath.length - 1; k++) {
        const a = chutePath[k];
        const b = chutePath[k + 1];
        beam(new THREE.Vector3(u, a.y + 3, a.x), new THREE.Vector3(u, b.y + 3, b.x), 3, 7, M.concreteLight, spG);
        beam(new THREE.Vector3(u, a.y - 6, a.x), new THREE.Vector3(u, b.y - 6, b.x), 3.4, 12, M.concreteDark, spG);
      }
    }
    // 감세지
    const B = LAYOUT.basin;
    const bw = SP_TOTAL;
    box(bw + 8, 1.2, B.w1 - B.w0, M.concreteDark, SP_C, B.floor, (B.w0 + B.w1) / 2, spG);
    for (const s of [-1, 1]) box(3, 22, B.w1 - B.w0, M.concreteLight, SP_C + s * (bw / 2 + 1.5), B.floor + 11, (B.w0 + B.w1) / 2, spG);
    for (let k = 0; k < 4; k++) box(4, 5, 4, M.concrete, LAYOUT.spill0 + 10 + k * ((bw - 20) / 3), B.floor + 2.5, B.w0 + 28, spG); // 감세 블록
    box(bw, 5, 3, M.concrete, SP_C, B.floor + 2.5, B.w1 - 4, spG); // 끝턱
  }

  // ── 댐 직하류 광장 (잔디·주차장) + 하천 쪽 옹벽 (위성영상 실측 윤곽) ──
  //    광장은 감세지 좌측에서 하천 쪽으로 사선을 그리며 내려와, 발전소 앞에서 쐐기 모양 녹지(도류벽)로 끝난다
  const YARD = LAYOUT.yard;
  const WEDGE_ROOT: [number, number] = [-22, 370];
  const WEDGE_TIP: [number, number] = [47, 487];
  const shore: [number, number][] = [[172, 262], [121, 310], [56, 400], WEDGE_TIP];
  const padPlan: [number, number][] = [
    [-30, 330], [-20, 296], [0, 284], [110, 284], [150, 200], [200, 150], ...shore, [44, 488], WEDGE_ROOT, [-30, 345],
  ];
  extrudePlan(padPlan, -3, YARD, M.pad, root);
  extrudePlan([[30, 298], [105, 296], [150, 250], [160, 256], [116, 313], [66, 380], [30, 380]], YARD, YARD + 0.3, M.lawn, root);
  extrudePlan([[-12, 376], [50, 404], [44, 476]], YARD, YARD + 0.3, M.lawn, root); // 쐐기 녹지
  // 하천 쪽 옹벽: 물가 윤곽을 따라
  for (let k = 0; k < shore.length - 1; k++) {
    const [a, b] = [shore[k], shore[k + 1]];
    beam(new THREE.Vector3(a[0], (YARD - 4) / 2, a[1]), new THREE.Vector3(b[0], (YARD - 4) / 2, b[1]), 1.5, YARD + 4, M.concreteDark, root);
  }
  // 방수로·하천 분리 도류벽 (사진의 초록 상판 곡선 벽): 발전소 앞 방수로와 여수로 쪽 소를 나눈다
  const divider: [number, number][] = [WEDGE_ROOT, WEDGE_TIP, [WEDGE_TIP[0] + 3.5, WEDGE_TIP[1] - 2], [WEDGE_ROOT[0] + 4, WEDGE_ROOT[1] - 1]];
  extrudePlan(divider, -4, YARD - 1, M.concreteLight, root);
  extrudePlan(divider, YARD - 1, YARD + 0.8, M.roofGreen, root);

  // ── 취수탑 (저수지 안) + 접근 교량 ──
  {
    const I = LAYOUT.intake;
    box(16, H + 6 - 40, 14, M.concrete, I.u, (H + 6 + 40) / 2, I.w, root);
    box(18, 8, 16, M.white, I.u, H + 10, I.w, root);
    box(19, 1, 17, M.roofTeal, I.u, H + 14.5, I.w, root);
    for (const k of [-1, 1]) box(0.1, 2.2, 10, M.window, I.u + k * 9.05, H + 10.5, I.w, root);
    box(44, 1.6, 6, M.concreteLight, I.u - 30, H + 3, I.w, root);
    for (const du of [-42, -28]) box(2.5, 40, 2.5, M.concrete, I.u + du, H + 2 - 20, I.w, root);
  }

  // ── 조압수조 (산 중턱 원통) + 경사 수압관로 건물 ──
  {
    const S = LAYOUT.surge;
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 9.5, 30, 40), M.white);
    tank.position.set(S.u, S.y + 15, S.w);
    root.add(tank);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(9.06, 9.06, 4, 40, 1, true), M.blue);
    band.position.set(S.u, S.y + 20, S.w);
    root.add(band);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(9.8, 9.8, 1, 40), M.concreteDark);
    cap.position.set(S.u, S.y + 30.5, S.w);
    root.add(cap);
    box(26, 8, 26, M.rock, S.u, S.y - 3, S.w, root);
    // 경사 수압관로 건물: 조압수조 아래 → 발전소 뒤편 (사진의 흰 경사 지붕)
    const [bu, bw] = phPoint(-6, -PH.depth / 2 - 4);
    const a = new THREE.Vector3(S.u + 8, S.y - 2, S.w + 10);
    const b = new THREE.Vector3(bu, YARD + 8, bw);
    beam(a, b, 15, 9, M.white, root);
    beam(a.clone().add(new THREE.Vector3(0, 4.9, 0)), b.clone().add(new THREE.Vector3(0, 4.9, 0)), 15.6, 0.8, M.whiteShade, root);
    beam(a.clone().add(new THREE.Vector3(0, -8, 0)), b.clone().add(new THREE.Vector3(0, -8, 0)), 13, 8, M.concreteDark, root);
  }

  // ── 발전소 건물 (초록 지붕, 2단) ──
  const beacons: { mat: THREE.MeshStandardMaterial; halo: THREE.Mesh }[] = [];
  let phSlot: THREE.Group;
  {
    const g = new THREE.Group();
    g.position.set(PH.u, 0, PH.w);
    g.rotation.y = PH.rot;
    root.add(g);
    const top = YARD + 22;
    const base = -4;
    box(PH.len, top - base, PH.depth, M.white, 0, (top + base) / 2, 0, g);
    box(PH.len + 0.6, 1.2, PH.depth + 0.6, M.roofGreen, 0, top + 0.6, 0, g);
    // 상부 별동 (사진의 2층 매스)
    box(PH.len - 22, 7, PH.depth - 8, M.white, -6, top + 3.5, -2, g);
    box(PH.len - 21.4, 0.9, PH.depth - 7.4, M.roofGreen, -6, top + 7.4, -2, g);
    // 측면 별관 (하천 쪽, 낮은 초록 지붕)
    box(16, 10, 18, M.white, PH.len / 2 + 8, YARD + 5, 2, g);
    box(17, 0.8, 19, M.roofGreen, PH.len / 2 + 8, YARD + 10.4, 2, g);
    // 하류면: 파란 띠 + 세로창, 흡출관 출구
    box(PH.len - 2, 2.2, 0.3, M.blue, 0, top - 3, PH.depth / 2 + 0.15, g);
    for (let x = -PH.len / 2 + 4; x <= PH.len / 2 - 4; x += 4.5) box(1.6, 9, 0.2, M.window, x, top - 10, PH.depth / 2 + 0.12, g);
    for (const k of [-1, 1]) box(12, 6, 0.6, M.dark, k * 12, 2, PH.depth / 2 + 0.4, g);
    phSlot = collectSlot(g, 0, 'powerhouse'); // ↑ 건물 → 슬롯 'powerhouse' (GLB soyang_powerhouse 로 교체)
    // 주변압기 (건물 상류측)
    for (const k of [-1, 1]) {
      // 그룹 원점 = 바닥 중심 (GLB transformer 로 교체)
      const t = new THREE.Group();
      t.position.set(k * 12, YARD, -PH.depth / 2 - 6);
      g.add(t);
      box(8, 7, 6, M.trafo, 0, 3.5, 0, t);
      for (let f = -3; f <= 3; f++) box(0.25, 5, 1.4, M.dark, f, 3.2, -3.6, t);
      trafos.push(t);
    }
    box(PH.len, YARD + 3, 14, M.pad, 0, (YARD - 3) / 2, -PH.depth / 2 - 7, g);
    for (const k of [-1, 1]) {
      const mat = new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 1.2 });
      const bc = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.6, 24), mat);
      bc.position.set(k * 12, top + 2, PH.depth / 2 - 5);
      g.add(bc);
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(3, 5, 32),
        new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
      );
      halo.rotation.x = -Math.PI / 2;
      halo.position.set(k * 12, top + 1.7, PH.depth / 2 - 5);
      g.add(halo);
      beacons.push({ mat, halo });
    }
  }

  // ── 송전탑 (방수로 옆 광장) + 송전선 ──
  {
    const T = LAYOUT.tower;
    const Ht = 48;
    const parts: THREE.Matrix4[] = [];
    const add = (a: THREE.Vector3, b: THREE.Vector3, r: number) => {
      const dir = b.clone().sub(a);
      parts.push(
        new THREE.Matrix4().compose(
          a.clone().add(b).multiplyScalar(0.5),
          new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()),
          new THREE.Vector3(r, dir.length(), r),
        ),
      );
    };
    const leg = (sx: number, sz: number, y: number) => new THREE.Vector3(T.u + sx * (5 - (3.8 * y) / Ht), YARD + y, T.w + sz * (5 - (3.8 * y) / Ht));
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) add(leg(sx, sz, 0), leg(sx, sz, Ht), 0.45);
    for (let y = 8; y < Ht; y += 8) {
      for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]] as const) {
        add(leg(a[0], a[1], y), leg(b[0], b[1], y), 0.25);
        add(leg(a[0], a[1], y - 8), leg(b[0], b[1], y), 0.18);
      }
    }
    for (const y of [Ht - 10, Ht - 2]) add(new THREE.Vector3(T.u - 9, YARD + y, T.w), new THREE.Vector3(T.u + 9, YARD + y, T.w), 0.5);
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.5, 0.5, 1, 6), M.steel, parts.length);
    parts.forEach((m, i) => inst.setMatrixAt(i, m));
    root.add(inst);
    towerLattice = inst;
    const lineMat = new THREE.LineBasicMaterial({ color: 0x2a2f36 });
    const [su, sw] = phPoint(10, -PH.depth / 2 - 6);
    for (let k = -1; k <= 1; k++) {
      const a = new THREE.Vector3(su + k * 3, YARD + 14, sw);
      const b = new THREE.Vector3(T.u + k * 8, YARD + Ht - 10, T.w);
      const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, -4, 0));
      root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(24)), lineMat));
    }
  }

  // ── 물 표현 ──
  const waters: { mesh: THREE.Mesh; mat: WaterMaterial; offset: number }[] = [];
  const addWater = (mesh: THREE.Mesh, mat: WaterMaterial, offset: number) => {
    mesh.renderOrder = 2;
    waters.push({ mesh, mat, offset });
    return mesh;
  };
  /** 평면 다각형 수면: UV를 외접 사각형 기준 0~1로 (v=1이 상류) */
  const planWater = (pts: [number, number][], opts: Omit<Parameters<typeof createWaterMaterial>[0], 'size'>) => {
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
    return { mesh, mat, toSrc: (u: number, w: number): [number, number] => [u - u0, size[1] - (w - w0)] };
  };

  // 방수로 + 댐 직하류 하천 (위성영상 실측 윤곽): 발전소 앞 방수로와 여수로 감세지 물이 쐐기 녹지 끝에서 합쳐져
  // 폭 130~170m로 곧게 흘러 내려간다. 하류 끝은 페이드로 위성영상의 하천에 이어진다
  const riverPlan: [number, number][] = [
      phPoint(PH.len / 2, PH.depth / 2 + 0.8), [WEDGE_ROOT[0] + 1, WEDGE_ROOT[1]], [WEDGE_TIP[0] - 1, WEDGE_TIP[1] + 1],
      ...shore.slice(0, -1).reverse(), spPoint(LAYOUT.spill0 - 4, LAYOUT.basin.w1 - 1), spPoint(LAYOUT.spill1 + 4, LAYOUT.basin.w1 - 1),
      // 좌안(여수로 쪽) 물가 → 하류
      [215, 343], [194, 408], [170, 482], [146, 531], [125, 572], [121, 654], [129, 736], [150, 817], [178, 899],
      // 우안(발전소 쪽) 물가 → 상류
      [48, 899], [25, 785], [7, 703], [-9, 638], [-23, 572], [-35, 507], [-42, 449], phPoint(-PH.len / 2, PH.depth / 2 + 0.8),
  ];
  const river = planWater(
    riverPlan,
    { flowDir: [0, -1], speed: 1.4, stretch: [1, 0.7], deep: 0x1d5a5c, shallow: 0x3f9a92, foam: 0.1, opacity: 0.86, fixedView: true, waveHeight: 0.25, edgeFade: [25, 110], edgeSides: [0, 0, 1, 0] },
  );
  root.add(addWater(river.mesh, river.mat, 0));

  // ── 주변 산비탈 (위성사진이 평면으로 비치던 양안 · 댐과 여수로 사이) ──
  {
    const inPoly = (pts: [number, number][], u: number, w: number) => {
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [ui, wi] = pts[i];
        const [uj, wj] = pts[j];
        if (wi > w !== wj > w && u < ((uj - ui) * (w - wi)) / (wj - wi) + ui) inside = !inside;
      }
      return inside;
    };
    const c16 = Math.cos(SPILL_POSE.rot);
    const s16 = Math.sin(SPILL_POSE.rot);
    /** 댐 로컬 (u, w) → 여수로 좌표 (u', w') */
    const toSp = (u: number, w: number): [number, number] => {
      const du = u - SPILL_POSE.u;
      const dw = w - SPILL_POSE.w;
      return [SP_C + du * c16 + dw * s16, -du * s16 + dw * c16];
    };
    const chuteY = (w: number) => {
      for (let k = 1; k < chutePath.length; k++) {
        const a = chutePath[k - 1];
        const b = chutePath[k];
        if (w <= b.x) return a.y + ((b.y - a.y) * (w - a.x)) / Math.max(1e-3, b.x - a.x);
      }
      return chutePath[chutePath.length - 1].y;
    };
    /** 선분 a→b 까지 거리와 매개변수 t */
    const segDist = (a: [number, number], b: [number, number], u: number, w: number): [number, number] => {
      const du = b[0] - a[0];
      const dw = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((u - a[0]) * du + (w - a[1]) * dw) / (du * du + dw * dw)));
      return [Math.hypot(u - a[0] - t * du, w - a[1] - t * dw), t];
    };
    const S = LAYOUT.surge;
    const [pbu, pbw] = phPoint(-6, -PH.depth / 2 - 4);
    const pA: [number, number] = [S.u + 8, S.w + 10];
    const pB: [number, number] = [pbu, pbw];
    const [cu, cw] = spPoint(LAYOUT.spill0 - 6, -2);
    const phPlan: [number, number][] = [
      phPoint(-PH.len / 2 - 3, -PH.depth / 2 - 15), phPoint(PH.len / 2 + 17, -PH.depth / 2 - 15),
      phPoint(PH.len / 2 + 17, PH.depth / 2 + 1), phPoint(-PH.len / 2 - 3, PH.depth / 2 + 1),
    ];
    const B = LAYOUT.basin;
    const FLOOR = -3;
    const level = (u: number, w: number): number => {
      // 여수로 (월류부·교량 램프·급경사 수로·감세지)
      const [su, sw] = toSp(u, w);
      const inSp = su > LAYOUT.spill0 - 4 && su < LAYOUT.spill1 + 4;
      if (su > LAYOUT.spill0 - 12 && su < LAYOUT.spill1 + 12 && sw > -4 && sw < 22) return H - 3;
      if (inSp && sw > -30 && sw < 24) return yc - 8;
      if (inSp && sw >= 24 && sw < B.w0) {
        const inner = su > LAYOUT.spill0 && su < LAYOUT.spill1;
        return chuteY(sw) + (inner ? -3 : 5);
      }
      if (su > LAYOUT.spill0 - 6 && su < LAYOUT.spill1 + 6 && sw >= B.w0 - 2 && sw < B.w1 + 2) {
        const inner = su > LAYOUT.spill0 - 1 && su < LAYOUT.spill1 + 1 && sw < B.w1;
        return inner ? -8 : B.floor + 18;
      }
      // 하천·방수로 바닥, 광장
      if (inPoly(riverPlan, u, w)) return FLOOR;
      if (inPoly(padPlan, u, w)) return YARD - 0.5;
      if (inPoly(phPlan, u, w)) return YARD - 1;
      // 사력댐: 마루 · 하류면 · 상류면 (산은 사면 바로 아래까지만)
      if (u > LAYOUT.embank0 - 30 && u < LAYOUT.embank1 + 10 && Math.abs(w) <= HW) return H - 3;
      if (u >= LAYOUT.embank0 && u <= LAYOUT.embank1) {
        const yb = foundationY(u);
        if (w > HW && w <= downW(yb)) return H - (w - HW) / D.downstreamSlope - 1.2;
        if (w < -HW && w >= upW(yb)) return H - (-HW - w) / D.upstreamSlope - 1.2;
      }
      // 우안 정상 광장 · 마루 → 여수로 접속 도로
      if (Math.abs(u - (LAYOUT.embank0 - 40)) < 18 && Math.abs(w + 6) < 16) return H - 3;
      if (segDist([LAYOUT.embank1 + 8, 0], [cu, cw], u, w)[0] < 7) return H - 3;
      // 조압수조 받침 · 경사 수압관로 건물
      if (Math.abs(u - S.u) < 14 && Math.abs(w - S.w) < 14) return S.y - 1;
      const [pd, pt] = segDist(pA, pB, u, w);
      if (pd < 9) return THREE.MathUtils.lerp(S.y - 2, YARD + 8, pt) - 7;
      return Infinity;
    };
    const U0 = LAYOUT.embank0 - 140;
    const U1 = 540; // 우안(여수로 바깥) 산: 페이드 띠가 여수로에 붙지 않도록 넉넉히
    const W0 = -40;
    const W1 = 480;
    const makeHill = (natural: (u: number, w: number) => number, relief: number) =>
      buildHillFill({
        u0: U0, u1: U1, w0: W0, w1: W1, cell: 4,
        level,
        natural,
        slope: (u, w) => 0.72 + 0.35 * (fbm(u / 90 - 4, w / 90 + 6, 3) - 0.5),
        fade: (u, w) => THREE.MathUtils.smoothstep(Math.min(u - U0, U1 - u, W1 - w, (w - W0) * 2), 0, 90),
        floor: FLOOR,
        relief,
      });
    // 처음에는 가상 산 높이로 그리고, 지도 지형(DEM)이 들어오면 실제 고도로 다시 만든다 (나무·산비탈이 지도 지형에 붙도록)
    let hill = makeHill((u, w) => H + 45 + 50 * fbm(u / 220 + 2, w / 220 - 3, 3), 1);
    root.add(hill);
    const DEM_STEP = 8;
    const nu = Math.ceil((U1 - U0) / DEM_STEP) + 1;
    const nw = Math.ceil((W1 - W0) / DEM_STEP) + 1;
    fitHillToTerrain = (m: MLMap) => {
      const z = new Float32Array(nu * nw);
      for (let j = 0; j < nw; j++)
        for (let i = 0; i < nu; i++) {
          const e = m.queryTerrainElevation(frame.toLngLat(U0 + i * DEM_STEP, W0 + j * DEM_STEP));
          // 타일이 아직 없으면 null 또는 0 근처 → 다음에 다시 시도 (이 일대 실제 고도는 EL.80m 이상)
          if (e === null || e < 40) return false;
          z[j * nu + i] = e - D.baseEL;
        }
      const dem = (u: number, w: number) => {
        const fu = THREE.MathUtils.clamp((u - U0) / DEM_STEP, 0, nu - 1.001);
        const fw = THREE.MathUtils.clamp((w - W0) / DEM_STEP, 0, nw - 1.001);
        const i = Math.floor(fu);
        const j = Math.floor(fw);
        const tu = fu - i;
        const tw = fw - j;
        const k = j * nu + i;
        return THREE.MathUtils.lerp(THREE.MathUtils.lerp(z[k], z[k + 1], tu), THREE.MathUtils.lerp(z[k + nu], z[k + nu + 1], tu), tw);
      };
      const next = makeHill(dem, 0.15);
      root.remove(hill);
      hill.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      root.add(next);
      hill = next;
      return true;
    };
  }
  OUTLETS.forEach(([u, w], i) => river.mat.uniforms.uSources.value[i].set(...river.toSrc(u, w), 0, 9));
  const boil = new SprayEmitter(
    260,
    (o) => {
      const [u, w] = OUTLETS[Math.floor(Math.random() * OUTLETS.length)];
      o.set(u + (Math.random() - 0.5) * 9, waterY + 0.2, w + Math.random() * 10);
    },
    (o) => o.set(phFront[0] * 2.5 + (Math.random() - 0.5) * 1.5, 1.5 + Math.random() * 2.5, phFront[1] * 2.5 + Math.random() * 2),
    { size: 5, attenuate: false, lifetime: 1.4, gravity: 5 },
  );
  root.add(boil.points);

  // 여수로 방류: 문비별 리본 메시 (월류부 → 슈트 → 감세지)
  const bays: { mesh: THREE.Mesh; mat: WaterMaterial; u: number; open: number }[] = [];
  {
    const path = chutePath.map((p) => new THREE.Vector2(p.x, p.y + 0.7));
    path[0].y += 1.6;
    const cum = [0];
    for (let k = 1; k < path.length; k++) cum.push(cum[k - 1] + path[k].distanceTo(path[k - 1]));
    const total = cum[cum.length - 1];
    const chuteWater = createWaterMaterial({ size: [SP.gateWidth, total], flowDir: [0, 1], speed: 14, stretch: [1.2, 0.18], deep: 0x6fa9c0, shallow: 0xd9eef5, foamColor: 0xffffff, foam: 0.8, opacity: 0, fixedView: true });
    for (let i = 0; i < SP.gates; i++) {
      const b0 = LAYOUT.spill0 + PIER + i * (SP.gateWidth + PIER);
      const mat = chuteWater.clone() as WaterMaterial;
      const pos: number[] = [];
      const uv: number[] = [];
      const idx: number[] = [];
      const cols = 4;
      path.forEach((p2, k) => {
        // 수로 벽 사이에서 아래로 갈수록 옆 문비 물줄기와 합쳐진다
        const spread = 1 + 0.22 * Math.min(1, cum[k] / 60);
        for (let c = 0; c <= cols; c++) {
          const f = c / cols - 0.5;
          pos.push(b0 + SP.gateWidth / 2 + f * SP.gateWidth * spread, p2.y, p2.x);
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
      spG.add(m);
      bays.push({ mesh: m, mat, u: b0 + SP.gateWidth / 2, open: 0 });
    }
  }
  /** 문비 개방 순서: 중앙 → 바깥 */
  const GATE_ORDER = [2, 1, 3, 0, 4];

  // 감세지 수면
  const B = LAYOUT.basin;
  const bLen = B.w1 - B.w0;
  const bWidth = SP_TOTAL;
  const basinWater = createWaterMaterial({ size: [bWidth, bLen], flowDir: [0, -1], speed: 4, stretch: [1, 0.55], deep: 0x2a6f74, shallow: 0x8fc7c4, foam: 0.2, opacity: 0.88, fixedView: true, waveHeight: 0.7 });
  {
    const g = new THREE.PlaneGeometry(bWidth, bLen, 30, 50);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, basinWater);
    m.position.set(SP_C, 0, B.w0 + bLen / 2);
    spG.add(addWater(m, basinWater, 0.8));
  }
  const openBays = () => bays.filter((b) => b.open > 0.02);
  const spray = new SprayEmitter(
    1200,
    (o) => {
      const ob = openBays();
      const b = ob.length ? ob[Math.floor(Math.random() * ob.length)] : bays[2];
      o.set(b.u + (Math.random() - 0.5) * SP.gateWidth * 1.6, waterY + 1, B.w0 + 1 + Math.random() * 20);
    },
    (o) => o.set((Math.random() - 0.5) * 4, 6 + Math.random() * 12, 4 + Math.random() * 9),
    { size: 9, attenuate: false, lifetime: 2.4, gravity: 7 },
  );
  spG.add(spray.points);

  // 저수지 (소양호): 상류면·취수탑 하부를 잠기게 한다. 댐 쪽 변은 페이드 없음
  const RES: [number, number] = [L + 420, 820];
  const RES_W0 = -HW;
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
    edgeFade: [150, 280],
    edgeSides: [1, 1, 0, 1],
  });
  const resMesh = new THREE.Mesh(new THREE.PlaneGeometry(RES[0], RES[1], 60, 60).rotateX(-Math.PI / 2), resWater);
  resMesh.position.set(20, 0, RES_W0 - RES[1] / 2);
  resMesh.renderOrder = 1;
  root.add(resMesh);

  let waterY = 3;
  /** 여수로 방류량에 따른 하류 수면 상승 (표시용) */
  const spillRise = new SpillRise(SP.capacity);

  function animate(dt: number) {
    const snap = getData();
    const t = performance.now() / 1000;
    const spill = snap?.spillFlow ?? 0;
    const sk = Math.min(1, spill / 1200);
    const gateOpen = snap?.spillGate ?? 0;
    waterY = (snap?.downstreamLevel ?? PLANT.tailwater.baseEL + 1) - D.baseEL - TAIL_DROP + spillRise.update(spill, dt);
    resMesh.position.y = (snap?.upstreamLevel ?? PLANT.sim.initialUpstream) - D.baseEL;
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
      gates[bi].position.y = (gates[bi].userData.baseY as number) + open * 13;
      bay.mesh.visible = open > 0.02;
      const u = bay.mat.uniforms;
      u.uTime.value = t;
      u.uOpacity.value = 0.55 + 0.4 * Math.min(1, open * 2);
      u.uFoam.value = 0.7 + 0.3 * open;
      u.uSpeed.value = 12 + 6 * open;
    });

    const ob = openBays();
    basinWater.uniforms.uFoam.value = 0.12 + 0.5 * sk;
    basinWater.uniforms.uSources.value.forEach((v, i) => {
      const b = ob[i];
      if (!b) return void (v.z = 0);
      v.set(b.u - LAYOUT.spill0, bLen - 6, 0.6 + 0.6 * b.open, SP.gateWidth * 1.8);
    });
    basinWater.uniforms.uSpeed.value = 2 + 5 * sk;
    spray.intensity = sk;
    spray.update(dt);

    const total = snap?.totalFlow ?? 0;
    river.mat.uniforms.uSources.value.forEach((v, i) => {
      if (i < OUTLETS.length) v.z = Math.min(1, (snap?.units[i]?.flow ?? 0) / 100);
    });
    river.mat.uniforms.uSpeed.value = 0.8 + total / 150 + 2 * sk;
    river.mat.uniforms.uFoam.value = 0.06 + 0.3 * sk;
    boil.intensity = Math.min(1, total / 200);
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
    for (const [slot, name] of [[damSlot, 'soyang_dam'], [phSlot, 'soyang_powerhouse']] as const) {
      const o = instantiate(lib, name);
      if (o) replaceChildren(slot, o);
    }
    map?.triggerRepaint();
  });

  // Blender 설비 GLB: 레디얼 게이트 · 주변압기 · 송전 철탑 (실패하면 절차 모델 유지)
  loadEquipment('site_equipment.glb').then((lib) => {
    if (!lib) return;
    useOutdoorReflections(lib);
    for (const gate of gates) {
      const g = instantiate(lib, 'gate_soyang');
      if (!g) break;
      g.rotation.z = -Math.PI / 2; // 게이트 메쉬(원통 단면)의 z 회전을 되돌린다. 원점 = 트러니언 축
      gate.add(g);
      gate.material = HIDDEN; // 수문 높이 애니메이션·클릭 판정은 기존 메쉬로
    }
    for (const t of trafos) {
      const g = instantiate(lib, 'transformer');
      if (g) replaceChildren(t, g);
    }
    const tower = instantiate(lib, 'transmission_tower');
    if (tower && towerLattice) {
      tower.position.set(LAYOUT.tower.u, YARD, LAYOUT.tower.w);
      towerLattice.parent?.add(tower);
      towerLattice.removeFromParent();
    }
    map?.triggerRepaint();
  });

  return {
    id: 'soyang-dam-3d',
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
      if (!hillOnTerrain && map.getTerrain() && now - hillTry > 1000) {
        hillTry = now;
        hillOnTerrain = fitHillToTerrain(map);
      }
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
      // 지형 미사용 시 댐 직하류 광장을 지도 평면(0m)에 맞춘다
      altitude = on ? D.baseEL : -LAYOUT.yard;
      updateModelMatrix();
      map?.triggerRepaint();
    },
  };
}

/** 기본 구도(정면): 하류 상공에서 상류(소양호)를 바라본다. 좌측 발전소, 우측 여수로 (하류 정면 항공사진) */
const FRONT_DIR: [number, number] = [0.06, -1];
/** 측면 구도: 하류 우안(발전소 쪽) 상공에서 댐과 여수로를 비스듬히 (하류 좌측 항공사진) */
const SIDE_DIR: [number, number] = [0.5, -1];

export const soyangMap: SiteMap = {
  frame,
  createLayer: createDamLayer,
  hit: frame.rect(LAYOUT.embank0 - 20, 330, -40, 440),
  markerAt: frame.toLngLat(0, 0),
  views: {
    overview: { center: frame.toLngLat(10, 170), zoom: 15.9, pitch: 62, bearing: frame.bearingOf(...FRONT_DIR) },
    side: { center: frame.toLngLat(30, 190), zoom: 15.95, pitch: 64, bearing: frame.bearingOf(...SIDE_DIR) },
    intro: { center: frame.toLngLat(150, -1100), zoom: 13.4, pitch: 45, bearing: frame.bearingOf(...FRONT_DIR) - 30 },
    enter: { center: frame.toLngLat(-40, 385), zoom: 17.8, pitch: 68, bearing: frame.bearingOf(...FRONT_DIR) },
  },
  sideLabel: '측면',
};
