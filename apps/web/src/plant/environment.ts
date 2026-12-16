/**
 * 발전소 내부 화면 주변 환경: 절차적 계곡 지형 · 호수/하천 수면 · 하늘 · 콘크리트 질감
 *
 * 디오라마(댐 단면 + 발전소 컷어웨이)는 계곡 바닥에 놓이고, 양안은 댐 마루보다 높은 산으로 둘러싼다.
 * 상류는 저수위 높이의 호수가 계곡을 채우고(수위 변동대는 맨땅 띠), 하류는 방수로 수위의 하천이 이어진다.
 */
import * as THREE from 'three';

// ───────────── 노이즈 (값 노이즈 + fBm, 시드 고정) ─────────────
const PERM = (() => {
  const p = Array.from({ length: 256 }, (_, i) => i);
  let s = 1337;
  for (let i = 255; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [p[i], p[j]] = [p[j], p[i]];
  }
  return [...p, ...p];
})();
const hash = (x: number, y: number) => PERM[(PERM[x & 255] + y) & 255] / 255;
const fade = (t: number) => t * t * (3 - 2 * t);
function noise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  const u = fade(xf);
  const v = fade(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export function fbm(x: number, y: number, oct = 5): number {
  let s = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x * f, y * f);
    f *= 2.03;
    a *= 0.5;
  }
  return s / (1 - 0.5 ** oct);
}
/** 능선형 노이즈 (산줄기) */
const ridge = (x: number, y: number) => 1 - Math.abs(fbm(x, y, 4) * 2 - 1);

export interface ValleyOptions {
  /** 디오라마가 차지하는 x 범위 (이 바깥부터 산이 솟는다) */
  x0: number;
  x1: number;
  /** 디오라마 z 범위 */
  z0: number;
  z1: number;
  /** 댐 마루 높이 (y) — 양안 산은 이보다 높게 */
  crestY: number;
  /** 지형 바닥 (디오라마 받침 바닥) */
  floorY: number;
  /** 상류 호수 / 하류 하천 수위 (y) — 수위 변동대·물가 색 */
  lakeY: number;
  riverY: number;
  /** 상류(호수) 구간 시작 z (댐 상류면) */
  damZ: number;
  /** 주변 산 높이 (기본: 댐 마루 × 1.9) */
  peakY?: number;
}

const SIZE = 3800;
const SEG = 260;

