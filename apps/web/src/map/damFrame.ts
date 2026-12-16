/**
 * 댐 로컬 좌표계 (u: 댐 축 방향 m, w: 하류 방향 m) ↔ 경위도 변환 + 사이트별 지도 모델 공통 타입
 *  - 원점: 댐 축 양 끝점의 중점
 *  - 오른손 좌표계: (축 × 위) = 하류. 하류에서 상류를 바라볼 때 +u가 오른쪽
 */
import type { CustomLayerInterface, Map as MLMap } from 'maplibre-gl';
import * as THREE from 'three';
import type { PlantConfig, PlantSnapshot } from '@hydro/shared';

export type LngLat = [number, number];
const M_PER_DEG_LAT = 110574;

export class DamFrame {
  readonly origin: LngLat;
  readonly length: number;
  readonly axis: [number, number];
  readonly down: [number, number];
  readonly powerhouseU: number;
  private mPerDegLng: number;

  constructor(plant: PlantConfig) {
    const [A, B] = plant.geo.axis;
    this.origin = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    this.mPerDegLng = 111320 * Math.cos((this.origin[1] * Math.PI) / 180);
    const [ae, an] = this.toEN(B);
    const [be, bn] = this.toEN(A);
    this.length = Math.hypot(ae - be, an - bn);
    let axis: [number, number] = [(ae - be) / this.length, (an - bn) / this.length];
    // 오른손 좌표계: (축 × 위) = 하류 → 발전소 쪽을 향하도록 축 방향을 정한다
    let down: [number, number] = [axis[1], -axis[0]];
    const [pe, pn] = this.toEN(centroid(plant.geo.powerhousePolygon));
    if (pe * down[0] + pn * down[1] < 0) {
      axis = [-axis[0], -axis[1]];
      down = [-down[0], -down[1]];
    }
    this.axis = axis;
    this.down = down;
    this.powerhouseU = pe * axis[0] + pn * axis[1];
  }

  toEN(p: LngLat): [number, number] {
    return [(p[0] - this.origin[0]) * this.mPerDegLng, (p[1] - this.origin[1]) * M_PER_DEG_LAT];
  }
  /** 경위도 → 로컬 (u, w) */
  toLocal(p: LngLat): [number, number] {
    const [e, n] = this.toEN(p);
    return [e * this.axis[0] + n * this.axis[1], e * this.down[0] + n * this.down[1]];
  }
  toLngLat(u: number, w: number): LngLat {
    const e = u * this.axis[0] + w * this.down[0];
    const n = u * this.axis[1] + w * this.down[1];
    return [this.origin[0] + e / this.mPerDegLng, this.origin[1] + n / M_PER_DEG_LAT];
  }
  /** 로컬 방향 벡터(du, dw)의 지도 방위각 */
  bearingOf(du: number, dw: number): number {
    const e = du * this.axis[0] + dw * this.down[0];
    const n = du * this.axis[1] + dw * this.down[1];
    return (Math.atan2(e, n) * 180) / Math.PI;
  }
  get upstreamBearing(): number {
    return this.bearingOf(0, -1);
  }
  rect(u0: number, u1: number, w0: number, w1: number): LngLat[] {
    return [this.toLngLat(u0, w0), this.toLngLat(u1, w0), this.toLngLat(u1, w1), this.toLngLat(u0, w1), this.toLngLat(u0, w0)];
  }
}

export function centroid(poly: readonly (readonly [number, number])[]): LngLat {
  const pts = poly.slice(0, -1);
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
}

export interface DamLayer extends CustomLayerInterface {
  setActive(active: boolean): void;
  setTerrain(on: boolean): void;
  /** 화면 좌표(px)가 댐 구조물(수면 제외) 위에 있는지 */
  pick(x: number, y: number): boolean;
}

const raycaster = new THREE.Raycaster();
const _inv = new THREE.Matrix4();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
/**
 * 3D 모델 직접 피킹. 지형에 깔린 클릭 영역은 시점에 따라 모델과 어긋나므로(모델은 항상 지형 위에 그림)
 * 마지막 렌더의 MVP 역행렬로 화면 광선을 모델 좌표로 되돌려 구조물 메시와 교차를 검사한다.
 * 수면(ShaderMaterial)·입자는 제외.
 */
