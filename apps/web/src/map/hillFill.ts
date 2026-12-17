/**
 * 지도 모델 주변 산비탈 채움: 댐·여수로·광장 같은 구조물 사이로 위성사진(평면)이 비쳐 보이는 곳을
 * 숲이 덮인 3D 산비탈로 채운다.
 *
 * 지형 높이는 "제약 + 경사 전파"로 만든다.
 *  - 제약(level): 구조물 바닥·사면, 광장, 하천 바닥처럼 높이가 정해진 칸 (나머지는 Infinity)
 *  - 제약이 없는 칸은 가장 가까운 제약에서 비탈 기울기(slope)만큼 솟는다: G(p) = min(level(q) + slope · |p − q|)
 *    (8방향 챔퍼 거리 전파, 정·역 두 번씩). 자연 산 높이(natural)가 상한이다.
 *  - 그래서 댐 마루 끝·여수로 도류벽·조압수조 받침에 산이 자연스럽게 붙고, 하천·광장 쪽으로는 비탈이 내려간다.
 * 바닥(floor) 근처(하천·광장 아래)와 외곽(fade)은 투명하게 사라져 위성사진의 실제 지형으로 이어진다.
 */
import * as THREE from 'three';
import { canopyTexture, fbm } from '../plant/environment';

export interface HillOptions {
  /** 격자 범위 (로컬 u, w) 와 칸 크기 (m) */
  u0: number;
  u1: number;
  w0: number;
  w1: number;
  cell: number;
  /** 제약 높이 (구조물·광장·하천 바닥). 제약이 없으면 Infinity */
  level: (u: number, w: number) => number;
  /** 제약이 없을 때의 자연 산 높이 (상한) */
  natural: (u: number, w: number) => number;
  /** 비탈 기울기 (수직/수평) */
  slope: (u: number, w: number) => number;
  /** 외곽 페이드 (1: 불투명 ~ 0: 위성사진) */
  fade: (u: number, w: number) => number;
  /** 하천·광장 바닥 높이: 이 근처 지형은 투명 (수면·광장이 덮는다) */
  floor: number;
  /** 나무 밀도 (그루/m²) */
  treeDensity?: number;
  /** 잔 기복 노이즈 세기 (1 = 기본). natural 이 실제 지형(DEM)이면 작게 줘서 지도 지형에서 뜨지 않게 한다 */
  relief?: number;
}

const FOREST = [new THREE.Color(0x2c3f27), new THREE.Color(0x3a5030), new THREE.Color(0x4a5f37)];
const ROCK = new THREE.Color(0x8b8577);
const CUT = new THREE.Color(0xb9b4a6); // 절토면 (밝은 비탈)
const BANK = new THREE.Color(0x77705f);

