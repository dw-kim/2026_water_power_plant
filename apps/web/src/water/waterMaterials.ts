/**
 * 물 표현용 GLSL 셰이더 머티리얼 (지도 레이어 · 발전소 씬 공용)
 *
 *  - createWaterMaterial : 수면/여수로/감세지/방수로. 흐름 방향으로 이동하는 fbm 노이즈로
 *                          잔물결·반사광·거품을 만들고, 거품 발생원(유출구)을 최대 4개까지 지정
 *  - createPipeFlowMaterial : 관로(수압관·흡출관·스파이럴) 내부를 흐르는 물줄기. 튜브 UV.x(길이 방향) 스크롤
 *  - softSprite : 물보라/기포 파티클용 부드러운 원형 텍스처
 */
import * as THREE from 'three';

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return v;
}
`;

export interface WaterOptions {
  /** 평면 크기 (m) — UV를 미터 좌표로 환산 */
  size: [number, number];
  /** UV 공간 흐름 방향 (정규화 전) */
  flowDir?: [number, number];
  speed?: number;
  /** 노이즈 늘림 (흐름 방향 줄무늬) */
  stretch?: [number, number];
  deep?: THREE.ColorRepresentation;
  shallow?: THREE.ColorRepresentation;
  foamColor?: THREE.ColorRepresentation;
  foam?: number;
  opacity?: number;
  /** 지도 커스텀 레이어처럼 카메라 위치를 알 수 없을 때 고정 시선 사용 */
  fixedView?: boolean;
  /** 정점 파동 높이 (m) */
  waveHeight?: number;
  /** 가장자리 투명 페이드 폭 (m, [u, v]) — 지형과 자연스럽게 섞이도록 */
  edgeFade?: [number, number];
  /** 페이드를 적용할 변 [u=0, u=끝, v=0, v=끝] (1=적용, 0=미적용). 기본 모두 적용 */
  edgeSides?: [number, number, number, number];
}

export type WaterMaterial = THREE.ShaderMaterial & {
  uniforms: {
    uTime: { value: number };
    uSpeed: { value: number };
    uFoam: { value: number };
    uOpacity: { value: number };
    uSources: { value: THREE.Vector4[] };
    uWave: { value: number };
  };
};

export function createWaterMaterial(o: WaterOptions): WaterMaterial {
  const dir = new THREE.Vector2(...(o.flowDir ?? [0, 1])).normalize();
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: new THREE.Vector2(...o.size) },
      uFlowDir: { value: dir },
      uSpeed: { value: o.speed ?? 1 },
      uStretch: { value: new THREE.Vector2(...(o.stretch ?? [1, 1])) },
      uDeep: { value: new THREE.Color(o.deep ?? 0x0e4a6e) },
      uShallow: { value: new THREE.Color(o.shallow ?? 0x2f86b8) },
      uFoamColor: { value: new THREE.Color(o.foamColor ?? 0xf2fbff) },
      uFoam: { value: o.foam ?? 0 },
      uOpacity: { value: o.opacity ?? 0.85 },
      uFixedView: { value: o.fixedView ? 1 : 0 },
      uWave: { value: o.waveHeight ?? 0 },
      uEdge: { value: new THREE.Vector2(...(o.edgeFade ?? [0, 0])) },
      uEdgeSides: { value: new THREE.Vector4(...(o.edgeSides ?? [1, 1, 1, 1])) },
      uSources: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 1)) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWave;
      uniform vec2 uSize;
      uniform vec2 uFlowDir;
      uniform float uSpeed;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE}
      void main() {
        vUv = uv;
        vec3 p = position;
        if (uWave > 0.0) {
          vec2 q = uv * uSize;
          vec2 f = uFlowDir * uTime * uSpeed;
          float h = sin(q.x * 0.21 + uTime * 1.1 - f.x * 0.2) * 0.5 + sin(q.y * 0.17 - uTime * 0.8 - f.y * 0.2) * 0.5;
          h += (noise(q * 0.12 - f * 0.12) - 0.5) * 1.2;
          p += normal * h * uWave;
        }
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uSize;
      uniform vec2 uFlowDir;
      uniform float uSpeed;
      uniform vec2 uStretch;
      uniform vec3 uDeep;
      uniform vec3 uShallow;
      uniform vec3 uFoamColor;
      uniform float uFoam;
      uniform float uOpacity;
      uniform float uFixedView;
      uniform vec4 uSources[4];
      uniform vec2 uEdge;
      uniform vec4 uEdgeSides;
      varying vec2 vUv;
      varying vec3 vWorld;
      ${NOISE}

      float height(vec2 q, vec2 f) {
        return fbm(q * 0.09 * uStretch - f * 0.09 * uStretch) * 0.65 + fbm(q * 0.27 * uStretch + vec2(13.0, 7.0) - f * 0.33 * uStretch) * 0.35;
      }

      void main() {
        vec2 q = vUv * uSize;
        vec2 f = uFlowDir * uTime * uSpeed;

        // 잔물결 법선 (유한차분)
        float h0 = height(q, f);
        float hx = height(q + vec2(0.6, 0.0), f);
        float hy = height(q + vec2(0.0, 0.6), f);
        vec3 n = normalize(vec3((h0 - hx) * 6.0, 1.0, (h0 - hy) * 6.0));

        vec3 V = uFixedView > 0.5 ? normalize(vec3(0.25, 1.0, 0.45)) : normalize(cameraPosition - vWorld);
        vec3 L = normalize(vec3(0.45, 0.8, 0.35));
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        vec3 col = mix(uDeep, uShallow, 0.35 + 0.45 * h0);
        col = mix(col, vec3(0.72, 0.84, 0.95), fres * 0.55);
        float spec = pow(max(dot(reflect(-L, n), V), 0.0), 48.0);
        col += vec3(1.0, 0.97, 0.9) * spec * 0.8;

        // 흐름 거품 + 유출구 거품
        float churn = fbm(q * 0.33 * uStretch - f * 0.45 * uStretch + vec2(3.1, 1.7));
        float foam = smoothstep(0.62 - 0.35 * uFoam, 0.95, churn) * uFoam;
        for (int i = 0; i < 4; i++) {
          vec4 s = uSources[i];
          if (s.z <= 0.0) continue;
          vec2 d = q - s.xy;
          float along = dot(d, uFlowDir);
          float side = length(d - uFlowDir * along);
          float reach = s.w * (1.0 + max(along, 0.0) / (s.w * 1.5));
          float plume = smoothstep(reach, 0.0, side) * smoothstep(s.w * 4.0, 0.0, abs(along) + max(-along, 0.0) * 3.0);
          float boil = fbm(q * 0.5 - f * 0.6 + float(i) * 7.3);
          foam += s.z * plume * smoothstep(0.25, 0.75, boil + plume * 0.4);
        }
        foam = clamp(foam, 0.0, 1.0);
        col = mix(col, uFoamColor, foam);
        float alpha = clamp(uOpacity + foam * 0.35 + fres * 0.1, 0.0, 1.0);
        if (uEdge.x > 0.0) {
          // 가장자리를 노이즈로 흔들어 직선 경계가 보이지 않게 한다
          float jag = (noise(q * 0.08) - 0.5) * uEdge.x;
          float ex = max(uEdge.x, 0.001);
          float ey = max(uEdge.y, 0.001);
          alpha *= mix(1.0, smoothstep(0.0, ex, q.x + jag), uEdgeSides.x);
          alpha *= mix(1.0, smoothstep(0.0, ex, uSize.x - q.x + jag), uEdgeSides.y);
          alpha *= mix(1.0, smoothstep(0.0, ey, q.y + jag), uEdgeSides.z);
          alpha *= mix(1.0, smoothstep(0.0, ey, uSize.y - q.y + jag), uEdgeSides.w);
        }
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  return mat as WaterMaterial;
}

export type PipeFlowMaterial = THREE.ShaderMaterial & {
  uniforms: { uTime: { value: number }; uSpeed: { value: number }; uOpacity: { value: number }; uLength: { value: number } };
};

/** 관로 내부 물줄기 (튜브/토러스 UV.x = 길이 방향) */
export function createPipeFlowMaterial(length: number, color: THREE.ColorRepresentation = 0x5ec8f2): PipeFlowMaterial {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uSpeed: { value: 0 },
      uOpacity: { value: 0 },
      uLength: { value: length },
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWorld;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSpeed;
      uniform float uOpacity;
      uniform float uLength;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWorld;
      ${NOISE}
      void main() {
        float x = vUv.x * uLength - uTime * uSpeed;
        float a = vUv.y * 6.2831;
        vec2 c = vec2(cos(a), sin(a)) * 2.0;
        float s1 = noise(vec2(x * 0.22, 0.0) + c);
        float s2 = noise(vec2(x * 0.8, 3.0) + c * 2.5);
        float streak = smoothstep(0.42, 0.92, s1 * 0.6 + s2 * 0.4);
        float pulse = 0.5 + 0.5 * sin(x * 0.35);
        vec3 V = normalize(cameraPosition - vWorld);
        float rim = pow(1.0 - abs(dot(normalize(vN), V)), 2.0);
        vec3 col = mix(uColor * 0.65, vec3(0.88, 0.97, 1.0), streak * 0.85);
        col += rim * 0.25;
        float alpha = uOpacity * (0.28 + 0.5 * streak + 0.12 * pulse + 0.25 * rim);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  return mat as PipeFlowMaterial;
}

let sprite: THREE.Texture | null = null;
/** 물보라·기포용 원형 스프라이트 */
export function softSprite(): THREE.Texture {
  if (sprite) return sprite;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.65)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprite = new THREE.CanvasTexture(c);
  return sprite;
}

/** 지속적으로 분출·소멸하는 물보라 파티클 */
export class SprayEmitter {
  points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private col: Float32Array;
  intensity = 0;

  constructor(
    private count: number,
    private spawn: (out: THREE.Vector3) => void,
    private launch: (out: THREE.Vector3) => void,
    opts: { size: number; attenuate: boolean; color?: THREE.ColorRepresentation; lifetime?: number; gravity?: number },
  ) {
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.col = new Float32Array(count * 3);
    this.lifetime = opts.lifetime ?? 2.5;
    this.gravity = opts.gravity ?? 6;
    for (let i = 0; i < count; i++) this.life[i] = Math.random() * this.lifetime;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        size: opts.size,
        sizeAttenuation: opts.attenuate,
        map: softSprite(),
        transparent: true,
        depthWrite: false,
        vertexColors: true,
        blending: THREE.AdditiveBlending,
        color: opts.color ?? 0xffffff,
        opacity: 0.9,
      }),
    );
    this.points.frustumCulled = false;
  }
  private lifetime: number;
  private gravity: number;

  update(dt: number) {
    const v = new THREE.Vector3();
    const active = Math.floor(this.count * Math.min(1, this.intensity));
    for (let i = 0; i < this.count; i++) {
      this.life[i] += dt;
      if (this.life[i] > this.lifetime) {
        this.life[i] = 0;
        this.spawn(v);
        this.pos.set([v.x, v.y, v.z], i * 3);
        this.launch(v);
        this.vel.set([v.x, v.y, v.z], i * 3);
      }
      const k = i * 3;
      this.vel[k + 1] -= this.gravity * dt;
      this.vel[k] *= 1 - 0.4 * dt;
      this.vel[k + 2] *= 1 - 0.4 * dt;
      this.pos[k] += this.vel[k] * dt;
      this.pos[k + 1] += this.vel[k + 1] * dt;
      this.pos[k + 2] += this.vel[k + 2] * dt;
      const t = this.life[i] / this.lifetime;
      // 수명에 따라 흐려짐 (정점 색으로 페이드, 비활성 입자는 검정 = 투명에 가깝게)
      const a = i < active ? Math.sin(Math.PI * Math.min(1, t * 1.2)) * 0.95 : 0;
      this.col[k] = this.col[k + 1] = this.col[k + 2] = a;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
