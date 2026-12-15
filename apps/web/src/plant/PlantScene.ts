/**
 * 발전소 내부 3D 씬 (Three.js) — 댐 단면 + 수압관로 + 수차/발전기 4기 컷어웨이 디오라마
 *
 * 좌표계 (단위 m)
 *   x: 댐 축 방향(호기 배열),  y: 표고 − EL.50m,  z: 하류 방향 (상류 = −z)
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
import { PLANT, type PlantSnapshot, type UnitData } from '@hydro/shared';
import { STATUS_COLOR, STATUS_LABEL, fmt, unitColor, unitLevel } from '../ui/format';
import { GEN_Y, SPIRAL_INLET_R, TURB_Y, buildUnitModel, varTube } from './unitModel';
import { SprayEmitter, createPipeFlowMaterial, createWaterMaterial, softSprite, type PipeFlowMaterial, type WaterMaterial } from '../water/waterMaterials';

const BASE_EL = PLANT.dam.baseEL;
const DAM_H = PLANT.dam.height;
const UNIT_X = [-37.5, -12.5, 12.5, 37.5];
const UNIT_Z = 60;
const SPIRAL_R = SPIRAL_INLET_R;
const ROT_VISUAL = 0.5; // 회전 애니메이션 배속 (실제 회전수 대비)

/** 카메라 프리셋 */
export const VIEWS = {
  front: { pos: new THREE.Vector3(105, 64, 240), target: new THREE.Vector3(0, 18, 50), label: '정면 (하류)' },
  section: { pos: new THREE.Vector3(285, 70, -45), target: new THREE.Vector3(0, 45, -40), label: '단면 (측면)' },
  top: { pos: new THREE.Vector3(60, 330, 120), target: new THREE.Vector3(0, 10, 10), label: '조감' },
} as const;
export type ViewName = keyof typeof VIEWS;

/** 하류면 z 좌표 */
const faceZ = (y: number) => -35 + 0.8 * (DAM_H - 8 - y);

