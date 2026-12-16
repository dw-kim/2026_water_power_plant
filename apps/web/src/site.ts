/**
 * 현재 사이트(댐) 상태
 *  - 첫 화면은 전국 지도(사이트 미선택). 댐을 고르면 setSite()로 현재 사이트가 바뀐다.
 *  - PLANT / PLANT_TAGS / UNIT_TAGS / SITE_ID 는 ES 모듈 라이브 바인딩이므로
 *    가져다 쓰는 쪽은 사용 시점의 현재 사이트 값을 읽는다 (모듈 최상위에서 값 복사 금지).
 *  - 주소: ?site=chungju|soyang|paldang (선택 댐), #plant (발전소 내부)
 */
import { DEFAULT_SITE, SITES, SITE_IDS, buildTags, isSiteId, type PlantSnapshot, type PlantTags, type SiteId } from '@hydro/shared';

/** 사이트별 태그 (경보 임계값) */
export const TAGS = Object.fromEntries(SITE_IDS.map((id) => [id, buildTags(SITES[id])])) as Record<SiteId, PlantTags>;

/** 주소에서 읽은 초기 선택 댐 (없으면 전국 지도) */
const param = new URLSearchParams(location.search).get('site');
export const INITIAL_SITE: SiteId | null = isSiteId(param) ? param : null;

export let SITE_ID: SiteId = INITIAL_SITE ?? DEFAULT_SITE;
export let PLANT = SITES[SITE_ID];
export let PLANT_TAGS = TAGS[SITE_ID].plant;
export let UNIT_TAGS = TAGS[SITE_ID].unit;
export let UNIT_TAG_MAP = TAGS[SITE_ID].unitMap;

export function setSite(id: SiteId) {
  SITE_ID = id;
  PLANT = SITES[id];
  PLANT_TAGS = TAGS[id].plant;
  UNIT_TAGS = TAGS[id].unit;
  UNIT_TAG_MAP = TAGS[id].unitMap;
}

/** 스냅샷이 속한 사이트의 호기 태그 */
export function unitTagsOf(snap: PlantSnapshot | null | undefined) {
  return TAGS[snap?.site ?? SITE_ID].unit;
}
