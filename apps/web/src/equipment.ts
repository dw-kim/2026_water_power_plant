/**
 * Blender 로 만든 설비 GLB 로더 (tools/blender/*.py → public/models/*.glb)
 *
 * GLB 하나에 설비 여러 개가 최상위 노드로 들어 있다. 이름으로 꺼내 clone 해서 쓴다 (지오메트리·재질 공유).
 * 노드 extras(userData)
 *   cut: 절단 단면색 — 발전소 내부 컷어웨이에서 이 메쉬만 절단 재질로 바꾼다
 * 로딩에 실패하면 null 을 돌려주고, 호출한 쪽은 절차 모델을 그대로 쓴다.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export type EquipmentLibrary = Map<string, THREE.Object3D>;

const cache = new Map<string, Promise<EquipmentLibrary | null>>();

export function loadEquipment(file: string): Promise<EquipmentLibrary | null> {
  let p = cache.get(file);
  if (!p) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    p = loader
      .loadAsync(`${import.meta.env.BASE_URL}models/${file}`)
      .then((gltf) => {
        const lib: EquipmentLibrary = new Map();
        for (const node of gltf.scene.children) {
          node.position.set(0, 0, 0);
          node.traverse((o) => {
            const m = o as THREE.Mesh;
            if (!m.isMesh) return;
            m.castShadow = true;
            m.receiveShadow = true;
            const mat = m.material as THREE.MeshStandardMaterial;
            for (const t of [mat.map, mat.normalMap, mat.roughnessMap]) if (t) t.anisotropy = 8;
          });
          lib.set(node.name, node);
        }
        return lib;
      })
      .catch((e) => {
        console.warn(`[equipment] ${file} 로딩 실패 — 절차 모델로 표시합니다`, e);
        return null;
      });
    cache.set(file, p);
  }
  return p;
}

/** 형상은 숨기되 오브젝트(애니메이션·클릭 판정)는 남길 때 쓰는 재질 */
export const HIDDEN = new THREE.MeshBasicMaterial({ visible: false });

let skyEnv: THREE.Texture | null = null;
/** 야외 반사용 등장방형 하늘 그라데이션 (지도 씬은 환경맵이 없어 금속이 검게 보인다).
 *  PMREM 렌더 타깃이 아니라 일반 텍스처라 댐마다 다른 렌더러에서도 그대로 쓸 수 있다 */
function outdoorEnvMap(): THREE.Texture {
  if (skyEnv) return skyEnv;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, '#6f9fd8');
  grad.addColorStop(0.42, '#c9dcef');
  grad.addColorStop(0.5, '#eef2f4');
  grad.addColorStop(0.53, '#8d8f7c');
  grad.addColorStop(1, '#4a4a3c');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 128);
  const t = new THREE.CanvasTexture(c);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return (skyEnv = t);
}

/** 지도(야외) 씬용: 라이브러리 재질에 하늘 반사맵을 넣는다 (한 번만) */
export function useOutdoorReflections(lib: EquipmentLibrary) {
  const env = outdoorEnvMap();
  for (const node of lib.values())
    node.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (m?.isMeshStandardMaterial && !m.envMap) {
        m.envMap = env;
        m.envMapIntensity = 0.9;
      }
    });
}

/** 설비 하나를 복제 (지오메트리·재질 공유). 없으면 null */
export function instantiate(lib: EquipmentLibrary, name: string): THREE.Object3D | null {
  const src = lib.get(name);
  return src ? src.clone(true) : null;
}

/** parent 의 from 번째 이후 자식들을 새 그룹(슬롯)으로 옮긴다. keep(c) 가 참인 자식은 그대로 둔다 (수문·크레인 등 따로 움직이는 것).
 *  나중에 replaceChildren(slot, GLB) 로 통째로 바꾸기 위한 자리 */
export function collectSlot(parent: THREE.Object3D, from: number, name: string, keep: (c: THREE.Object3D) => boolean = () => false): THREE.Group {
  const slot = new THREE.Group();
  slot.name = name;
  for (const c of parent.children.slice(from)) if (!keep(c)) slot.add(c);
  parent.add(slot);
  return slot;
}

/** slot 의 기존 자식(절차 모델)을 지우고 obj 로 바꾼다. slot.userData 를 하위에 물려준다 (클릭 판정용 unit 번호 등) */
export function replaceChildren(slot: THREE.Object3D, obj: THREE.Object3D) {
  for (const c of [...slot.children]) {
    slot.remove(c);
    c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
  }
  const inherit = { ...slot.userData };
  delete inherit.base;
  obj.traverse((o) => Object.assign(o.userData, inherit, o.userData));
  slot.add(obj);
}
