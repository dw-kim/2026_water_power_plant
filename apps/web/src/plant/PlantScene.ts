/**
 * 발전소 내부 3D 씬 (Three.js) — 댐 단면 + 수압관로 + 수차/발전기 컷어웨이 디오라마 (호기 수는 사이트 제원)
 *   - 중력식(충주): 댐 단면 + 하류면을 따라 내려오는 수압관로
 *   - 사력댐(소양강): 취수탑 → 암반 속 도수터널 → 조압수조 → 경사 수압관로, 옆에 사력댐 존 단면
 *   - 수문형 보(팔당): 발전소 상류에 붙은 취수 블록 → 짧은 수로 → 카플란 수차, 옆에 테인터 게이트 여수로
 *
 * 좌표계 (단위 m)
 *   x: 댐 축 방향(호기 배열),  y: 표고 − 기준 표고(PLANT.scene.datumEL),  z: 하류 방향 (상류 = −z)
 *
 * 데이터 바인딩
 *   - 러너/주축/회전자 회전  ← rpm
 *   - 가이드베인 열림 각도    ← 가이드베인 개도율
 *   - 수압관로·흡출관 물 흐름 ← 발전 방류량
 *   - 저수지/방수로 수면 높이 ← 상·하류 수위
 *   - 상태 링 색상/점멸, 발전기 진동 ← 운전 상태, 경보, 진동값
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { PlantSnapshot, UnitData } from '@hydro/shared';
import { PLANT, UNIT_TAG_MAP } from '../site';
import { STATUS_COLOR, STATUS_LABEL, fmt, unitColor, unitLevel } from '../ui/format';
import { GEN_Y, SPIRAL_INLET_R, TURB_Y, buildUnitModel, varTube } from './unitModel';
import { SprayEmitter, createPipeFlowMaterial, createWaterMaterial, softSprite, type PipeFlowMaterial, type WaterMaterial } from '../water/waterMaterials';
import { SpillRise } from '../spillRise';
import { instantiate, loadEquipment, replaceChildren, type EquipmentLibrary } from '../equipment';
import { HORIZON, buildValley, concreteTextures, farWater, scaleUV, setNearCut, skyTexture, worldBoxUV } from './environment';

const UNIT_Z = 60;
/** 발전소 상류벽 z */
const Z0 = 38.1;
const SPIRAL_R = SPIRAL_INLET_R;
const ROT_VISUAL = 0.5; // 회전 애니메이션 배속 (실제 회전수 대비)

const VIEWS_GRAVITY = {
  front: { pos: new THREE.Vector3(105, 64, 240), target: new THREE.Vector3(0, 18, 50), label: '정면 (하류)' },
  section: { pos: new THREE.Vector3(285, 70, -45), target: new THREE.Vector3(0, 45, -40), label: '단면 (측면)' },
  top: { pos: new THREE.Vector3(60, 330, 120), target: new THREE.Vector3(0, 10, 10), label: '조감' },
};
const VIEWS_ROCKFILL: typeof VIEWS_GRAVITY = {
  front: { pos: new THREE.Vector3(80, 62, 225), target: new THREE.Vector3(-4, 20, 50), label: '정면 (하류)' },
  section: { pos: new THREE.Vector3(390, 100, -10), target: new THREE.Vector3(-40, 58, -10), label: '단면 (측면)' },
  top: { pos: new THREE.Vector3(80, 640, 300), target: new THREE.Vector3(-40, 20, 10), label: '조감' },
};
const VIEWS_BARRAGE: typeof VIEWS_GRAVITY = {
  front: { pos: new THREE.Vector3(-50, 85, 300), target: new THREE.Vector3(-45, 12, 50), label: '정면 (하류)' },
  section: { pos: new THREE.Vector3(290, 52, 0), target: new THREE.Vector3(0, 16, 22), label: '단면 (측면)' },
  top: { pos: new THREE.Vector3(-30, 400, 190), target: new THREE.Vector3(-30, 10, 30), label: '조감' },
};
export type ViewName = keyof typeof VIEWS_GRAVITY;

// ── 사이트 배치 (PlantScene 생성 시 현재 사이트로 다시 계산) ──
let BASE_EL = 0; // 씬 기준 표고
let DAM_H = 0; // 씬 기준 댐 마루 높이
let ROCKFILL = false;
let BARRAGE = false;
/** 수문형 보: 여수로 3문 범위 (x, 발전소 왼쪽) */
let SPX0 = 0;
let SPX1 = 0;
const SP_BAY = 20;
const SP_PIER = 5;
let N_UNITS = 0;
let UNIT_X: number[] = [];
/** 발전기실 반폭 (호기 25m 간격 + 양끝 12m) */
let HX = 0;
/** 저수지 수체 시작 z (댐 상류면 / 암반 상류면) */
let RES_Z0 = 0;
/** 사력댐 존 단면 범위 (x) — 발전소 우측(−x) */
let EMB_X0 = 0;
let EMB_X1 = 0;
let P_MAX = 12;
/** 카메라 프리셋 */
export let VIEWS = VIEWS_GRAVITY;

function configure() {
  BASE_EL = PLANT.scene.datumEL;
  DAM_H = PLANT.dam.crestEL - BASE_EL;
  ROCKFILL = PLANT.dam.kind === 'rockfill';
  BARRAGE = PLANT.dam.kind === 'barrage';
  N_UNITS = PLANT.unit.count;
  UNIT_X = Array.from({ length: N_UNITS }, (_, i) => (i - (N_UNITS - 1) / 2) * 25);
  HX = N_UNITS * 12.5 + 12;
  RES_Z0 = ROCKFILL ? -56.5 : BARRAGE ? Z0 - 30 : -45.5;
  SPX1 = -(HX + 5);
  SPX0 = SPX1 - (3 * SP_BAY + 4 * SP_PIER);
  EMB_X0 = -(HX + 110);
  EMB_X1 = -(HX + 30);
  P_MAX = UNIT_TAG_MAP.penstockPressure?.max ?? 12;
  VIEWS = ROCKFILL ? VIEWS_ROCKFILL : BARRAGE ? VIEWS_BARRAGE : VIEWS_GRAVITY;
}
configure();

/** 하류면 z 좌표 (중력식) */
const faceZ = (y: number) => -35 + 0.8 * (DAM_H - 8 - y);

/** 거푸집 줄눈·얼룩이 있는 콘크리트 (UV = m 단위, environment.worldBoxUV) */
const CONC = concreteTextures('#a8a397');
const CONC_DARK = concreteTextures('#827d73');
const concreteMat = (t: { map: THREE.Texture; rough: THREE.Texture }, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color: 0xffffff, map: t.map, roughnessMap: t.rough, roughness: 0.95, ...extra });

const mat = {
  concrete: concreteMat(CONC),
  concreteDark: concreteMat(CONC_DARK),
  rock: new THREE.MeshStandardMaterial({ color: 0x5a4a3c, roughness: 1 }),
  grass: new THREE.MeshStandardMaterial({ color: 0x4d6b3a, roughness: 1 }),
  steel: new THREE.MeshStandardMaterial({ color: 0x9fb2c4, metalness: 0.75, roughness: 0.32 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x4b5b6b, metalness: 0.7, roughness: 0.4 }),
  casing: new THREE.MeshStandardMaterial({ color: 0x2f6fa3, metalness: 0.55, roughness: 0.38, side: THREE.DoubleSide }),
  bronze: new THREE.MeshStandardMaterial({ color: 0xd4a85a, metalness: 0.9, roughness: 0.25 }),
  copper: new THREE.MeshStandardMaterial({ color: 0xb8692e, metalness: 0.8, roughness: 0.35 }),
  genHousing: new THREE.MeshStandardMaterial({ color: 0xd9dee4, metalness: 0.35, roughness: 0.45, side: THREE.DoubleSide }),
  genBlue: new THREE.MeshStandardMaterial({ color: 0x1d5fa8, metalness: 0.4, roughness: 0.4 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xf2b705, metalness: 0.3, roughness: 0.5 }),
  water: new THREE.MeshStandardMaterial({ color: 0x1f6fa3, transparent: true, opacity: 0.4, roughness: 0.15, metalness: 0.1, depthWrite: false }),
  waterSurface: new THREE.MeshStandardMaterial({ color: 0x3b8fc4, transparent: true, opacity: 0.5, roughness: 0.08, metalness: 0.2, depthWrite: false }),
  glassWall: new THREE.MeshStandardMaterial({ color: 0x9fb8c8, transparent: true, opacity: 0.22, roughness: 0.1, depthWrite: false, side: THREE.DoubleSide }),
  draft: new THREE.MeshStandardMaterial({ color: 0x8fa3b5, metalness: 0.5, roughness: 0.4, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }),
  penstock: new THREE.MeshPhysicalMaterial({
    color: 0xcfe6f2,
    metalness: 0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.22,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  }),
  stainless: new THREE.MeshStandardMaterial({ color: 0xdfe4e8, metalness: 1, roughness: 0.18, side: THREE.DoubleSide }),
  boltSteel: new THREE.MeshStandardMaterial({ color: 0x9aa3ab, metalness: 0.9, roughness: 0.3 }),
  gaugeFace: new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
  needle: new THREE.MeshBasicMaterial({ color: 0xdc2626 }),
  rail: new THREE.MeshStandardMaterial({ color: 0xf1f3f4, metalness: 0.3, roughness: 0.35 }),
  truss: new THREE.MeshStandardMaterial({ color: 0x8e1b1b, metalness: 0.4, roughness: 0.5 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 2.2 }),
  screen: new THREE.MeshStandardMaterial({ color: 0x0a1a2e, emissive: 0x1e90ff, emissiveIntensity: 0.9 }),
};

interface UnitVisual {
  group: THREE.Group;
  rotor: THREE.Group;
  genGroup: THREE.Group;
  vanes: THREE.Object3D[];
  statusRing: THREE.Mesh<THREE.TorusGeometry, THREE.MeshStandardMaterial>;
  selectRing: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>;
  label: CSS2DObject;
  water: FlowParticles;
  pipes: PipeFlowMaterial[];
  opRing: THREE.Object3D;
  blockMat: THREE.MeshStandardMaterial;
  setHalfSection: (on: boolean) => void;
  applyEquipment: (lib: EquipmentLibrary) => void;
  servoRods: THREE.Object3D[];
  boil: SprayEmitter;
  outflow: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  outT: Float32Array;
  outJ: Float32Array;
  rpm: number;
  gv: number;
  flow: number;
  angle: number;
}