export function buildHillFill(o: HillOptions): THREE.Group {
  const nu = Math.round((o.u1 - o.u0) / o.cell) + 1;
  const nw = Math.round((o.w1 - o.w0) / o.cell) + 1;
  const N = nu * nw;
  const U = (i: number) => o.u0 + i * o.cell;
  const W = (j: number) => o.w0 + j * o.cell;
  const G = new Float32Array(N);
  const dist = new Float32Array(N); // 가장 가까운 제약까지 거리 (나무·노이즈 배치)
  const fixed = new Uint8Array(N);
  const S = new Float32Array(N);
  for (let j = 0; j < nw; j++)
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      const u = U(i);
      const w = W(j);
      const lv = o.level(u, w);
      S[k] = o.slope(u, w);
      if (Number.isFinite(lv)) {
        G[k] = lv;
        fixed[k] = 1;
        dist[k] = 0;
      } else {
        G[k] = o.natural(u, w);
        dist[k] = 1e9;
      }
    }
  // 챔퍼 전파 (min-plus): 정방향(좌상→우하) · 역방향 두 번
  const c = o.cell;
  const cd = c * Math.SQRT2;
  const fwd: [number, number, number][] = [[-1, 0, c], [0, -1, c], [-1, -1, cd], [1, -1, cd]];
  const bwd: [number, number, number][] = [[1, 0, c], [0, 1, c], [1, 1, cd], [-1, 1, cd]];
  const relax = (i: number, j: number, nb: [number, number, number][]) => {
    const k = j * nu + i;
    if (fixed[k]) return;
    for (const [di, dj, d] of nb) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nu || jj >= nw) continue;
      const q = jj * nu + ii;
      const g = G[q] + S[k] * d;
      if (g < G[k]) G[k] = g;
      const dd = dist[q] + d;
      if (dd < dist[k]) dist[k] = dd;
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < nw; j++) for (let i = 0; i < nu; i++) relax(i, j, fwd);
    for (let j = nw - 1; j >= 0; j--) for (let i = nu - 1; i >= 0; i--) relax(i, j, bwd);
  }
  // 잔 기복: 제약에서 멀어질수록 커진다 (구조물에 붙은 면은 그대로)
  for (let j = 0; j < nw; j++)
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      if (fixed[k]) continue;
      const u = U(i);
      const w = W(j);
      const amp = THREE.MathUtils.smoothstep(dist[k], 4, 40) * (o.relief ?? 1);
      G[k] += amp * ((fbm(u / 45 + 3, w / 45 - 1, 4) - 0.5) * 9 + (fbm(u / 12, w / 12, 2) - 0.5) * 2.5);
    }

  // ── 메시: 정점 색(숲·암반·절토면·물가) + 알파(바닥·외곽 페이드) ──
  const pos = new Float32Array(N * 3);
  const uv = new Float32Array(N * 2);
  const col = new Float32Array(N * 4);
  for (let j = 0; j < nw; j++)
    for (let i = 0; i < nu; i++) {
      const k = j * nu + i;
      pos.set([U(i), G[k], W(j)], k * 3);
      uv.set([U(i) / 40, W(j) / 40], k * 2);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const alpha = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const u = pos[k * 3];
    const w = pos[k * 3 + 2];
    alpha[k] = o.fade(u, w) * THREE.MathUtils.smoothstep(G[k], o.floor + 0.5, o.floor + 7);
  }
  const idx: number[] = [];
  for (let j = 0; j < nw - 1; j++)
    for (let i = 0; i < nu - 1; i++) {
      const a = j * nu + i;
      const b = a + 1;
      const d = a + nu;
      const e = d + 1;
      if (alpha[a] + alpha[b] + alpha[d] + alpha[e] < 0.01) continue;
      idx.push(a, d, b, b, d, e);
    }
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  const cc = new THREE.Color();
  for (let k = 0; k < N; k++) {
    const u = pos[k * 3];
    const w = pos[k * 3 + 2];
    const steep = 1 - nrm.getY(k); // 0 평지 ~ 1 수직
    const n = fbm(u / 60, w / 60, 4);
    cc.copy(FOREST[0]).lerp(FOREST[1], n).lerp(FOREST[2], Math.max(0, fbm(u / 18 + 5, w / 18, 3) - 0.5) * 1.6);
    cc.lerp(ROCK, THREE.MathUtils.smoothstep(steep, 0.42, 0.62) * 0.8);
    // 구조물에 바로 붙은 비탈은 공사 때 깎은 밝은 절토면
    cc.lerp(CUT, (1 - THREE.MathUtils.smoothstep(dist[k], 3, 16)) * THREE.MathUtils.smoothstep(steep, 0.2, 0.45) * 0.7);
    cc.lerp(BANK, 1 - THREE.MathUtils.smoothstep(G[k], o.floor + 2, o.floor + 9));
    col.set([cc.r, cc.g, cc.b, alpha[k]], k * 4);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  const tex = canopyTexture();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: tex, roughness: 0.97, transparent: true, depthWrite: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.userData.noPick = true;
  const group = new THREE.Group();
  group.add(mesh);

  // ── 나무: 구조물에서 떨어진 완만한 숲 비탈에 낮은 다면체 수관 ──
  const density = o.treeDensity ?? 1 / 36;
  const trees: THREE.Matrix4[] = [];
  const tcol: THREE.Color[] = [];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const per = density * c * c;
  const q = new THREE.Quaternion();
  for (let j = 0; j < nw - 1; j++)
    for (let i = 0; i < nu - 1; i++) {
      const k = j * nu + i;
      // 반투명 페이드 띠(위성사진이 비치는 곳)에는 심지 않는다: 땅이 흐려지는데 나무만 진하게 남으면 공중에 떠 보인다
      if (dist[k] < 7 || Math.min(alpha[k], alpha[k + 1], alpha[k + nu], alpha[k + nu + 1]) < 0.98 || nrm.getY(k) < 0.62) continue;
      if (G[k] < o.floor + 8) continue;
      let m = per;
      while (rnd() < m) {
        m -= 1;
        const fu = rnd();
        const fw = rnd();
        const u = U(i) + fu * c;
        const w = W(j) + fw * c;
        // 칸 안 양선형 보간 높이
        const h = THREE.MathUtils.lerp(THREE.MathUtils.lerp(G[k], G[k + 1], fu), THREE.MathUtils.lerp(G[k + nu], G[k + nu + 1], fu), fw);
        const r = 2.1 + rnd() * 2.1;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * Math.PI * 2);
        trees.push(new THREE.Matrix4().compose(new THREE.Vector3(u, h + r * 0.75, w), q, new THREE.Vector3(r, r * (0.8 + rnd() * 0.3), r)));
        const v = rnd();
        tcol.push(new THREE.Color().copy(FOREST[0]).lerp(FOREST[2], v * 0.9).multiplyScalar(0.85 + rnd() * 0.3));
      }
    }
  if (trees.length) {
    const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 1 }), trees.length);
    trees.forEach((t, n) => {
      inst.setMatrixAt(n, t);
      inst.setColorAt(n, tcol[n]);
    });
    inst.userData.noPick = true;
    group.add(inst);
  }
  return group;
}