const mat = {
  concrete: new THREE.MeshStandardMaterial({ color: 0xb9b4a9, roughness: 0.9 }),
  concreteDark: new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.95 }),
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
  penstock: new THREE.MeshPhysicalMaterial({ color: 0xcfe6f2, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, side: THREE.DoubleSide, depthWrite: false }),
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
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color, size: 0.9, map: softSprite(), transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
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
    g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 256); g.stroke();
    g.beginPath(); g.moveTo(0, k); g.lineTo(256, k); g.stroke();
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
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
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
  private upLevel = 136;
  private downLevel = 66;
  private tween: { p0: THREE.Vector3; t0: THREE.Vector3; p1: THREE.Vector3; t1: THREE.Vector3; f0: number; f1: number; start: number; dur: number } | null = null;
  private pointerDown = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pickables: THREE.Object3D[] = [];

  constructor(
    private container: HTMLElement,
    private cb: PlantSceneCallbacks,
  ) {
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
    this.controls.maxDistance = 700;
    this.controls.target.set(0, 40, -20);

    this.buildEnvironment();
    this.buildDam();
    this.buildPowerhouse();
    UNIT_X.forEach((x, i) => this.units.push(this.buildUnit(i + 1, x)));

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
    // 하늘 그라데이션 배경
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#0b1a2e');
    grad.addColorStop(0.55, '#1b3a5c');
    grad.addColorStop(1, '#5d86a8');
    g.fillStyle = grad;
    g.fillRect(0, 0, 2, 256);
    const bg = new THREE.CanvasTexture(c);
    bg.colorSpace = THREE.SRGBColorSpace;
    s.background = bg;
    s.fog = new THREE.Fog(0x2a4a6a, 600, 1600);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    s.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.55;

    s.add(new THREE.HemisphereLight(0xcfe3ff, 0x3a3127, 0.85));
    const sun = new THREE.DirectionalLight(0xfff3e0, 2.0);
    sun.position.set(140, 260, 160);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -200;
    sc.right = 200;
    sc.top = 200;
    sc.bottom = -200;
    sc.far = 800;
    sun.shadow.bias = -0.0005;
    s.add(sun);

    // 디오라마 기반 (암반 단면)
    const base = box(184, 14, 440, mat.rock, 0, -7, 8, s);
    base.castShadow = false;
    // 하류 양안 둔치
    box(30, 6, 140, mat.grass, -77, 3, 160, s);
    box(30, 6, 140, mat.grass, 77, 3, 160, s);

    // 원경 산
    const mountainMat = new THREE.MeshStandardMaterial({ color: 0x2c4a36, roughness: 1, flatShading: true });
    const peaks: [number, number, number, number][] = [
      [-330, -260, 210, 170], [-180, -420, 260, 220], [120, -450, 240, 200], [360, -280, 230, 190],
      [-420, 60, 200, 140], [430, 120, 220, 150], [-300, 380, 190, 120], [320, 420, 210, 130],
    ];
    for (const [x, z, r, h] of peaks) {
      const m = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7, 2), mountainMat);
      m.position.set(x, h / 2 - 20, z);
      m.rotation.y = x * 0.01;
      s.add(m);
    }
    const ground = new THREE.Mesh(new THREE.CircleGeometry(1500, 48), new THREE.MeshStandardMaterial({ color: 0x1d3326, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -14.2;
    s.add(ground);
  }

  // ───────────────────────── 댐 / 저수지 / 수압관로 ─────────────────────────
  private buildDam() {
    const s = this.scene;
    // 중력식 단면 압출 (x = -88 ~ 88)
    const sh = new THREE.Shape();
    sh.moveTo(-45, 0);
    sh.lineTo(-45, DAM_H);
    sh.lineTo(-35, DAM_H);
    sh.lineTo(-35, DAM_H - 8);
    sh.lineTo(faceZ(0), 0);
    sh.lineTo(-45, 0);
    // 단면 Shape(x→z, y→y)를 x 방향으로 압출
    const g = new THREE.ExtrudeGeometry(sh, { depth: 176, bevelEnabled: false });
    g.rotateY(-Math.PI / 2); // shape x → +z, extrude z → -x
    g.translate(88, 0, 0);
    const dam = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xb3aea3, roughness: 0.92, side: THREE.DoubleSide }));
    dam.castShadow = dam.receiveShadow = true;
    s.add(dam);

    // 마루 도로, 난간, 취수문 권양기실
    box(176, 0.5, 8, new THREE.MeshStandardMaterial({ color: 0x33373d, roughness: 0.9 }), 0, DAM_H + 0.25, -40, s);
    box(176, 1.3, 0.5, mat.concreteDark, 0, DAM_H + 0.9, -44.6, s);
    box(176, 1.3, 0.5, mat.concreteDark, 0, DAM_H + 0.9, -35.4, s);
    box(110, 9, 7, new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.7 }), 0, DAM_H + 5, -40.5, s);
    box(112, 1, 8, new THREE.MeshStandardMaterial({ color: 0x9c3b2e, roughness: 0.7 }), 0, DAM_H + 10, -40.5, s);

    // 저수지
    const resLen = 220 - 45.5;
    this.reservoirBody = new THREE.Mesh(new THREE.BoxGeometry(182, 1, resLen), mat.water);
    this.reservoirBody.position.set(0, 0, -45.5 - resLen / 2);
    s.add(this.reservoirBody);
    const surfGeo = new THREE.PlaneGeometry(182, resLen, 60, 50);
    surfGeo.rotateX(-Math.PI / 2);
    // 저수지 수면: 댐 쪽(+z)으로 천천히 흐르는 셰이더 수면
    this.resWater = createWaterMaterial({ size: [182, resLen], flowDir: [0, -1], speed: 0.6, deep: 0x0d4a6a, shallow: 0x2f86b0, foam: 0, opacity: 0.62, waveHeight: 0.3 });
    this.reservoirSurface = new THREE.Mesh(surfGeo, this.resWater);
    this.reservoirSurface.position.set(0, 0, -45.5 - resLen / 2);
    this.reservoirSurface.receiveShadow = true;
    s.add(this.reservoirSurface);

    // 수위 표시 눈금 (상류면)
    for (let el = 110; el <= 145; el += 5) {
      const y = el - BASE_EL;
      box(el % 10 === 0 ? 6 : 3, 0.35, 0.3, new THREE.MeshBasicMaterial({ color: el === 141 ? 0xf59e0b : el === 145 ? 0xef4444 : 0xffffff }), -84, y, -45.3, s);
    }
    box(0.4, 36, 0.3, new THREE.MeshBasicMaterial({ color: 0xffffff }), -84, 128 - BASE_EL, -45.3, s);

    this.upLabel = label('', 'scene-label level');
    this.upLabel.position.set(-70, 0, -70);
    s.add(this.upLabel);
    const resName = label('<b>저수지</b> 충주호', 'scene-label big');
    resName.position.set(20, 95, -150);
    s.add(resName);
    const damName = label('<b>충주댐</b> 콘크리트 중력식 · H 97.5m · EL.147.5m', 'scene-label');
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
          new THREE.Vector3(px, 10, faceZ(0) + 1),
          new THREE.Vector3(px, TURB_Y, 46),
          new THREE.Vector3(px, TURB_Y, UNIT_Z),
        ],
        false,
        'centripetal',
      );
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 160, 2.6, 20), mat.penstock);
      s.add(tube);
      // 보강 링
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
      if (i === 0) {
        const l = label('<b>취수구</b> 트래시랙 · 취수문', 'scene-label');
        l.position.set(px - 4, 70, -52);
        s.add(l);
        const l2 = label('<b>수압관로</b> Penstock', 'scene-label');
        l2.position.set(px - 6, 36, faceZ(36) + 4);
        s.add(l2);
      }
      this.penstockCurves[i] = curve;
    });
  }
  private penstockCurves: THREE.Curve<THREE.Vector3>[] = [];
  private gaugeNeedles: THREE.Mesh[] = [];

  // ───────────────────────── 발전소 건물 / 방수로 ─────────────────────────
  private buildPowerhouse() {
    const s = this.scene;
    const z0 = faceZ(0) + 1.5; // 상류측 벽
    const z1 = 88; // 하류측
    const zc = (z0 + z1) / 2;
    const len = z1 - z0;

    // 상류벽, 측벽(좌), 발전기실 바닥(축 구멍 포함)
    box(124, 48, 2, mat.concrete, 0, 24, z0, s);
    box(2, 48, len, mat.concrete, -62, 24, zc, s);
    const floorShape = new THREE.Shape();
    floorShape.moveTo(-62, z0);
    floorShape.lineTo(62, z0);
    floorShape.lineTo(62, z1);
    floorShape.lineTo(-62, z1);
    floorShape.lineTo(-62, z0);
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
    box(124, 0.05, 0.6, mat.yellow, 0, 22.03, z1 - 1.5, s);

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
    const wall = new THREE.Mesh(new THREE.BoxGeometry(124, 17, 1.5), mat.glassWall);
    wall.position.set(0, 8.5, z1);
    s.add(wall);
    box(124, 0.8, 1.6, mat.concrete, 0, 17.4, z1, s); // 방수로 벽 상단

    // 기둥, 지붕(부분 단면), 트러스
    for (const x of [-62, -31, 0, 31, 62]) box(1.6, 30, 1.6, mat.concrete, x, 34, z1 - 0.8, s);
    box(126, 1.4, 24, new THREE.MeshStandardMaterial({ color: 0x55616d, roughness: 0.7 }), 0, 49, z0 + 12, s);
    // 지붕 트러스 (적색 도장 I형 거더) + 조명 열
    for (let x = -62; x <= 62; x += 12.4) {
      box(0.5, 2.2, len - 24, mat.truss, x, 47.8, z0 + 24 + (len - 24) / 2, s);
      box(1.2, 0.18, len - 24, mat.truss, x, 46.7, z0 + 24 + (len - 24) / 2, s);
      for (let z = z0 + 28; z < z1 - 2; z += 7) {
        const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 0.35, 16), mat.lamp);
        lamp.position.set(x + (x < 62 ? 6.2 : -6.2), 46.4, z);
        s.add(lamp);
      }
    }
    for (let z = z0 + 26; z < z1; z += 9) box(124, 0.9, 0.35, mat.truss, 0, 46.9, z, s); // 가로보
    // 상류벽 기둥(필라스터) + 걸레받이
    for (let x = -62; x <= 62; x += 12.4) box(1.6, 26, 1.4, mat.concrete, x, 35, z0 + 1.6, s);
    box(124, 1.2, 0.2, mat.concreteDark, 0, 22.6, z0 + 1.05, s);
    box(0.2, 1.2, len, mat.concreteDark, -60.9, 22.6, zc, s);
    // 홀 조명 (천장등 + 수차 피트 조명)
    for (const x of UNIT_X) {
      const hl = new THREE.PointLight(0xfff1dc, 900, 0, 2);
      hl.position.set(x, 44, UNIT_Z + 4);
      s.add(hl);
      const pl = new THREE.PointLight(0xdbeafe, 120, 0, 2);
      pl.position.set(x + 4, 16, UNIT_Z + 4);
      s.add(pl);
    }
    box(126, 1, 0.8, mat.steelDark, 0, 48.6, z1 - 0.5, s);

    // 천장 크레인
    box(124, 1, 1, mat.steelDark, 0, 42, z0 + 3, s);
    box(124, 1, 1, mat.steelDark, 0, 42, z1 - 3, s);
    const crane = new THREE.Group();
    box(2.2, 2.4, len - 5, mat.yellow, -2, 0, 0, crane);
    box(2.2, 2.4, len - 5, mat.yellow, 2, 0, 0, crane);
    box(6, 2, 6, mat.yellow, 0, 1.8, -6, crane);
    box(0.15, 14, 0.15, mat.steelDark, 0, -7, -6, crane);
    box(1.6, 1.2, 1.2, mat.steelDark, 0, -14, -6, crane);
    crane.position.set(-53, 43.6, zc); // 홀 끝단 대기 위치 (카메라 시야 확보)
    s.add(crane);

    // 중앙제어실 (SCADA)
    const cr = new THREE.Group();
    box(13, 8, 20, new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.6 }), 0, 4, 0, cr);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5, 18), new THREE.MeshStandardMaterial({ color: 0x0f2a44, transparent: true, opacity: 0.5, roughness: 0.05 }));
    glass.position.set(-6.6, 4.5, 0);
    cr.add(glass);
    for (let k = -1; k <= 1; k++) box(0.2, 2.2, 4.2, mat.screen, -6.4, 4.6, k * 5.5, cr);
    cr.position.set(54.5, 22, 50); // 상류측 모서리 (4호기 확대 시야 확보)
    s.add(cr);
    const crl = label('<b>중앙제어실</b> SCADA 감시', 'scene-label');
    crl.position.set(54, 34, 50);
    s.add(crl);

    // 방수로
    const tz0 = z1 + 0.8;
    const tLen = 228 - tz0;
    this.tailBody = new THREE.Mesh(new THREE.BoxGeometry(124, 1, tLen), mat.water);
    this.tailBody.position.set(0, 0, tz0 + tLen / 2);
    s.add(this.tailBody);
    const tg = new THREE.PlaneGeometry(124, tLen, 40, 50);
    tg.rotateX(-Math.PI / 2);
    // 방수로 수면: 흡출관 출구마다 용승(보일) 거품
    this.tailWater = createWaterMaterial({ size: [124, tLen], flowDir: [0, -1], speed: 1.5, stretch: [1, 0.7], deep: 0x15566a, shallow: 0x3a95a8, foam: 0.1, opacity: 0.66, waveHeight: 0.35 });
    UNIT_X.forEach((x, i) => this.tailWater.uniforms.uSources.value[i].set(x + 62, tLen - 1, 0, 6));
    this.tailSurface = new THREE.Mesh(tg, this.tailWater);
    this.tailSurface.position.set(0, 0, tz0 + tLen / 2);
    s.add(this.tailSurface);
    this.downLabel = label('', 'scene-label level');
    this.downLabel.position.set(-40, 0, 150);
    s.add(this.downLabel);
    const tl = label('<b>방수로</b> Tailrace → 남한강', 'scene-label big');
    tl.position.set(15, 30, 190);
    s.add(tl);

    // 주변압기 + 송전탑
    const tower = this.buildTower();
    tower.position.set(-74, 6, 178);
    s.add(tower);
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
      t.position.set(-80, 6, 104 + i * 13);
      t.rotation.y = Math.PI / 2;
      s.add(t);
      // 송전선
      for (let k = -1; k <= 1; k++) {
        const a = new THREE.Vector3(-79, 15.6, 104 + i * 13 + k * 2);
        const b = new THREE.Vector3(-74 + k * 5, 6 + 48, 178);
        const mid = a.clone().lerp(b, 0.5).add(new THREE.Vector3(0, 4, 0));
        const pts = new THREE.QuadraticBezierCurve3(a, mid, b).getPoints(20);
        s.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat));
      }
      if (i === 3) {
        const l = label('<b>주변압기</b> 13.8kV → 154kV', 'scene-label');
        l.position.set(-80, 22, 120);
        s.add(l);
      }
    });
  }

  private buildTower() {
    const g = new THREE.Group();
    const m = new THREE.MeshStandardMaterial({ color: 0x9ca3af, metalness: 0.6, roughness: 0.4 });
    const H = 56;
    const legs = [
      [-1, -1], [1, -1], [1, 1], [-1, 1],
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
    const u = buildUnitModel(x, UNIT_Z);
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
    addCore(varTube(u.spiral, (t) => u.spiral.radiusAt(t) * 0.8, 200, 18), u.spiral.getLength(), group);
    addCore(varTube(u.draft, (t) => u.draftRadius(t) * 0.82, 100, 18), u.draft.getLength(), group);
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

    return { group, rotor: u.rotor, genGroup: u.gen, vanes: u.vanes, opRing: u.opRing, blockMat: u.blockMat, setHalfSection: u.setHalfSection, servoRods: u.servoRods, statusRing: u.statusRing, selectRing: u.selectRing, label: l, water, pipes, boil, outflow, outT, outJ, rpm: 0, gv: 0, flow: 0, angle: 0 };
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
    el.className = `unit-label ${u.status.toLowerCase()}${alarm ? ' alarm' : warn ? ' warn' : ''}${this.selected === u.id ? ' selected' : ''}${hidden ? ' hidden' : ''}`;
    el.innerHTML = `
      <div class="ul-head"><span class="ul-dot" style="background:${unitColor(snap, u)}"></span>${u.id}호기 <em>${STATUS_LABEL[u.status]}${alarm ? ' · 경보' : warn ? ' · 주의' : ''}</em></div>
      <div class="ul-val"><b>${fmt(u.activePower, 1)}</b> MW · ${fmt(u.rpm, 1)} rpm</div>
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

    const snap = this.snap;
    if (snap) {
      this.upLevel += (snap.upstreamLevel - this.upLevel) * Math.min(1, dt * 2);
      this.downLevel += (snap.downstreamLevel - this.downLevel) * Math.min(1, dt * 2);
    }
    const upY = this.upLevel - BASE_EL;
    const dnY = this.downLevel - BASE_EL;
    this.reservoirBody.scale.y = upY;
    this.reservoirBody.position.y = upY / 2;
    this.reservoirSurface.position.y = upY + 0.05;
    this.tailBody.scale.y = dnY;
    this.tailBody.position.y = dnY / 2;
    this.tailSurface.position.y = dnY + 0.05;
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
      n.rotation.z = 1.2 - Math.min(2.4, (pr / 12) * 2.4) + Math.sin(now / 90 + k) * 0.01;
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
      const strength = Math.min(1, v.flow / 175);
      this.tailWater.uniforms.uSources.value[i].z = strength;
      v.boil.intensity = strength;
      v.boil.update(dt);
      this.updateOutflow(v, dt, dnY);
    });

    this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
  };

  private updateOutflow(v: UnitVisual, dt: number, dnY: number) {
    const pos = v.outflow.geometry.attributes.position.array as Float32Array;
    const strength = v.flow / 175;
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