/** 폴리라인을 따라 흐르는 물 입자 */
class FlowParticles {
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private samples: THREE.Vector3[];
  private cum: number[];
  private total: number;
  private t: Float32Array;
  private jitter: Float32Array;
  private pos: Float32Array;

  constructor(path: THREE.Vector3[], count: number, radius: number, color: number) {
    this.samples = path;
    this.cum = [0];
    for (let i = 1; i < path.length; i++) this.cum.push(this.cum[i - 1] + path[i].distanceTo(path[i - 1]));
    this.total = this.cum[this.cum.length - 1];
    this.t = new Float32Array(count);
    this.jitter = new Float32Array(count * 3);
    this.pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.t[i] = Math.random();
      const v = new THREE.Vector3().randomDirection().multiplyScalar(Math.sqrt(Math.random()) * radius);
      this.jitter.set([v.x, v.y, v.z], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.9, map: softSprite(), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.points.frustumCulled = false;
  }

  private at(d: number, out: THREE.Vector3) {
    let lo = 0;
    let hi = this.cum.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] < d) lo = mid;
      else hi = mid;
    }
    const seg = this.cum[hi] - this.cum[lo] || 1;
    return out.lerpVectors(this.samples[lo], this.samples[hi], (d - this.cum[lo]) / seg);
  }

  update(dt: number, speed: number) {
    const v = new THREE.Vector3();
    for (let i = 0; i < this.t.length; i++) {
      this.t[i] = (this.t[i] + (dt * speed) / this.total) % 1;
      this.at(this.t[i] * this.total, v);
      this.pos[i * 3] = v.x + this.jitter[i * 3];
      this.pos[i * 3 + 1] = v.y + this.jitter[i * 3 + 1];
      this.pos[i * 3 + 2] = v.z + this.jitter[i * 3 + 2];
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

function sampleCurve(c: THREE.Curve<THREE.Vector3>, n: number) {
  return Array.from({ length: n + 1 }, (_, i) => c.getPointAt(i / n));
}

/** 발전기실 바닥: 광택 테라초 타일 (2m 격자) */
function tileTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#8b939b';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const v = 110 + Math.random() * 90;
    g.fillStyle = `rgba(${v},${v + 4},${v + 8},0.35)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1.5, 1.5);
  }
  g.strokeStyle = 'rgba(60,66,72,0.55)';
  g.lineWidth = 2;
  for (let k = 0; k <= 256; k += 128) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 256);
    g.stroke();
    g.beginPath();
    g.moveTo(0, k);
    g.lineTo(256, k);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.25, 0.25); // UV = m → 4m 반복 (타일 2m)
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function label(html: string, cls = 'scene-label'): CSS2DObject {
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = html;
  return new CSS2DObject(div);
}

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) {
  const g = new THREE.BoxGeometry(w, h, d);
  worldBoxUV(g, w, h, d);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export interface PlantSceneCallbacks {
  onSelect: (unit: number | null) => void;
}

export class PlantScene {
  private renderer: THREE.WebGLRenderer;
  private labelRenderer: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private units: UnitVisual[] = [];
  private disposed = false;
  private raf = 0;
  private clock = new THREE.Clock();
  private ro: ResizeObserver;
  private snap: PlantSnapshot | null = null;
  private selected: number | null = null;
  private reservoirSurface!: THREE.Mesh;
  private reservoirBody!: THREE.Mesh;
  private tailSurface!: THREE.Mesh;
  private tailBody!: THREE.Mesh;
  private resWater!: WaterMaterial;
  private tailWater!: WaterMaterial;
  private upLabel!: CSS2DObject;
  private downLabel!: CSS2DObject;
  private upLevel = PLANT.sim.initialUpstream;
  private downLevel = PLANT.tailwater.baseEL + 1;
  /** 여수로 방류량에 따른 하류 수면 상승 (표시용) */
  private spillRise = new SpillRise(PLANT.spillway.capacity);
  private tween: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; f0: number; f1: number; start: number; dur: number } | null = null;
  private pointerDown = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pickables: THREE.Object3D[] = [];

  constructor(
    private container: HTMLElement,
    private cb: PlantSceneCallbacks,
  ) {
    configure(); // 현재 사이트 배치
    this.upLevel = PLANT.sim.initialUpstream;
    this.downLevel = PLANT.tailwater.baseEL + 1;
    const w = container.clientWidth;
    const h = container.clientHeight;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.localClippingEnabled = true; // 호기 컷어웨이 단면
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.className = 'label-layer';
    container.appendChild(this.labelRenderer.domElement);

    this.camera = new THREE.PerspectiveCamera(38, w / h, 0.5, 4000);
    this.camera.position.set(0, 320, -330);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 15;
    this.controls.maxDistance = 900;
    this.controls.target.set(0, 40, -20);

    this.buildEnvironment();
    this.buildDam();
    this.buildPowerhouse();
    UNIT_X.forEach((x, i) => this.units.push(this.buildUnit(i + 1, x)));
    // Blender 설비 GLB 가 오면 핵심 부품을 교체한다 (실패하면 절차 모델 유지)
    loadEquipment('plant_equipment.glb').then((lib) => {
      if (lib && !this.disposed) this.units.forEach((v) => v.applyEquipment(lib));
    });
    this.scene.traverse((o) => {
      if (o instanceof CSS2DObject) this.labelEls.push(o.element);
    });

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);

    if (import.meta.env.DEV) (window as unknown as { __plant: PlantScene }).__plant = this; // 디버그용
    this.flyTo(VIEWS.front.pos, VIEWS.front.target, 2800);
    this.loop();
  }

  // ───────────────────────── 환경 ─────────────────────────
  private buildEnvironment() {
    const s = this.scene;
    s.background = skyTexture();
    s.fog = new THREE.Fog(HORIZON, 750, 2900);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.55;

    s.add(new THREE.HemisphereLight(0xd6e6f5, 0x4a4234, 0.75));
    const sun = new THREE.DirectionalLight(0xfff1dc, 1.9);
    sun.position.set(160, 260, 140);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -260;
    sc.right = 260;
    sc.top = 260;
    sc.bottom = -260;
    sc.far = 900;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.6;
    s.add(sun);

    // 디오라마 기반 (암반 단면)
    const bx0 = ROCKFILL ? EMB_X0 - 2 : BARRAGE ? SPX0 - 8 : -(HX + 30);
    const bx1 = HX + 30;
    const base = box(bx1 - bx0, 14, 440, mat.rock, (bx0 + bx1) / 2, -7, 8, s);
    base.castShadow = false;
    // 하류 양안 둔치
    if (!BARRAGE) box(30, 6, 140, mat.grass, -(HX + 15), 3, 160, s);
    box(30, 6, 140, mat.grass, HX + 15, 3, 160, s);

    // 주변 계곡 지형: 양안 산 + 상류 호수 + 하류 하천 (원경은 안개로 지평선에 섞인다)
    const lakeY = PLANT.reservoir.normalWL - BASE_EL;
    const riverY = PLANT.tailwater.baseEL - BASE_EL;
    this.valley = buildValley({ x0: bx0, x1: bx1, z0: -222, z1: ROCKFILL ? 292 : 232, crestY: DAM_H, floorY: -14, lakeY, riverY, damZ: RES_Z0, peakY: BARRAGE ? 170 : undefined });
    s.add(this.valley);
    const rx0 = ROCKFILL ? EMB_X0 : BARRAGE ? SPX0 - 7 : -(HX + 29);
    const rx1 = HX + 29;
    const F = 1900;
    // 호수: 디오라마 저수지 수체(rx0~rx1, z −220 ~ RES_Z0)만 비워 둔다
    const lake = farWater(
      [
        [-F, -F],
        [F, -F],
        [F, RES_Z0],
        [rx1, RES_Z0],
        [rx1, -220],
        [rx0, -220],
        [rx0, RES_Z0],
        [-F, RES_Z0],
      ],
      0x1d4e5e,
    );
    s.add(lake.mesh);
    // 하천: 방수로 수체 끝(z 228)부터 하류로
    const river = farWater(
      [
        [-F, 228.5],
        [F, 228.5],
        [F, F],
        [-F, F],
      ],
      0x245a63,
    );
    s.add(river.mesh);
    this.farWater = { lake: lake.mesh, river: river.mesh, tex: [lake.tex, river.tex] };
  }
  private farWater!: { lake: THREE.Mesh; river: THREE.Mesh; tex: THREE.Texture[] };
  private valley!: THREE.Mesh;
  private cutTarget = new THREE.Vector3();

  // ───────────────────────── 댐 / 저수지 / 수압관로 ─────────────────────────
  private buildDam() {
    if (ROCKFILL) this.buildRockfill();
    else if (BARRAGE) this.buildBarrage();
    else this.buildGravity();
    this.buildReservoir();
  }

  // 중력식 댐 단면 + 하류면 수압관로 (충주댐)
  private buildGravity() {
    const s = this.scene;
    const DX = HX + 26;
    // 중력식 단면 압출 (x = -DX ~ DX)
    const sh = new THREE.Shape();
    sh.moveTo(-45, 0);
    sh.lineTo(-45, DAM_H);
    sh.lineTo(-35, DAM_H);
    sh.lineTo(-35, DAM_H - 8);
    sh.lineTo(faceZ(0), 0);
    sh.lineTo(-45, 0);
    // 단면 Shape(x→z, y→y)를 x 방향으로 압출
    const g = new THREE.ExtrudeGeometry(sh, { depth: DX * 2, bevelEnabled: false });
    g.rotateY(-Math.PI / 2); // shape x → +z, extrude z → -x
    g.translate(DX, 0, 0);
    scaleUV(g);
    const dam = new THREE.Mesh(g, concreteMat(CONC, { side: THREE.DoubleSide, color: 0xd2d0cc }));
    dam.castShadow = dam.receiveShadow = true;
    s.add(dam);

    // 마루 도로, 난간, 취수문 권양기실
    box(DX * 2, 0.5, 8, new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.9 }), 0, DAM_H + 0.25, -40, s);
    box(DX * 2, 1.3, 0.5, mat.concreteDark, 0, DAM_H + 0.9, -44.6, s);
    box(DX * 2, 1.3, 0.5, mat.concreteDark, 0, DAM_H + 0.9, -35.4, s);
    box(110, 9, 7, new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.7 }), 0, DAM_H + 5, -40.5, s);
    box(112, 1, 8, new THREE.MeshStandardMaterial({ color: 0x9c3b2e, roughness: 0.7 }), 0, DAM_H + 10, -40.5, s);

    const damName = label(`<b>${PLANT.short}</b> ${PLANT.dam.type} · H ${PLANT.dam.height}m · EL.${PLANT.dam.crestEL}m`, 'scene-label');
    damName.position.set(-60, DAM_H + 16, -40);
    s.add(damName);

    // 취수구 + 수압관로
    UNIT_X.forEach((ux, i) => {
      const px = ux - SPIRAL_R;
      // 취수구 스크린(트래시랙)
      const rack = new THREE.Group();
      box(13, 18, 1.2, mat.steelDark, 0, 0, 0, rack);
      for (let k = -5; k <= 5; k++) box(0.35, 17, 1.6, mat.steel, k * 1.1, 0, -0.4, rack);
      rack.position.set(px, 56, -46.5);
      s.add(rack);
      box(14, DAM_H - 65, 5, mat.concrete, px, (65 + DAM_H) / 2, -47.5, s); // 게이트 슬롯 탑

      const curve = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(px, 56, -50),
          new THREE.Vector3(px, 56, -30),
          new THREE.Vector3(px, 56, faceZ(56) - 1),
          new THREE.Vector3(px, 50 + 2.2, faceZ(50) + 2.7),
          new THREE.Vector3(px, 15 + 2.2, faceZ(15) + 2.7),
          new THREE.Vector3(px, 10, Z0 - 0.5),
          new THREE.Vector3(px, TURB_Y, 46),
          new THREE.Vector3(px, TURB_Y, UNIT_Z),
        ],
        false,
        'centripetal',
      );
      if (i === 0) {
        const l = label('<b>취수구</b> 트래시랙 · 취수문', 'scene-label');
        l.position.set(px - 4, 70, -52);
        s.add(l);
        const l2 = label('<b>수압관로</b> Penstock', 'scene-label');
        l2.position.set(px - 6, 36, faceZ(36) + 4);
        s.add(l2);
      }
      this.addPenstock(i, curve);
    });
  }

  /** 투명 관로 + 플랜지·볼트 + 압력계 */
  private addPenstock(i: number, curve: THREE.CatmullRomCurve3) {
    const s = this.scene;
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 2.6, 20), mat.penstock);
    s.add(tube);
    // 스테인리스 플랜지 이음 + 볼트 (투명 관로 사이)
    const up = new THREE.Vector3(0, 1, 0);
    for (let k = 1; k < 10; k++) {
      const t = k / 10;
      const p = curve.getPointAt(t);
      const q = new THREE.Quaternion().setFromUnitVectors(up, curve.getTangentAt(t));
      const fl = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 3.25, 0.9, 40, 1, true), mat.stainless);
      fl.position.copy(p);
      fl.quaternion.copy(q);
      s.add(fl);
      for (const dy of [-0.45, 0.45]) {
        const face = new THREE.Mesh(new THREE.RingGeometry(2.62, 3.25, 40), mat.stainless);
        face.position.copy(p).add(new THREE.Vector3(0, dy, 0).applyQuaternion(q));
        face.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2));
        s.add(face);
      }
      const bolts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.13, 1.5, 6), mat.boltSteel, 16);
      const o = new THREE.Object3D();
      for (let b = 0; b < 16; b++) {
        const a = (b / 16) * Math.PI * 2;
        o.position.copy(p).add(new THREE.Vector3(Math.cos(a) * 2.95, 0, Math.sin(a) * 2.95).applyQuaternion(q));
        o.quaternion.copy(q);
        o.updateMatrix();
        bolts.setMatrixAt(b, o.matrix);
      }
      s.add(bolts);
    }
    // 압력계 2개 (수압관로 하단 수평부)
    for (const t of [0.9, 0.96]) {
      const p = curve.getPointAt(t);
      box(0.25, 1.6, 0.25, mat.stainless, p.x, p.y + 3.2, p.z, s);
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.3, 32), mat.stainless);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(p.x, p.y + 4.6, p.z);
      s.add(dial);
      const faceM = new THREE.Mesh(new THREE.CircleGeometry(0.62, 32), mat.gaugeFace);
      faceM.position.set(p.x, p.y + 4.6, p.z + 0.16);
      s.add(faceM);
      const needle = box(0.06, 0.5, 0.02, mat.needle, p.x, p.y + 4.6, p.z + 0.18, s);
      needle.geometry.translate(0, 0.2, 0);
      needle.rotation.z = -0.8;
      this.gaugeNeedles.push(needle);
    }
    this.penstockCurves[i] = curve;
  }

  // 사력댐 (소양강댐): 우안 암반 속 도수터널 + 조압수조 + 경사 수압관로, 옆에 사력댐 존 단면
  private buildRockfill() {
    const s = this.scene;
    const RX = HX + 26;
    const INTAKE_Y = 71; // 취수구 중심 (저수위보다 약 12m 아래)
    // 암반 단면 (반투명: 내부 터널·관로가 보이도록)
    const rock = new THREE.Shape();
    rock.moveTo(-56, 0);
    rock.lineTo(-56, 150);
    rock.lineTo(-6, 158);
    rock.lineTo(14, 120);
    rock.lineTo(28, 70);
    rock.lineTo(Z0 - 1.5, 30);
    rock.lineTo(Z0 - 1.5, 0);
    rock.closePath();
    const rg = new THREE.ExtrudeGeometry(rock, { depth: RX * 2, bevelEnabled: false });
    rg.rotateY(-Math.PI / 2);
    rg.translate(RX, 0, 0);
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x8a7660, roughness: 1, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
    const rockMesh = new THREE.Mesh(rg, rockMat);
    rockMesh.renderOrder = 4;
    s.add(rockMesh);
    s.add(new THREE.LineSegments(new THREE.EdgesGeometry(rg, 20), new THREE.LineBasicMaterial({ color: 0x3b3128, transparent: true, opacity: 0.7 })));
    // 산 정상 숲
    box(RX * 2, 1.5, 50.6, mat.grass, 0, 154.6, -31, s).rotation.x = -0.16;

    // 취수탑 (저수지 안, 암반 상류면에 붙어 선다)
    const pxs = UNIT_X.map((x) => x - SPIRAL_R);
    const tx0 = Math.min(...pxs) - 9;
    const tx1 = Math.max(...pxs) + 9;
    const tcx = (tx0 + tx1) / 2;
    box(tx1 - tx0, DAM_H + 12 - 58, 14, mat.concrete, tcx, (DAM_H + 12 + 58) / 2, -63.5, s);
    box(tx1 - tx0 + 2, 8, 16, new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.6 }), tcx, DAM_H + 16, -63.5, s);
    box(tx1 - tx0 + 3, 1, 17, new THREE.MeshStandardMaterial({ color: 0x3aa596, roughness: 0.6 }), tcx, DAM_H + 20.5, -63.5, s);
    const tl = label('<b>취수탑</b> 트래시랙 · 취수문', 'scene-label');
    tl.position.set(tx0 - 4, DAM_H + 26, -64);
    s.add(tl);

    // 조압수조: 터널 위로 솟은 수직 수조 (산 정상 위 원통)
    const SZ = -24;
    const TR = (tx1 - tx0) / 2 - 3; // 수직갱 전체를 덮는 반경
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(TR, TR, 20, 48), new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.55 }));
    tank.position.set(tcx, 158 + 10, SZ);
    s.add(tank);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(TR + 0.06, TR + 0.06, 3.5, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x2563a8, roughness: 0.5 }));
    band.position.set(tcx, 158 + 14, SZ);
    s.add(band);
    const sl = label('<b>조압수조</b> Surge tank · 수격압 완화', 'scene-label');
    sl.position.set(tcx, 158 + 30, SZ);
    s.add(sl);

    pxs.forEach((px, i) => {
      // 트래시랙
      const rack = new THREE.Group();
      box(13, 18, 1.2, mat.steelDark, 0, 0, 0, rack);
      for (let k = -5; k <= 5; k++) box(0.35, 17, 1.6, mat.steel, k * 1.1, 0, -0.4, rack);
      rack.position.set(px, INTAKE_Y, -71.2);
      s.add(rack);
      // 조압수조 수직갱 (터널 → 수조)
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 158 - INTAKE_Y, 24, 1, true), mat.penstock);
      shaft.position.set(px, (158 + INTAKE_Y) / 2, SZ);
      s.add(shaft);
      const curve = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(px, INTAKE_Y, -72),
          new THREE.Vector3(px, INTAKE_Y, -50),
          new THREE.Vector3(px, INTAKE_Y, SZ),
          new THREE.Vector3(px, INTAKE_Y - 5, -12),
          new THREE.Vector3(px, 24, 26),
          new THREE.Vector3(px, 10, Z0 - 0.5),
          new THREE.Vector3(px, TURB_Y, 46),
          new THREE.Vector3(px, TURB_Y, UNIT_Z),
        ],
        false,
        'centripetal',
      );
      if (i === 0) {
        const l = label('<b>도수터널</b> Headrace tunnel', 'scene-label');
        l.position.set(px - 8, INTAKE_Y + 10, -40);
        s.add(l);
        const l2 = label('<b>수압관로</b> Penstock (경사갱)', 'scene-label');
        l2.position.set(px - 10, 52, 8);
        s.add(l2);
      }
      this.addPenstock(i, curve);
    });

    // 사력댐 존 단면 (x = EMB_X0 ~ EMB_X1, 단면은 +x 쪽을 향한다)
    const H = DAM_H;
    const SU = PLANT.dam.upstreamSlope;
    const SD = PLANT.dam.downstreamSlope;
    const CZ = -40; // 마루 중심 z
    const CW = PLANT.dam.crestWidth / 2;
    const zMin = -212;
    const up = (y: number) => CZ - CW - SU * (H - y);
    const dn = (y: number) => CZ + CW + SD * (H - y);
    const yAt = (z: number) => H - (CZ - CW - z) / SU; // 상류면에서 z → y
    const sec = (pts: [number, number][]) => {
      const sh = new THREE.Shape();
      pts.forEach(([z, y], k) => (k ? sh.lineTo(z, y) : sh.moveTo(z, y)));
      sh.closePath();
      return sh;
    };
    const shell = sec([
      [zMin, 0],
      [zMin, yAt(zMin)],
      [up(H), H],
      [dn(H), H],
      [dn(0), 0],
    ]);
    const eg = new THREE.ExtrudeGeometry(shell, { depth: EMB_X1 - EMB_X0, bevelEnabled: false });
    eg.rotateY(-Math.PI / 2);
    eg.translate(EMB_X1, 0, 0);
    const shellMesh = new THREE.Mesh(eg, new THREE.MeshStandardMaterial({ color: 0x8d867a, roughness: 1 }));
    shellMesh.castShadow = shellMesh.receiveShadow = true;
    s.add(shellMesh);
    // 단면 존 (절단면에 얇은 판으로 표시): 상·하류 사력 존 / 필터 / 점토 코어
    const plate = (pts: [number, number][], color: number, dx: number) => {
      const g = new THREE.ShapeGeometry(sec(pts));
      g.rotateY(-Math.PI / 2); // shape (z, y) → x에 수직인 평면
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.95, side: THREE.DoubleSide }));
      m.position.x = EMB_X1 + dx;
      s.add(m);
    };
    const coreTop = H - 3;
    const filt = 5;
    plate(
      [
        [CZ - 34 - filt, 0],
        [CZ - 5 - filt, coreTop],
        [CZ + 5 + filt, coreTop],
        [CZ + 26 + filt, 0],
      ],
      0xd8c79a,
      0.05,
    );
    plate(
      [
        [CZ - 34, 0],
        [CZ - 5, coreTop],
        [CZ + 5, coreTop],
        [CZ + 26, 0],
      ],
      0x7a5a3c,
      0.1,
    );
    // 상류면 사석 보호층 · 하류면 관리도로(소단)
    for (const [y0] of [[100], [64], [30]]) box(EMB_X1 - EMB_X0, 0.6, 5, mat.concreteDark, (EMB_X0 + EMB_X1) / 2, y0 + 0.3, dn(y0) + 2.5, s);
    box(EMB_X1 - EMB_X0, 0.5, PLANT.dam.crestWidth - 2, new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.9 }), (EMB_X0 + EMB_X1) / 2, H + 0.25, CZ, s);
    const en = label(`<b>${PLANT.short}</b> ${PLANT.dam.type} · H ${PLANT.dam.height}m · EL.${PLANT.dam.crestEL}m`, 'scene-label');
    en.position.set((EMB_X0 + EMB_X1) / 2, H + 14, CZ);
    s.add(en);
    const cl = label('<b>차수벽</b> 점토 코어 · 필터', 'scene-label');
    cl.position.set(EMB_X1 + 2, 60, CZ - 4);
    s.add(cl);
    const rl = label('<b>사력 존</b> Rockfill', 'scene-label');
    rl.position.set(EMB_X1 + 2, 30, CZ + 90);
    s.add(rl);
  }

  // 수문형 보 (팔당댐): 발전소 상류에 붙은 취수 블록(반투명) → 짧은 수로 → 카플란 수차, 왼쪽(−x)에 테인터 게이트 여수로 3문
  private spill: { gates: THREE.Group[]; rank: number[]; tail: WaterMaterial; tailMesh: THREE.Mesh; tailBody: THREE.Mesh; bay: THREE.Mesh; spray: SprayEmitter; open: number[] } | null = null;
  private buildBarrage() {
    const s = this.scene;
    const zA = RES_Z0; // 상류면
    const zB = Z0 - 1.2;
    const X0 = -HX - 2;
    const X1 = HX + 2;
    const INTAKE_Y = 15;
    const concGlass = new THREE.MeshStandardMaterial({ color: 0xb9b4a8, roughness: 0.9, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    // 취수 블록 (반투명: 내부 수로가 보이도록) + 윤곽선
    const blockGeo = new THREE.BoxGeometry(X1 - X0, DAM_H, zB - zA);
    const block = new THREE.Mesh(blockGeo, concGlass);
    block.position.set((X0 + X1) / 2, DAM_H / 2, (zA + zB) / 2);
    block.renderOrder = 4;
    s.add(block);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(blockGeo), new THREE.LineBasicMaterial({ color: 0x4b463e, transparent: true, opacity: 0.7 }));
    edges.position.copy(block.position);
    s.add(edges);
    // 공도교 (여수로 ~ 발전소 상류 데크)
    const road = new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.9 });
    box(X1 - SPX0 + 4, 1.6, 12, mat.concrete, (SPX0 - 4 + X1) / 2, DAM_H - 0.8, zA + 9, s);
    box(X1 - SPX0 + 4, 0.3, 9, road, (SPX0 - 4 + X1) / 2, DAM_H + 0.15, zA + 9, s);
    for (const z of [zA + 3.3, zA + 14.7]) box(X1 - SPX0 + 4, 1.2, 0.4, mat.concreteDark, (SPX0 - 4 + X1) / 2, DAM_H + 0.6, z, s);
    const dn = label(`<b>${PLANT.short}</b> ${PLANT.dam.type} · H ${PLANT.dam.height}m · 수문 ${PLANT.spillway.gates}문`, 'scene-label');
    dn.position.set((SPX0 + SPX1) / 2, DAM_H + 18, zA + 8);
    s.add(dn);

    // 호기별 취수구: 트래시랙 · 스톱로그 홈 · 수로
    UNIT_X.forEach((ux, i) => {
      const px = ux - SPIRAL_R;
      const rack = new THREE.Group();
      box(13, 18, 1.2, mat.steelDark, 0, 0, 0, rack);
      for (let k = -5; k <= 5; k++) box(0.35, 17, 1.6, mat.steel, k * 1.1, 0, -0.4, rack);
      rack.position.set(px, INTAKE_Y + 1, zA - 0.8);
      s.add(rack);
      box(13, DAM_H - INTAKE_Y - 6, 0.8, mat.steelDark, px, (DAM_H + INTAKE_Y + 6) / 2, zA + 5, s); // 스톱로그
      const curve = new THREE.CatmullRomCurve3(
        [
          new THREE.Vector3(px, INTAKE_Y, zA - 2),
          new THREE.Vector3(px, INTAKE_Y, zA + 8),
          new THREE.Vector3(px, INTAKE_Y - 2.5, zB - 8),
          new THREE.Vector3(px, 10, Z0 - 0.5),
          new THREE.Vector3(px, TURB_Y, 46),
          new THREE.Vector3(px, TURB_Y, UNIT_Z),
        ],
        false,
        'centripetal',
      );
      if (i === 0) {
        const l = label('<b>취수구</b> 트래시랙 · 스톱로그', 'scene-label');
        l.position.set(px - 4, DAM_H + 8, zA - 4);
        s.add(l);
        const l2 = label('<b>취수 수로</b> Intake conduit', 'scene-label');
        l2.position.set(px - 6, INTAKE_Y + 8, zA + 14);
        s.add(l2);
      }
      this.addPenstock(i, curve);
    });
    // 상류 갠트리 크레인 (스톱로그·트래시랙 인양)
    {
      const gx = UNIT_X[0] - SPIRAL_R;
      const H = 15;
      for (const dz of [-5, 5]) for (const dx of [-4, 4]) box(0.9, H, 0.9, mat.yellow, gx + dx, DAM_H + H / 2, zA + 9 + dz, s);
      box(9.5, 1.6, 12, mat.yellow, gx, DAM_H + H, zA + 9, s);
      box(4, 2.6, 4, mat.yellow, gx, DAM_H + H + 2, zA + 9, s);
      const gl = label('<b>갠트리 크레인</b> Gantry crane', 'scene-label');
      gl.position.set(gx, DAM_H + H + 7, zA + 9);
      s.add(gl);
    }

    // ── 여수로 3문 (팔당 15문 중 중앙부를 대표) ──
    const SILL = PLANT.spillway.crestEL - BASE_EL;
    const GATE_TOP = SILL + 16.75;
    const zSkin = zA + 6; // 문비 하단 (월류부 마루)
    const R = 17.6;
    const TY = SILL + 8.5;
    const TZ = zSkin + Math.sqrt(R * R - 8.5 * 8.5);
    // 월류부 + 물받이 (단면을 x 방향 압출)
    const og = new THREE.Shape();
    og.moveTo(zA - 4, 0);
    og.lineTo(zA - 4, SILL - 3);
    og.quadraticCurveTo(zA, SILL, zSkin, SILL);
    og.quadraticCurveTo(zSkin + 8, SILL, zSkin + 12, SILL - 3);
    og.lineTo(zSkin + 34, 2);
    og.lineTo(200, 1.2);
    og.lineTo(200, 0);
    og.closePath();
    const ogGeo = new THREE.ExtrudeGeometry(og, { depth: SPX1 - SPX0, bevelEnabled: false, curveSegments: 10 });
    ogGeo.rotateY(-Math.PI / 2);
    ogGeo.translate(SPX1, 0, 0);
    scaleUV(ogGeo);
    s.add(new THREE.Mesh(ogGeo, mat.concreteDark));
    // 피어 4개 (상류 반원 선단)
    const pierTop = DAM_H - 1.6;
    for (let k = 0; k <= 3; k++) {
      const x = SPX1 - SP_PIER / 2 - k * (SP_BAY + SP_PIER);
      box(SP_PIER, pierTop, zA + 44 - (zA - 4), mat.concrete, x, pierTop / 2, (zA - 4 + zA + 44) / 2, s);
      const nose = new THREE.Mesh(new THREE.CylinderGeometry(SP_PIER / 2, SP_PIER / 2, pierTop, 20, 1, false, Math.PI, Math.PI), mat.concrete);
      nose.position.set(x, pierTop / 2, zA - 4);
      s.add(nose);
      for (const sd of [-1, 1]) box(0.8, 2.4, 2.4, mat.steelDark, x + sd * (SP_PIER / 2 + 0.4), TY, TZ, s);
    }
    // 분리벽 (여수로 / 발전소 방수로)
    box(2.5, 22, 200 - Z0, mat.concrete, -HX - 2.5, 9, (Z0 + 200) / 2, s);
    // 테인터 게이트
    const aBot = Math.PI + Math.asin((TY - SILL) / R);
    const aTop = Math.PI - Math.asin((GATE_TOP - TY) / R);
    const gateMat = new THREE.MeshStandardMaterial({ color: 0x55606a, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide });
    const armMat = new THREE.MeshStandardMaterial({ color: 0x3f474f, metalness: 0.5, roughness: 0.55 });
    const skin = (() => {
      const pos: number[] = [];
      const idx: number[] = [];
      const NA = 18;
      for (let k = 0; k <= NA; k++) {
        const a = aTop + ((aBot - aTop) * k) / NA;
        for (const sd of [-1, 1]) pos.push((sd * (SP_BAY - 0.6)) / 2, R * Math.sin(a), R * Math.cos(a));
      }
      for (let k = 0; k < NA; k++) idx.push(k * 2, k * 2 + 2, k * 2 + 1, k * 2 + 1, k * 2 + 2, k * 2 + 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    })();
    const gates: THREE.Group[] = [];
    const bayX = [0, 1, 2].map((k) => SPX1 - SP_PIER - SP_BAY / 2 - k * (SP_BAY + SP_PIER));
    bayX.forEach((bx) => {
      const g = new THREE.Group();
      g.position.set(bx, TY, TZ);
      g.add(new THREE.Mesh(skin, gateMat));
      for (const t of [0.15, 0.5, 0.85]) {
        const a = aTop + (aBot - aTop) * t;
        box(SP_BAY - 1, 0.9, 0.9, armMat, 0, (R - 0.7) * Math.sin(a), (R - 0.7) * Math.cos(a), g);
      }
      for (const sd of [-1, 1])
        for (const t of [0.2, 0.8]) {
          const a = aTop + (aBot - aTop) * t;
          const p0 = new THREE.Vector3(sd * (SP_BAY / 2 - 1.2), 0, 0);
          const p1 = new THREE.Vector3(sd * (SP_BAY / 2 - 1.6), (R - 1) * Math.sin(a), (R - 1) * Math.cos(a));
          const d = p1.clone().sub(p0);
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.9, d.length()), armMat);
          arm.position.copy(p0).add(p1).multiplyScalar(0.5);
          arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize());
          g.add(arm);
        }
      s.add(g);
      gates.push(g);
      // 권양기실 (청색 지붕)
      box(8, 3, 4.5, new THREE.MeshStandardMaterial({ color: 0xf1f1ee, roughness: 0.6 }), bx, DAM_H + 1.5, zA + 1, s);
      box(8.6, 0.6, 5, new THREE.MeshStandardMaterial({ color: 0x2f6fb8, roughness: 0.5 }), bx, DAM_H + 3.3, zA + 1, s);
    });
    const gl = label(`<b>여수로 수문</b> 테인터 게이트 ${PLANT.spillway.gates}문 · ${PLANT.spillway.gateWidth} × 16.75m`, 'scene-label');
    gl.position.set(bayX[1], DAM_H + 8, TZ);
    s.add(gl);
    // 문비 상류 수체 (저수지 ~ 문비 사이)
    const bay = new THREE.Mesh(new THREE.BoxGeometry(SPX1 - SPX0, 1, zSkin - zA + 1), mat.water);
    bay.position.set((SPX0 + SPX1) / 2, 0, (zA + zSkin) / 2);
    s.add(bay);
    // 여수로 하류 수면 (방류 시 수문마다 흰 물보라)
    const tLen = 228 - (zSkin + 10);
    const tW = SPX1 - SPX0;
    const tail = createWaterMaterial({
      size: [tW, tLen],
      flowDir: [0, -1],
      speed: 2,
      stretch: [1, 0.55],
      deep: 0x15566a,
      shallow: 0x8fc7c4,
      foamColor: 0xffffff,
      foam: 0.12,
      opacity: 0.7,
      waveHeight: 0.4,
    });
    bayX.forEach((bx, i) => tail.uniforms.uSources.value[i].set(bx - SPX0, tLen - 4, 0, SP_BAY * 0.9));
    const tg = new THREE.PlaneGeometry(tW, tLen, 30, 50);
    tg.rotateX(-Math.PI / 2);
    const tailMesh = new THREE.Mesh(tg, tail);
    tailMesh.position.set((SPX0 + SPX1) / 2, 0, zSkin + 10 + tLen / 2);
    s.add(tailMesh);
    const tailBody = new THREE.Mesh(new THREE.BoxGeometry(tW, 1, tLen), mat.water);
    tailBody.position.set((SPX0 + SPX1) / 2, 0, zSkin + 10 + tLen / 2);
    s.add(tailBody);
    const open = [0, 0, 0];
    const spray = new SprayEmitter(
      500,
      (o) => {
        const live = open.map((v, i) => (v > 0.02 ? i : -1)).filter((i) => i >= 0);
        const i = live.length ? live[Math.floor(Math.random() * live.length)] : 1;
        o.set(bayX[i] + (Math.random() - 0.5) * SP_BAY, this.downLevel - BASE_EL + 0.3, zSkin + 12 + Math.random() * 14);
      },
      (o) => o.set((Math.random() - 0.5) * 3, 2 + Math.random() * 5, 3 + Math.random() * 6),
      { size: 1.6, attenuate: true, lifetime: 1.8, gravity: 7 },
    );
    s.add(spray.points);
    // 15문 중 중앙(8번)부터 여는 지도 모델과 같은 순서: 가운데 문 → 양옆
    this.spill = { gates, rank: [1, 0, 2], tail, tailMesh, tailBody, bay, spray, open };
  }

  private updateSpill(snap: PlantSnapshot | null, dt: number, upY: number, dnY: number, t: number) {
    const sp = this.spill!;
    const spillQ = snap?.spillFlow ?? 0;
    const gateEq = ((snap?.spillGate ?? 0) / 100) * PLANT.spillway.gates;
    const MAX_LIFT = (62 * Math.PI) / 180;
    sp.gates.forEach((g, i) => {
      const target = spillQ > 5 ? Math.max(0, Math.min(1, gateEq - sp.rank[i])) : 0;
      sp.open[i] += (target - sp.open[i]) * Math.min(1, dt * 2);
      g.rotation.x = sp.open[i] * MAX_LIFT;
      sp.tail.uniforms.uSources.value[i].z = sp.open[i] > 0.01 ? 0.7 + 0.6 * sp.open[i] : 0;
    });
    sp.tail.uniforms.uTime.value = t;
    sp.tail.uniforms.uFoam.value = 0.1 + 0.5 * Math.min(1, spillQ / 3000);
    sp.tail.uniforms.uSpeed.value = 1.5 + 4 * Math.min(1, spillQ / 3000);
    sp.tailMesh.position.y = dnY + 0.05;
    sp.tailBody.scale.y = dnY;
    sp.tailBody.position.y = dnY / 2;
    sp.bay.scale.y = upY;
    sp.bay.position.y = upY / 2;
    sp.spray.intensity = Math.max(...sp.open) > 0.02 ? 0.25 + 0.75 * Math.min(1, spillQ / 3000) : 0;
    sp.spray.update(dt);
  }

  // 저수지 수체 + 수면 셰이더 + 수위 눈금
  private buildReservoir() {
    const s = this.scene;
    const rx0 = ROCKFILL ? EMB_X0 : BARRAGE ? SPX0 - 7 : -(HX + 29);
    const rx1 = HX + 29;
    const rw = rx1 - rx0;
    const rcx = (rx0 + rx1) / 2;
    const resLen = 220 + RES_Z0;
    this.reservoirBody = new THREE.Mesh(new THREE.BoxGeometry(rw, 1, resLen), mat.water);
    this.reservoirBody.position.set(rcx, 0, RES_Z0 - resLen / 2);
    s.add(this.reservoirBody);
    const surfGeo = new THREE.PlaneGeometry(rw, resLen, 60, 50);
    surfGeo.rotateX(-Math.PI / 2);
    // 저수지 수면: 댐 쪽(+z)으로 천천히 흐르는 셰이더 수면
    this.resWater = createWaterMaterial({ size: [rw, resLen], flowDir: [0, -1], speed: 0.6, deep: 0x0d4a6a, shallow: 0x2f86b0, foam: 0, opacity: 0.62, waveHeight: 0.3 });
    this.reservoirSurface = new THREE.Mesh(surfGeo, this.resWater);
    this.reservoirSurface.position.set(rcx, 0, RES_Z0 - resLen / 2);
    this.reservoirSurface.receiveShadow = true;
    s.add(this.reservoirSurface);

    // 수위 표시 눈금 (상류면): 저수위 ~ 계획홍수위
    const R = PLANT.reservoir;
    const mx = BARRAGE ? HX + 22 : -(HX + 22);
    const mz = RES_Z0 + 0.2;
    for (let el = Math.ceil(R.lowWL / 5) * 5; el <= R.floodWL; el += 5) {
      box(el % 10 === 0 ? 6 : 3, 0.35, 0.3, new THREE.MeshBasicMaterial({ color: 0xffffff }), mx, el - BASE_EL, mz, s);
    }
    box(6, 0.45, 0.32, new THREE.MeshBasicMaterial({ color: 0xf59e0b }), mx, R.normalWL - BASE_EL, mz, s);
    box(6, 0.45, 0.32, new THREE.MeshBasicMaterial({ color: 0xef4444 }), mx, R.floodWL - BASE_EL, mz, s);
    box(0.4, R.floodWL - R.lowWL + 1, 0.3, new THREE.MeshBasicMaterial({ color: 0xffffff }), mx, (R.lowWL + R.floodWL) / 2 - BASE_EL, mz, s);

    this.upLabel = label('', 'scene-label level');
    this.upLabel.position.set(-70, 0, RES_Z0 - 25);
    s.add(this.upLabel);
    const resName = label(`<b>저수지</b> ${R.name}`, 'scene-label big');
    resName.position.set(20, DAM_H - 2, -150);
    s.add(resName);
  }
  private penstockCurves: THREE.Curve<THREE.Vector3>[] = [];
  private gaugeNeedles: THREE.Mesh[] = [];

  // ───────────────────────── 발전소 건물 / 방수로 ─────────────────────────
  private buildPowerhouse() {
    const s = this.scene;
    const z0 = Z0; // 상류측 벽
    const W = HX * 2;
    const STEP = W / 10;
    const z1 = 88; // 하류측
    const zc = (z0 + z1) / 2;
    const len = z1 - z0;

    // 상류벽, 측벽(좌), 발전기실 바닥(축 구멍 포함)
    box(W, 48, 2, mat.concrete, 0, 24, z0, s);
    box(2, 48, len, mat.concrete, -HX, 24, zc, s);
    const floorShape = new THREE.Shape();
    floorShape.moveTo(-HX, z0);
    floorShape.lineTo(HX, z0);
    floorShape.lineTo(HX, z1);
    floorShape.lineTo(-HX, z1);
    floorShape.lineTo(-HX, z0);
    for (const x of UNIT_X) {
      const hole = new THREE.Path();
      // 컷어웨이 사분면(+x, +z)을 바닥에서도 열어 수차 피트를 내려다본다
      const R = 11.2;
      hole.moveTo(x + 2.2, UNIT_Z);
      hole.lineTo(x + R, UNIT_Z);
      hole.absarc(x, UNIT_Z, R, 0, Math.PI / 2, false);
      hole.lineTo(x, UNIT_Z + 2.2);
      hole.absarc(x, UNIT_Z, 2.2, Math.PI / 2, Math.PI * 2, false);
      floorShape.holes.push(hole);
    }
    const fg = new THREE.ExtrudeGeometry(floorShape, { depth: 1.6, bevelEnabled: false });
    fg.rotateX(Math.PI / 2); // shape y → z, extrude → -y
    this.floorMat = new THREE.MeshStandardMaterial({ map: tileTexture(), roughness: 0.22, metalness: 0.05 });
    const floor = new THREE.Mesh(fg, this.floorMat);
    floor.position.y = 22;
    floor.receiveShadow = true;
    s.add(floor);
    // 바닥 안전선
    box(W, 0.05, 0.6, mat.yellow, 0, 22.03, z1 - 1.5, s);

    // 수차실 하부 기초 (낮은 받침대)
    for (const x of UNIT_X) {
      // 개구부 안전 난간 (사분면 호)
      for (const dy of [1.1, 0.55]) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(11.2, 0.05, 6, 32, Math.PI / 2), mat.rail);
        arc.rotation.x = Math.PI / 2;
        arc.position.set(x, 22 + dy, UNIT_Z);
        s.add(arc);
      }
      for (let k = 0; k <= 6; k++) {
        const a = (k / 6) * (Math.PI / 2);
        box(0.08, 1.1, 0.08, mat.rail, x + Math.cos(a) * 11.2, 22.55, UNIT_Z + Math.sin(a) * 11.2, s);
      }
      // 바닥 안전 통로 표시 (3/4 링)
      const mark = new THREE.Mesh(new THREE.RingGeometry(12.0, 12.2, 72, 1, 0, Math.PI * 1.5), mat.yellow);
      mark.rotation.x = -Math.PI / 2;
      mark.position.set(x, 22.02, UNIT_Z);
      s.add(mark);
    }

    // 하류측 투명 단면벽 (방수로 물막이)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(W, 17, 1.5), mat.glassWall);
    wall.position.set(0, 8.5, z1);
    s.add(wall);
    box(W, 0.8, 1.6, mat.concrete, 0, 17.4, z1, s); // 방수로 벽 상단

    // 기둥, 지붕(부분 단면), 트러스
    for (const x of [-HX, -HX / 2, 0, HX / 2, HX]) box(1.6, 30, 1.6, mat.concrete, x, 34, z1 - 0.8, s);
    box(W + 2, 1.4, 24, new THREE.MeshStandardMaterial({ color: 0x55616d, roughness: 0.7 }), 0, 49, z0 + 12, s);
    // 지붕 트러스 (적색 도장 I형 거더) + 조명 열
    for (let x = -HX; x <= HX + 0.01; x += STEP) {
      box(0.5, 2.2, len - 24, mat.truss, x, 47.8, z0 + 24 + (len - 24) / 2, s);
      box(1.2, 0.18, len - 24, mat.truss, x, 46.7, z0 + 24 + (len - 24) / 2, s);
      for (let z = z0 + 28; z < z1 - 2; z += 7) {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 0.35, 16), mat.lamp);
        lamp.position.set(x + (x < HX - 0.01 ? STEP / 2 : -STEP / 2), 46.4, z);
        s.add(lamp);
      }
    }
    for (let z = z0 + 26; z < z1; z += 9) box(W, 0.9, 0.35, mat.truss, 0, 46.9, z, s); // 가로보
    // 상류벽 기둥(필라스터) + 걸레받이
    for (let x = -HX; x <= HX + 0.01; x += STEP) box(1.6, 26, 1.4, mat.concrete, x, 35, z0 + 1.6, s);
    box(W, 1.2, 0.2, mat.concreteDark, 0, 22.6, z0 + 1.05, s);
    box(0.2, 1.2, len, mat.concreteDark, -HX + 1.1, 22.6, zc, s);
    // 홀 조명 (천장등 + 수차 피트 조명)
    for (const x of UNIT_X) {
      const hl = new THREE.PointLight(0xfff1dc, 900, 0, 2);
      hl.position.set(x, 44, UNIT_Z + 4);
      s.add(hl);
      const pl = new THREE.PointLight(0xdbeafe, 120, 0, 2);
      pl.position.set(x + 4, 16, UNIT_Z + 4);
      s.add(pl);
    }
    box(W + 2, 1, 0.8, mat.steelDark, 0, 48.6, z1 - 0.5, s);

    // 천장 크레인
    box(W, 1, 1, mat.steelDark, 0, 42, z0 + 3, s);
    box(W, 1, 1, mat.steelDark, 0, 42, z1 - 3, s);
    const crane = new THREE.Group();
    box(2.2, 2.4, len - 5, mat.yellow, -2, 0, 0, crane);
    box(2.2, 2.4, len - 5, mat.yellow, 2, 0, 0, crane);
    box(6, 2, 6, mat.yellow, 0, 1.8, -6, crane);
    box(0.15, 14, 0.15, mat.steelDark, 0, -7, -6, crane);
    box(1.6, 1.2, 1.2, mat.steelDark, 0, -14, -6, crane);
    crane.position.set(-HX + 9, 43.6, zc); // 홀 끝단 대기 위치 (카메라 시야 확보)
    s.add(crane);

    // 중앙제어실 (SCADA)
    const cr = new THREE.Group();
    box(13, 8, 20, new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.6 }), 0, 4, 0, cr);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5, 18), new THREE.MeshStandardMaterial({ color: 0x0f2a44, transparent: true, opacity: 0.5, roughness: 0.05 }));
    glass.position.set(-6.6, 4.5, 0);
    cr.add(glass);
    for (let k = -1; k <= 1; k++) box(0.2, 2.2, 4.2, mat.screen, -6.4, 4.6, k * 5.5, cr);
    cr.position.set(HX - 7.5, 22, 50); // 상류측 모서리 (끝 호기 확대 시야 확보)
    s.add(cr);
    const crl = label('<b>중앙제어실</b> SCADA 감시', 'scene-label');
    crl.position.set(HX - 8, 34, 50);
    s.add(crl);

    // 방수로
    const tz0 = z1 + 0.8;
    const tLen = 228 - tz0;
    this.tailBody = new THREE.Mesh(new THREE.BoxGeometry(W, 1, tLen), mat.water);
    this.tailBody.position.set(0, 0, tz0 + tLen / 2);
    s.add(this.tailBody);
    const tg = new THREE.PlaneGeometry(W, tLen, 40, 50);
    tg.rotateX(-Math.PI / 2);
    // 방수로 수면: 흡출관 출구마다 용승(보일) 거품
    this.tailWater = createWaterMaterial({ size: [W, tLen], flowDir: [0, -1], speed: 1.5, stretch: [1, 0.7], deep: 0x15566a, shallow: 0x3a95a8, foam: 0.1, opacity: 0.66, waveHeight: 0.35 });
    UNIT_X.forEach((x, i) => this.tailWater.uniforms.uSources.value[i].set(x + HX, tLen - 1, 0, 6));
    this.tailSurface = new THREE.Mesh(tg, this.tailWater);
    this.tailSurface.position.set(0, 0, tz0 + tLen / 2);
    s.add(this.tailSurface);
    this.downLabel = label('', 'scene-label level');
    this.downLabel.position.set(-40, 0, 150);
    s.add(this.downLabel);
    const tl = label(`<b>방수로</b> Tailrace → ${PLANT.river}`, 'scene-label big');
    tl.position.set(15, 30, 190);
    s.add(tl);

    // 주변압기 + 송전탑
    const tower = this.buildTower();
    const side = BARRAGE ? 1 : -1;
    const TX = side * (HX + 12);
    tower.position.set(TX, 6, 178);
    s.add(tower);
    // Blender 설비 GLB 로 철탑·주변압기 교체 (철탑 GLB 는 높이 48m → 56m 로 늘린다)
    const trafoGroups: THREE.Group[] = [];
    loadEquipment('site_equipment.glb').then((lib) => {
      if (!lib || this.disposed) return;
      const tw = instantiate(lib, 'transmission_tower');
      if (tw) {
        tw.scale.setScalar(56 / 48);
        replaceChildren(tower, tw);
      }
      for (const t of trafoGroups) {
        const g = instantiate(lib, 'transformer');
        if (!g) continue;
        g.rotation.y = Math.PI; // 방열기 −z → +z (기존 모델과 같은 쪽)
        g.scale.setScalar(7 / 8);
        replaceChildren(t, g);
      }
    });
    const lineMat = new THREE.LineBasicMaterial({ color: 0x1f2937 });
    UNIT_X.forEach((_x, i) => {
      const t = new THREE.Group();
      box(7, 6.5, 5, new THREE.MeshStandardMaterial({ color: 0x6b7b5e, roughness: 0.55, metalness: 0.2 }), 0, 3.25, 0, t);
      for (let f = -3; f <= 3; f++) box(0.25, 5, 1.6, mat.steelDark, f * 1.0, 3, 3.3, t);
      for (let k = -1; k <= 1; k++) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.45, 3.2, 8), new THREE.MeshStandardMaterial({ color: 0x8b5a3c }));
        b.position.set(k * 2, 8, -1);
        t.add(b);
      }
      t.position.set(TX + side * 6, 6, 104 + i * 13);
      t.rotation.y = Math.PI / 2;
      s.add(t);
      trafoGroups.push(t);
      // 송전선
      for (let k = -1; k <= 1; k++) {
        const a = new THREE.Vector3(TX + side * 5, 15.6, 104 + i * 13 + k * 2);
        const b = new THREE.Vector3(TX + k * 5, 6 + 48, 178);
        const mid = a
          .clone()
          .lerp(b, 0.5)
          .add(new THREE.Vector3(0, 4, 0));
        const pts = new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(20);
        s.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      }
      if (i === N_UNITS - 1) {
        const l = label(`<b>주변압기</b> ${PLANT.stepUp}`, 'scene-label');
        l.position.set(TX + side * 6, 22, 104 + i * 13 + 4);
        s.add(l);
      }
    });
  }

  private buildTower() {
    const g = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.6, roughness: 0.4 });
    const H = 56;
    const legs = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (const [sx, sz] of legs) {
      const a = new THREE.Vector3(sx * 5, 0, sz * 5);
      const b = new THREE.Vector3(sx * 1.2, H, sz * 1.2);
      const len = a.distanceTo(b);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, len, 6), m);
      leg.position.copy(a.clone().lerp(b, 0.5));
      leg.lookAt(b);
      leg.rotateX(Math.PI / 2);
      g.add(leg);
    }
    for (let y = 8; y < H; y += 8) {
      const w = 5 - (3.8 * y) / H;
      box(w * 2, 0.25, 0.25, m, 0, y, w, g);
      box(w * 2, 0.25, 0.25, m, 0, y, -w, g);
      box(0.25, 0.25, w * 2, m, w, y, 0, g);
      box(0.25, 0.25, w * 2, m, -w, y, 0, g);
    }
    for (const y of [H - 10, H - 2]) box(16, 0.6, 0.6, m, 0, y, 0, g);
    return g;
  }

  // ───────────────────────── 수차 · 발전기 ─────────────────────────
  private buildUnit(id: number, x: number): UnitVisual {
    const s = this.scene;
    const u = buildUnitModel(x, UNIT_Z, PLANT.unit.runner ?? 'francis');
    const group = u.group;
    s.add(group);
    for (const p of u.pickParts) {
      p.traverse((c) => (c.userData.unit = id));
      this.pickables.push(p);
    }

    // 물 입자 경로: 수압관로 → 스파이럴 → 러너 → 흡출관
    const path: THREE.Vector3[] = [];
    const pen = this.penstockCurves[id - 1];
    sampleCurve(pen, 240).forEach((p) => path.push(p.clone().sub(group.position)));
    sampleCurve(u.spiral, 140).forEach((p) => path.push(p));
    path.push(new THREE.Vector3(0, TURB_Y - 0.5, 0));
    sampleCurve(u.draft, 80).forEach((p) => path.push(p));
    const water = new FlowParticles(path, 160, 0.7, 0x9be3ff);
    group.add(water.points);
    // 관로 내부 물줄기 셰이더: 구간별 단면(수압관로 · 점감 스파이럴 · 확대 흡출관)에 맞춘 튜브
    const pipes: PipeFlowMaterial[] = [];
    const addCore = (geo: THREE.BufferGeometry, len: number, parent: THREE.Object3D) => {
      const m = createPipeFlowMaterial(len);
      const core = new THREE.Mesh(geo, m);
      core.renderOrder = 1;
      parent.add(core);
      pipes.push(m);
    };
    addCore(new THREE.TubeGeometry(pen, 300, 2.2, 18), pen.getLength(), s);
    addCore(
      varTube(u.spiral, (t) => u.spiral.radiusAt(t) * 0.8, 200, 18),
      u.spiral.getLength(),
      group,
    );
    addCore(
      varTube(u.draft, (t) => u.draftRadius(t) * 0.82, 100, 18),
      u.draft.getLength(),
      group,
    );
    // 흡출관 출구 용승 물보라
    const boil = new SprayEmitter(
      140,
      (o) => o.set((Math.random() - 0.5) * 6, this.downLevel - BASE_EL + 0.1, 30 + Math.random() * 8),
      (o) => o.set((Math.random() - 0.5) * 1.2, 1 + Math.random() * 1.8, 1.5 + Math.random() * 2),
      { size: 1.6, attenuate: true, lifetime: 1.3, gravity: 4 },
    );
    group.add(boil.points);

    // 방수로 유출 파티클
    const OUT = 260;
    const outT = new Float32Array(OUT);
    const outJ = new Float32Array(OUT * 2);
    for (let k = 0; k < OUT; k++) {
      outT[k] = Math.random();
      outJ[k * 2] = Math.random() * 2 - 1;
      outJ[k * 2 + 1] = Math.random();
    }
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.BufferAttribute(new Float32Array(OUT * 3), 3));
    const outflow = new THREE.Points(og, new THREE.PointsMaterial({ color: 0xe0f2fe, size: 1.1, map: softSprite(), transparent: true, opacity: 0.85, depthWrite: false }));
    outflow.frustumCulled = false;
    group.add(outflow);

    // 라벨
    const l = label('', 'unit-label');
    l.position.set(0, GEN_Y + 19, 0);
    (l.element as HTMLDivElement).addEventListener('click', (e) => {
      e.stopPropagation();
      this.cb.onSelect(id);
    });
    group.add(l);

    return {
      group,
      rotor: u.rotor,
      genGroup: u.gen,
      vanes: u.vanes,
      opRing: u.opRing,
      blockMat: u.blockMat,
      setHalfSection: u.setHalfSection,
      applyEquipment: u.applyEquipment,
      servoRods: u.servoRods,
      statusRing: u.statusRing,
      selectRing: u.selectRing,
      label: l,
      water,
      pipes,
      boil,
      outflow,
      outT,
      outJ,
      rpm: 0,
      gv: 0,
      flow: 0,
      angle: 0,
    };
  }

  // ───────────────────────── 데이터 반영 ─────────────────────────
  update(snap: PlantSnapshot) {
    this.snap = snap;
    this.upLabel.element.innerHTML = `상류 수위 <b>EL.${fmt(snap.upstreamLevel, 2)}m</b>`;
    this.downLabel.element.innerHTML = `하류 수위 <b>EL.${fmt(snap.downstreamLevel, 2)}m</b>`;
    snap.units.forEach((u, i) => this.updateUnitLabel(this.units[i], u, snap));
  }

  private updateUnitLabel(v: UnitVisual, u: UnitData, snap: PlantSnapshot) {
    const lv = unitLevel(snap, u);
    const alarm = lv === 'alarm';
    const warn = lv === 'warn';
    const el = v.label.element as HTMLDivElement;
    const hidden = this.view === 'section' && this.selected !== u.id;
    const { compact, stagger } = this.labelMode;
    const st = stagger && this.units.indexOf(v) % 2 === 1;
    el.className = `unit-label ${u.status.toLowerCase()}${alarm ? ' alarm' : warn ? ' warn' : ''}${this.selected === u.id ? ' selected' : ''}${hidden ? ' hidden' : ''}${compact && this.selected !== u.id ? ' compact' : ''}${st ? ' stagger' : ''}`;
    el.innerHTML = `
      <div class="ul-head"><span class="ul-dot" style="background:${unitColor(snap, u)}"></span>${u.id}호기 <em>${STATUS_LABEL[u.status]}${alarm ? ' · 경보' : warn ? ' · 주의' : ''}</em></div>
      <div class="ul-val"><b>${fmt(u.activePower, 1)}</b> MW<span class="ul-rpm"> · ${fmt(u.rpm, 1)} rpm</span></div>
      ${this.selected === u.id ? `<div class="ul-sub">GV ${fmt(u.guideVane, 1)}% · Q ${fmt(u.flow, 1)} m³/s · 진동 ${fmt(u.vibration, 0)}μm</div>` : ''}`;
  }

  private floorMat!: THREE.MeshStandardMaterial;
  /** 호기 확대 시 발전기실 바닥을 반투명하게 해 하부(수차·스파이럴·흡출관)를 함께 보여준다 */
  private setFloorSeeThrough(on: boolean) {
    const m = this.floorMat;
    if (m.transparent === on) return;
    m.transparent = on;
    m.opacity = on ? 0.18 : 1;
    m.depthWrite = !on;
    m.needsUpdate = true;
  }

  select(unit: number | null) {
    this.selected = unit;
    this.setFloorSeeThrough(unit !== null);
    // 선택 호기의 콘크리트 블록을 반투명하게 (앞벽에 가리지 않도록)
    this.units.forEach((v, i) => {
      const on = unit === i + 1;
      v.setHalfSection(on); // 선택 호기는 1/4 → 1/2 단면 (정면에서도 수차부가 보이도록)
      const m = v.blockMat;
      if (m.transparent === on) return;
      m.transparent = on;
      m.opacity = on ? 0.16 : 1;
      m.depthWrite = !on;
      m.needsUpdate = true;
    });
    this.labelRenderer.domElement.classList.toggle('focus', unit !== null); // 확대 시 일반 라벨 숨김
    this.units.forEach((v, i) => (v.selectRing.visible = unit === i + 1));
    if (this.snap) this.update(this.snap);
    if (unit) {
      const x = UNIT_X[unit - 1];
      this.view = 'front';
      // 하류측 중간 높이에서 발전기(바닥 위)와 수차·스파이럴·흡출관(바닥 아래)을 한 화면에
      // 하류벽 안쪽 중간 높이에서 컷어웨이 단면을 정면으로: 발전기(위)부터 스파이럴·러너·흡출관(아래)까지 한 화면에
      this.flyTo(new THREE.Vector3(x + 19, 19, UNIT_Z + 25), new THREE.Vector3(x + 1, 18, UNIT_Z + 1), 1300, 60);
    }
  }

  setView(name: ViewName) {
    this.view = name;
    this.setFloorSeeThrough(false);
    this.units.forEach((v) => {
      v.setHalfSection(false);
      if (!v.blockMat.transparent) return;
      v.blockMat.transparent = false;
      v.blockMat.opacity = 1;
      v.blockMat.depthWrite = true;
      v.blockMat.needsUpdate = true;
    });
    this.labelRenderer.domElement.classList.remove('focus');
    this.flyTo(VIEWS[name].pos, VIEWS[name].target, 1400);
    if (this.snap) this.update(this.snap);
  }
  private view: ViewName = 'front';

  /** 좌·우·하단 패널에 가리지 않도록 투영 중심을 이동 (px) */
  setInsets(left: number, right: number, bottom: number) {
    this.insets = { left, right, bottom };
    this.resize();
  }
  private insets = { left: 0, right: 0, bottom: 0 };

  private flyTo(pos: THREE.Vector3, target: THREE.Vector3, dur: number, fov = 38) {
    this.tween = { p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: pos, t1: target, f0: this.camera.fov, f1: fov, start: performance.now(), dur };
  }

  // ───────────────────────── 루프 ─────────────────────────
  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.1);
    const now = performance.now();

    if (this.tween) {
      const k = Math.min(1, (now - this.tween.start) / this.tween.dur);
      const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      this.camera.position.lerpVectors(this.tween.p0, this.tween.p1, e);
      this.controls.target.lerpVectors(this.tween.t0, this.tween.t1, e);
      if (this.tween.f0 !== this.tween.f1) {
        this.camera.fov = this.tween.f0 + (this.tween.f1 - this.tween.f0) * e;
        this.camera.updateProjectionMatrix();
      }
      if (k >= 1) this.tween = null;
    }
    this.controls.update();
    // 시선을 가리는 지형만 낮춘다 (environment.setNearCut)
    this.cutTarget.copy(this.controls.target).setY(-14);
    setNearCut(this.valley, this.camera.position, this.cutTarget, -4);

    const snap = this.snap;
    if (snap) {
      this.upLevel += (snap.upstreamLevel - this.upLevel) * Math.min(1, dt * 2);
      this.downLevel += (snap.downstreamLevel - this.downLevel) * Math.min(1, dt * 2);
    }
    const upY = this.upLevel - BASE_EL;
    // 여수로 방류량에 따른 하류 수면 상승 (지도 모델과 같은 표시용 로직)
    const dnY = this.downLevel - BASE_EL + this.spillRise.update(snap?.spillFlow ?? 0, dt);
    this.reservoirBody.scale.y = upY;
    this.reservoirBody.position.y = upY / 2;
    this.reservoirSurface.position.y = upY + 0.05;
    this.tailBody.scale.y = dnY;
    this.tailBody.position.y = dnY / 2;
    this.tailSurface.position.y = dnY + 0.05;
    this.farWater.lake.position.y = upY;
    this.farWater.river.position.y = dnY;
    this.farWater.tex[0].offset.set(now * 0.000006, now * 0.000011);
    this.farWater.tex[1].offset.set(now * 0.000004, -now * 0.00004);
    if (this.spill) this.updateSpill(snap, dt, upY, dnY, now / 1000);
    this.upLabel.position.y = upY + 6;
    this.downLabel.position.y = dnY + 5;
    const tSec = now / 1000;
    this.resWater.uniforms.uTime.value = tSec;
    this.tailWater.uniforms.uTime.value = tSec;
    const totalQ = snap?.totalFlow ?? 0;
    this.tailWater.uniforms.uSpeed.value = 0.8 + totalQ / 250;
    this.tailWater.uniforms.uFoam.value = 0.06 + Math.min(0.3, totalQ / 2000);

    this.gaugeNeedles.forEach((n, k) => {
      const pr = snap?.units[k >> 1]?.penstockPressure ?? 0;
      n.rotation.z = 1.2 - Math.min(2.4, (pr / P_MAX) * 2.4) + Math.sin(now / 90 + k) * 0.01;
    });
    this.units.forEach((v, i) => {
      const u = snap?.units[i];
      const k = Math.min(1, dt * 3);
      v.rpm += ((u?.rpm ?? 0) - v.rpm) * k;
      v.gv += ((u?.guideVane ?? 0) - v.gv) * k;
      v.flow += ((u?.flow ?? 0) - v.flow) * k;

      v.angle += (v.rpm / 60) * Math.PI * 2 * dt * ROT_VISUAL;
      v.rotor.rotation.y = v.angle;
      const open = (v.gv / 100) * 0.75;
      v.vanes.forEach((p) => (p.rotation.y = (p.userData.base as number) + Math.PI / 2 - open));
      v.opRing.rotation.y = -open * 0.22;
      v.servoRods.forEach((r) => (r.position.z = 0.25 - open * 0.6));

      // 진동 시각화 (60μm 초과분만 과장 표시)
      const vib = Math.max(0, (u?.vibration ?? 0) - 60);
      const amp = Math.min(0.35, vib / 400);
      v.genGroup.position.set(Math.sin(now / 23) * amp, 0, Math.cos(now / 29) * amp);

      // 상태 링
      const lv = u ? unitLevel(snap, u) : 'normal';
      const alarm = lv === 'alarm';
      const warn = lv === 'warn';
      const color = alarm ? '#ef4444' : warn ? '#f59e0b' : STATUS_COLOR[u?.status ?? 'STANDBY'];
      v.statusRing.material.color.set(color);
      v.statusRing.material.emissive.set(color);
      v.statusRing.material.emissiveIntensity = alarm ? (Math.sin(now / 140) > 0 ? 2.5 : 0.2) : 1.5;
      v.selectRing.material.opacity = 0.55 + 0.4 * Math.sin(now / 250);

      // 물 흐름: 유속 ≈ Q / A (관경 5.2m) × 시각 배속
      const velocity = (v.flow / (Math.PI * 2.6 * 2.6)) * 2.2;
      v.water.update(dt, velocity);
      v.water.points.material.opacity = Math.min(0.8, v.flow / 50);
      v.water.points.visible = v.flow > 0.5;
      for (const p of v.pipes) {
        p.uniforms.uTime.value = tSec;
        p.uniforms.uSpeed.value = velocity;
        p.uniforms.uOpacity.value = Math.min(1, v.flow / 60);
      }
      const strength = Math.min(1, v.flow / PLANT.unit.maxFlow);
      this.tailWater.uniforms.uSources.value[i].z = strength;
      v.boil.intensity = strength;
      v.boil.update(dt);
      this.updateOutflow(v, dt, dnY);
    });

    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.declutter(now);
  };

  // ───────────────────────── 라벨 겹침 정리 ─────────────────────────
  private labelEls: HTMLElement[] = [];
  private labelMode = { compact: false, stagger: false };
  private lastDeclutter = 0;
  /**
   * 화면에서 라벨이 겹치지 않게 한다 (약 7회/초).
   *  - 호기 라벨: 호기 간격이 좁아지면 간략형(호기·출력만), 더 좁으면 위아래로 엇갈려 배치
   *  - 나머지 라벨: 우선순위(선택 호기 > 호기 > 수위 > 큰 제목 > 설비 이름) 순으로 놓고, 이미 놓인 라벨과 겹치면 숨김
   */
  private declutter(now: number) {
    if (now - this.lastDeclutter < 150) return;
    this.lastDeclutter = now;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const p = new THREE.Vector3();
    const px = this.units.map((v) => {
      v.label.getWorldPosition(p).project(this.camera);
      return [(p.x * 0.5 + 0.5) * w, (-p.y * 0.5 + 0.5) * h];
    });
    let gap = Infinity;
    for (let i = 1; i < px.length; i++) gap = Math.min(gap, Math.hypot(px[i][0] - px[i - 1][0], px[i][1] - px[i - 1][1]));
    const mode = { compact: gap < 175, stagger: gap < 96 };
    if (mode.compact !== this.labelMode.compact || mode.stagger !== this.labelMode.stagger) {
      this.labelMode = mode;
      if (this.snap) this.update(this.snap);
    }

    const pri = (el: HTMLElement) => (el.classList.contains('unit-label') ? (el.classList.contains('selected') ? 0 : 1) : el.classList.contains('level') ? 2 : el.classList.contains('big') ? 3 : 4);
    const placed: DOMRect[] = [];
    const PAD = 3;
    const hit = (a: DOMRect) => placed.some((b) => a.left < b.right + PAD && a.right + PAD > b.left && a.top < b.bottom + PAD && a.bottom + PAD > b.top);
    for (const el of [...this.labelEls].sort((a, b) => pri(a) - pri(b))) {
      if (el.style.display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      if (pri(el) <= 1) {
        placed.push(r);
        continue;
      }
      const over = hit(r);
      el.classList.toggle('occluded', over);
      if (!over) placed.push(r);
    }
  }

  private updateOutflow(v: UnitVisual, dt: number, dnY: number) {
    const pos = v.outflow.geometry.attributes.position.array as Float32Array;
    const strength = v.flow / PLANT.unit.maxFlow;
    const n = v.outT.length;
    for (let k = 0; k < n; k++) {
      v.outT[k] = (v.outT[k] + dt * (0.08 + 0.35 * strength) * (0.6 + 0.4 * v.outJ[k * 2 + 1])) % 1;
      const t = v.outT[k];
      const active = k < n * Math.min(1, strength * 1.3);
      const rise = Math.min(1, t * 4);
      pos[k * 3] = v.outJ[k * 2] * (2 + t * 22);
      pos[k * 3 + 1] = active ? 4 + (dnY - 4 + 0.3) * rise + Math.sin(t * 40 + k) * 0.25 * rise : -100;
      pos[k * 3 + 2] = 29 + t * 120;
    }
    v.outflow.geometry.attributes.position.needsUpdate = true;
    v.outflow.material.opacity = 0.35 + 0.5 * strength;
  }

  // ───────────────────────── 입력 / 리사이즈 / 해제 ─────────────────────────
  private onPointerDown = (e: PointerEvent) => {
    this.pointerDown = { x: e.clientX, y: e.clientY };
  };
  private onPointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - this.pointerDown.x, e.clientY - this.pointerDown.y) > 4) return;
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickables, true)[0];
    this.cb.onSelect(hit ? (hit.object.userData.unit as number) : null);
  };

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    const ox = (this.insets.right - this.insets.left) / 2;
    const oy = this.insets.bottom / 2;
    if (ox || oy) this.camera.setViewOffset(w, h, ox, oy, w, h);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }
}
