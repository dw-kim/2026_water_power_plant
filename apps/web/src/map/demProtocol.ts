/**
 * 지형(DEM) 타일 스파이크 제거 프로토콜 `dem://`
 *
 * AWS Terrain Tiles(terrarium)의 z12·z14·z15 타일에는 저수지·하천 주변에 수천 m 아래로 꺼지는
 * 오류 픽셀이 수천 개 있다(충주 z14 최저 −11,576m). 그대로 쓰면 확대할 때 지형이 바늘처럼 꺼진 벽으로 그려지고
 * 위성사진이 세로로 늘어나 "유리 깨진" 줄무늬가 생긴다.
 * 타일을 받아 고도로 풀고, 주변 5×5 중앙값과 크게 다른 픽셀(또는 해수면 −50m 미만)을 중앙값으로 바꾼 뒤 다시 인코딩한다.
 */
import maplibregl from 'maplibre-gl';

const SIZE = 256;
const MAX_JUMP = 30; // m: 주변 중앙값과 이 이상 다르면 오류로 본다
const MIN_EL = -50; // m: 국내 육상·호수에서 나올 수 없는 고도

const decode = (d: Uint8ClampedArray, k: number) => d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768;

function despike(img: ImageData) {
  const d = img.data;
  const n = img.width;
  const h = img.height;
  const el = new Float32Array(n * h);
  for (let i = 0; i < n * h; i++) el[i] = decode(d, i * 4);
  const win = new Float32Array(25);
  const at = (src: Float32Array, x: number, y: number) => src[Math.min(h - 1, Math.max(0, y)) * n + Math.min(n - 1, Math.max(0, x))];
  // 2회 반복: 뭉친 오류 픽셀은 첫 회에 바깥부터 깎이고 둘째 회에 마저 정리된다
  // 속도: 상하좌우 이웃과 MAX_JUMP 이상 차이 나거나 MIN_EL 미만인 "의심" 픽셀만 5×5 중앙값을 계산한다
  // (정상 지형 픽셀은 이웃과 매끄럽게 이어져 대부분 건너뛴다 → 타일당 수십 배 빠름)
  for (let pass = 0; pass < 2; pass++) {
    const src = el.slice();
    let fixed = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const v = src[i];
        if (
          v >= MIN_EL &&
          Math.abs(v - at(src, x - 1, y)) <= MAX_JUMP &&
          Math.abs(v - at(src, x + 1, y)) <= MAX_JUMP &&
          Math.abs(v - at(src, x, y - 1)) <= MAX_JUMP &&
          Math.abs(v - at(src, x, y + 1)) <= MAX_JUMP
        )
          continue;
        let k = 0;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const w = at(src, x + dx, y + dy);
            if (w >= MIN_EL) win[k++] = w;
          }
        if (!k) {
          el[i] = Math.max(v, 0);
          continue;
        }
        const med = win.subarray(0, k).sort()[k >> 1];
        if (v < MIN_EL || Math.abs(v - med) > MAX_JUMP) {
          el[i] = med;
          fixed++;
        }
      }
    if (!fixed) break;
  }
  for (let i = 0; i < n * h; i++) {
    const v = Math.round((el[i] + 32768) * 256);
    d[i * 4] = (v >> 16) & 255;
    d[i * 4 + 1] = (v >> 8) & 255;
    d[i * 4 + 2] = v & 255;
    d[i * 4 + 3] = 255;
  }
}

let registered = false;
export function registerDemProtocol() {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol('dem', async (params, abort) => {
    const res = await fetch(params.url.replace(/^dem:\/\//, 'https://'), { signal: abort.signal });
    if (!res.ok) throw new Error(`DEM ${res.status}`);
    const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(SIZE, SIZE);
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    bmp.close();
    const img = g.getImageData(0, 0, SIZE, SIZE);
    despike(img);
    g.putImageData(img, 0, 0);
    const out = await c.convertToBlob({ type: 'image/png' });
    return { data: await out.arrayBuffer() };
  });
}