/** 계곡 지형 메시 (정점 색: 숲 · 암벽 · 수위 변동대 · 물가) */
export function buildValley(o: ValleyOptions): THREE.Mesh {
  const cx = (o.x0 + o.x1) / 2;
  const half0 = (o.x1 - o.x0) / 2 + 6;
  const peak = o.peakY ?? o.crestY * 1.9;
  /** z 위치의 계곡 중심과 반폭: 상류는 호수로 넓어지고, 하류는 굽이친다 */
  const valley = (z: number): [number, number] => {
    if (z < o.z0) {
      const t = o.z0 - z;
      return [cx + Math.sin(t / 420) * 120, half0 + Math.min(520, t * 0.55) + 90 * fbm(t / 300, 3.7)];
    }
    if (z > o.z1) {
      const t = z - o.z1;
      return [cx + Math.sin(t / 380) * 140 - 30 * Math.min(1, t / 200), half0 * 0.9 + Math.min(110, t * 0.2)];
    }
    return [cx, half0];
  };
  const height = (x: number, z: number) => {
    const [vc, hw] = valley(z);
    const d = Math.abs(x - vc) - hw; // 계곡 가장자리로부터 거리
    // 계곡 바닥: 하천·호수 바닥 (디오라마 받침 아래)
    if (d <= 0) return o.floorY - 2 + 1.5 * fbm(x / 60, z / 60);
    // 산사면: 댐 부근은 마루까지 급하게 솟는 협곡 벽, 멀어질수록 완만한 능선
    const steep = 1 - Math.exp(-d / (z > o.damZ - 60 && z < o.z1 ? 55 : 80));
    const n = fbm(x / 520 + 11, z / 520 - 7);
    const r = ridge(x / 300 + 3, z / 300);
    let h = peak * steep * (0.55 + 0.55 * n) + r * 70 * steep + fbm(x / 70, z / 70, 3) * 16 * steep;
    // 댐 양안 접합부: 댐 마루 높이까지 바로 솟은 암반 (호수가 댐 옆으로 새지 않도록)
    const damW = THREE.MathUtils.smoothstep(z, o.damZ - 90, o.damZ - 40) * (1 - THREE.MathUtils.smoothstep(z, o.damZ + 60, o.damZ + 140));
    h = Math.max(h, damW * (o.crestY + 8 - o.floorY) * THREE.MathUtils.smoothstep(d, 0, 16) * (0.92 + 0.16 * fbm(x / 40, z / 40, 3)));
    return o.floorY + h;
  };

  const g = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, height(x, z));
  }
  g.computeVertexNormals();
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const forestA = new THREE.Color(0x2e4a2a);
  const forestB = new THREE.Color(0x3f5b33);
  const forestC = new THREE.Color(0x4f6a3a);
  const rock = new THREE.Color(0x7a7266);
  const bare = new THREE.Color(0xa89474); // 저수지 수위 변동대 (맨땅)
  const bank = new THREE.Color(0x8c8270);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const slope = 1 - nrm.getY(i); // 0 평지 ~ 1 수직
    const n = fbm(x / 90, z / 90, 4);
    c.copy(forestA).lerp(forestB, n).lerp(forestC, Math.max(0, fbm(x / 25 + 5, z / 25, 3) - 0.45) * 1.4);
    c.lerp(rock, THREE.MathUtils.smoothstep(slope, 0.32, 0.6) * 0.85);
    // 상류 호수: 상시만수위 아래 ~ 수위 변동대(약 18m)는 나무 없는 맨땅
    if (z < o.damZ && y < o.lakeY + 3 && y > o.lakeY - 24) c.lerp(bare, 0.85 * THREE.MathUtils.smoothstep(y, o.lakeY - 24, o.lakeY - 14));
    // 하천 물가 자갈
    if (z > o.damZ && y < o.riverY + 4) c.lerp(bank, 0.7);
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // 정점 색(큰 색 변화) × 숲 수관 질감(40m 반복, 근경의 디테일)
  const canopy = canopyTexture();
  canopy.repeat.set(SIZE / 40, SIZE / 40);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: canopy, roughness: 0.95, metalness: 0 });
  // 시선 컷: 카메라와 디오라마 받침(수평 사각형) 사이 쐐기 영역의 지형만, 카메라 → 받침 바닥 시선 아래로 낮춘다.
  // 쐐기의 옆 경계는 카메라에서 뻗는 방사선이라 잘린 벽이 화면에서 정면으로 드러나지 않고, 구멍이 없어 뒤가 비치지 않는다.
  // 카메라 주변(카메라보다 높은 근경)은 버블로 카메라 높이 아래까지 낮춰 화면 위를 덮는 '천장'을 없앤다.
  const uniforms = {
    uCam: { value: new THREE.Vector3() },
    uTarget: { value: new THREE.Vector3() },
    uRadius: { value: 0 },
    uFoot: { value: new THREE.Vector4(o.x0, o.z0, o.x1, o.z1) },
    uFloor: { value: o.floorY },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uCam;\nuniform vec3 uTarget;\nuniform float uRadius;\nuniform vec4 uFoot;\nuniform float uFloor;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec2 c = uCam.xz;
          vec2 dv = transformed.xz - c;
          dv += vec2(dv.x >= 0.0 ? 1e-3 : -1e-3, dv.y >= 0.0 ? 1e-3 : -1e-3);
          vec2 lo = uFoot.xy - uRadius;
          vec2 hi = uFoot.zw + uRadius;
          vec2 t1 = (lo - c) / dv;
          vec2 t2 = (hi - c) / dv;
          float tIn = max(min(t1.x, t2.x), min(t1.y, t2.y));
          float tOut = min(max(t1.x, t2.x), max(t1.y, t2.y));
          // 카메라 → 이 정점 방향의 반직선이 받침에 닿고(tIn ≤ tOut), 이 정점이 받침보다 앞(tIn ≥ 1)이면 가리는 지형
          if (tOut >= tIn && tIn >= 1.0) {
            float cap = uCam.y + (uFloor - uCam.y) / tIn - 6.0;
            transformed.y = min(transformed.y, cap);
          }
          float L = distance(uTarget, uCam);
          float wb = 1.0 - smoothstep(0.45 * L, 0.8 * L, distance(transformed.xz, c));
          float capB = uCam.y - 25.0;
          if (transformed.y > capB) transformed.y = mix(transformed.y, capB, wb);
        }`,
      );
  };
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  m.userData.nearCut = uniforms;
  return m;
}

/** 시선 컷 갱신: 카메라와 디오라마 받침(margin 만큼 넓힌 사각형) 사이에서 가리는 지형을 시선 아래로 낮춘다 */
export function setNearCut(valley: THREE.Mesh, cam: THREE.Vector3, target: THREE.Vector3, margin: number) {
  const u = valley.userData.nearCut as { uCam: { value: THREE.Vector3 }; uTarget: { value: THREE.Vector3 }; uRadius: { value: number } };
  u.uCam.value.copy(cam);
  u.uTarget.value.copy(target);
  u.uRadius.value = margin;
}

/** 숲 수관 질감: 밝기만 바꾸는 회색조 (정점 색에 곱해진다) */
export function canopyTexture(): THREE.Texture {
  const N = 256;
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d0d0d0';
  g.fillRect(0, 0, N, N);
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * N;
    const y = Math.random() * N;
    const r = 3 + Math.random() * 7;
    const v = 150 + Math.random() * 105;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      const gr = g.createRadialGradient(x + ox - r * 0.3, y + oy - r * 0.3, 0, x + ox, y + oy, r);
      gr.addColorStop(0, `rgba(${v + 20},${v + 20},${v + 20},0.9)`);
      gr.addColorStop(0.7, `rgba(${v - 40},${v - 40},${v - 40},0.7)`);
      gr.addColorStop(1, 'rgba(60,60,60,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** 넓은 수면 (호수·하천): 안개를 받는 표준 재질 + 흐르는 잔물결 노멀맵 */
export function farWater(outline: [number, number][], color: number): { mesh: THREE.Mesh; tex: THREE.Texture } {
  const sh = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(sh, 1);
  g.rotateX(-Math.PI / 2);
  // 월드 좌표 UV (30m 반복)
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) uv.set([pos.getX(i) / 30, pos.getZ(i) / 30], i * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const tex = waterNormalTexture();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.12, metalness: 0.35, normalMap: tex, normalScale: new THREE.Vector2(0.45, 0.45), transparent: true, opacity: 0.93 });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  return { mesh, tex };
}

/** 잔물결 노멀맵 (타일링 가능한 높이장 → 노멀) */
function waterNormalTexture(): THREE.Texture {
  const N = 256;
  const h = new Float32Array(N * N);
  const P = 8; // 주기 (타일링을 위해 정수 격자 주기)
  const tn = (x: number, y: number, p: number) => {
    // 주기 p로 감기는 값 노이즈
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = fade(x - xi);
    const yf = fade(y - yi);
    const hh = (a: number, b: number) => hash(((a % p) + p) % p, ((b % p) + p) % p);
    const a = hh(xi, yi);
    const b = hh(xi + 1, yi);
    const c = hh(xi, yi + 1);
    const d = hh(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      let s = 0;
      let amp = 1;
      for (let o = 0; o < 4; o++) {
        const p = P << o;
        s += amp * tn((x / N) * p, (y / N) * p, p);
        amp *= 0.5;
      }
      h[y * N + x] = s;
    }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x - 1 + N) % N)];
      const dy = h[((y + 1) % N) * N + x] - h[((y - 1 + N) % N) * N + x];
      const v = new THREE.Vector3(-dx * 2.2, -dy * 2.2, 1).normalize();
      const k = (y * N + x) * 4;
      data[k] = (v.x * 0.5 + 0.5) * 255;
      data[k + 1] = (v.y * 0.5 + 0.5) * 255;
      data[k + 2] = (v.z * 0.5 + 0.5) * 255;
      data[k + 3] = 255;
    }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** 하늘: 천정 → 지평선 그라데이션 (지평선 색 = 안개 색) */
export const HORIZON = 0xa7bccb;
export function skyTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 2;
  c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#2c5b8a');
  grad.addColorStop(0.45, '#6f98bd');
  grad.addColorStop(0.62, '#a7bccb');
  grad.addColorStop(1, '#a7bccb');
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * 콘크리트 질감 (8m × 8m 한 장): 골재 얼룩, 거푸집 패널 줄눈(가로 1.6m 타설 이음, 세로 2.4m),
 * 폼타이 구멍, 위에서 흘러내린 물때. box()의 UV를 m 단위로 맞춰 실제 크기로 반복한다.
 */
export const CONCRETE_TILE = 8;
export function concreteTextures(base = '#b7b2a7'): { map: THREE.Texture; rough: THREE.Texture } {
  const N = 512;
  const px = N / CONCRETE_TILE; // px per m
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, N, N);
  // 큰 얼룩 (명도 차)
  for (let i = 0; i < 70; i++) {
    const r = 20 + Math.random() * 90;
    const x = Math.random() * N;
    const y = Math.random() * N;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = Math.random() < 0.5;
    gr.addColorStop(0, dark ? 'rgba(80,76,70,0.10)' : 'rgba(235,232,225,0.10)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) {
      g.save();
      g.translate(ox, oy);
      g.fillRect(x - r, y - r, r * 2, r * 2);
      g.restore();
    }
  }
  // 골재 반점
  for (let i = 0; i < 16000; i++) {
    const v = 120 + Math.random() * 100;
    g.fillStyle = `rgba(${v},${v - 3},${v - 8},${0.08 + Math.random() * 0.12})`;
    g.fillRect(Math.random() * N, Math.random() * N, 1 + Math.random() * 1.6, 1 + Math.random() * 1.6);
  }
  // 물때 (세로 줄)
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * N;
    const w = 2 + Math.random() * 9;
    const y0 = Math.floor(Math.random() * 5) * 1.6 * px;
    const gr = g.createLinearGradient(0, y0, 0, y0 + 60 + Math.random() * 180);
    gr.addColorStop(0, 'rgba(70,66,58,0.22)');
    gr.addColorStop(1, 'rgba(70,66,58,0)');
    g.fillStyle = gr;
    g.fillRect(x, y0, w, 240);
  }
  // 거푸집 패널 줄눈 + 폼타이
  g.strokeStyle = 'rgba(70,66,60,0.35)';
  g.lineWidth = 1.2;
  for (let y = 0; y <= N; y += 1.6 * px) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(N, y);
    g.stroke();
  }
  g.strokeStyle = 'rgba(70,66,60,0.16)';
  const colStep = N / Math.round(N / (2.4 * px)); // 타일링이 맞도록 약 2.4m 간격
  for (let x = 0; x <= N; x += colStep) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, N);
    g.stroke();
  }
  g.fillStyle = 'rgba(55,52,48,0.45)';
  for (let y = 0.4 * px; y < N; y += 0.8 * px) for (let x = N / 16; x < N; x += N / 8) g.fillRect(x, y, 2, 2);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;

  // 거칠기: 얼룩·줄눈이 조금 더 거칠게
  const r = document.createElement('canvas');
  r.width = r.height = 128;
  const rg = r.getContext('2d')!;
  rg.fillStyle = '#d8d8d8';
  rg.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 3000; i++) {
    const v = 170 + Math.random() * 85;
    rg.fillStyle = `rgb(${v},${v},${v})`;
    rg.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
  }
  const rough = new THREE.CanvasTexture(r);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  return { map, rough };
}

/** BoxGeometry UV를 면 크기(m) / CONCRETE_TILE 로 맞춘다 (질감이 늘어나지 않도록) */
export function worldBoxUV(g: THREE.BoxGeometry, w: number, h: number, d: number) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const n = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i));
    const ay = Math.abs(n.getY(i));
    const [su, sv] = ax > 0.5 ? [d, h] : ay > 0.5 ? [w, d] : [w, h];
    uv.setXY(i, (uv.getX(i) * su) / CONCRETE_TILE, (uv.getY(i) * sv) / CONCRETE_TILE);
  }
  uv.needsUpdate = true;
}

/** 압출 형상처럼 UV가 m 단위인 지오메트리를 질감 크기에 맞춘다 */
export function scaleUV(g: THREE.BufferGeometry, s = 1 / CONCRETE_TILE) {
  const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * s, uv.getY(i) * s);
  uv.needsUpdate = true;
}