export function pickModel(camera: THREE.Camera, root: THREE.Object3D, canvas: HTMLCanvasElement, x: number, y: number): boolean {
  const nx = (x / canvas.clientWidth) * 2 - 1;
  const ny = -(y / canvas.clientHeight) * 2 + 1;
  _inv.copy(camera.projectionMatrix).invert();
  _a.set(nx, ny, -1).applyMatrix4(_inv);
  _b.set(nx, ny, 1).applyMatrix4(_inv);
  raycaster.set(_a, _b.sub(_a).normalize());
  raycaster.far = Infinity;
  const hits = raycaster.intersectObject(root, true);
  return hits.some((h) => {
    const o = h.object as THREE.Mesh;
    if (!o.isMesh || !o.visible || o.userData.noPick) return false;
    const m = o.material as THREE.Material;
    return !(m as THREE.ShaderMaterial).isShaderMaterial;
  });
}

export interface CameraPreset {
  center: LngLat;
  zoom: number;
  pitch: number;
  bearing: number;
}

/** 사이트별 지도 모델과 카메라 구도 */
export interface SiteMap {
  frame: DamFrame;
  createLayer(getData: () => PlantSnapshot | null): DamLayer;
  /** 클릭 영역 (댐·발전소) */
  hit: LngLat[];
  /** 발전소 정보 마커 위치 */
  markerAt: LngLat;
  views: {
    /** 정면: 하류에서 상류(저수지)를 바라봄 */
    overview: CameraPreset;
    /** 측면 */
    side: CameraPreset;
    /** 인트로: 저수지 전체 → 댐 접근 */
    intro: CameraPreset;
    /** 발전소 내부 진입 직전 확대 */
    enter: CameraPreset;
  };
  /** 정면·측면 버튼 설명 */
  sideLabel: string;
}

/**
 * 지도 3D 모델 공용 렌더러: 같은 지도(WebGL 컨텍스트)에 올라간 모든 댐 레이어가 Three.js 렌더러 하나를 같이 쓴다.
 * 셰이더 캐시·GPU 상태 초기화를 한 번만 하므로, 댐마다 따로 만들 때보다 첫 표시가 빠르다.
 */
const sharedRenderers = new WeakMap<WebGLRenderingContext | WebGL2RenderingContext, THREE.WebGLRenderer>();
export function sharedMapRenderer(canvas: HTMLCanvasElement, gl: WebGLRenderingContext | WebGL2RenderingContext): THREE.WebGLRenderer {
  let r = sharedRenderers.get(gl);
  if (!r) {
    r = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true });
    r.autoClear = false;
    sharedRenderers.set(gl, r);
  }
  return r;
}

/** 이 줌보다 멀면(전국 화면 등) 지도 3D 모델을 그리지 않는다. 모델은 미리 만들어 두고 그리기만 생략하므로 줌인 시 끊김이 없다 */
export const MODEL_MIN_ZOOM = 11;
/** 화면 밖 판정 여유(도, 약 3km): 모델 크기만큼 넓혀 화면 가장자리에서 모델이 잘려 보이지 않게 한다 */
const VIEW_PAD_DEG = 0.03;
/** 댐 모델을 이번 프레임에 그려야 하는지: 충분히 가깝고 댐이 화면(여유 포함) 안에 있을 때만 */
export function modelInView(map: MLMap, origin: LngLat): boolean {
  if (map.getZoom() < MODEL_MIN_ZOOM) return false;
  const b = map.getBounds();
  return (
    origin[0] >= b.getWest() - VIEW_PAD_DEG &&
    origin[0] <= b.getEast() + VIEW_PAD_DEG &&
    origin[1] >= b.getSouth() - VIEW_PAD_DEG &&
    origin[1] <= b.getNorth() + VIEW_PAD_DEG
  );
}
