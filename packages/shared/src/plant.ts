/**
 * 댐·발전소 제원 (사이트별)
 *
 * - 댐/저수지 제원은 K-water 공개 자료 기준입니다.
 * - 정격낙차·정격유량·정격회전수·발전기 전압·여수로 세부값 등은 공개 자료가 부족하여
 *   용량/낙차로부터 역산한 "추정치"입니다. 실제 설비 데이터시트로 교체하세요.
 * - 지리 좌표: OpenStreetMap (© OpenStreetMap contributors, ODbL)
 */
export type SiteId = 'chungju' | 'soyang' | 'paldang';

type LngLat = [number, number];

export interface PlantConfig {
  id: SiteId;
  /** 짧은 이름 (예: 충주댐) */
  short: string;
  name: string;
  nameEn: string;
  operator: string;
  /** 하류 하천 */
  river: string;

  dam: {
    /** 지도·단면 모델 형식 (barrage: 수문이 댐 대부분을 차지하는 저낙차 보, 발전소가 댐 몸체 안에 있다) */
    kind: 'gravity' | 'rockfill' | 'barrage';
    type: string;
    height: number; // m
    length: number; // m
    crestEL: number; // EL.m
    baseEL: number; // EL.m (기초 표고)
    crestWidth: number; // m
    upstreamSlope: number; // 상류면 경사 (수평:수직)
    downstreamSlope: number; // 하류면 경사 (수평:수직)
  };

  reservoir: {
    name: string;
    floodWL: number; // 계획홍수위 EL.m
    normalWL: number; // 상시만수위 EL.m
    lowWL: number; // 저수위 EL.m
    totalStorage: number; // 억 m³
    effectiveStorage: number; // 억 m³
    area: number; // 만수면적 m²
  };

  spillway: {
    gates: number;
    gateWidth: number; // m
    crestEL: number; // 월류부 마루 표고 EL.m
    capacity: number; // 최대 방류능력 m³/s
  };

  tailwater: {
    baseEL: number; // 방수로 기준 수위 EL.m
    /** 하류 수위 상승 계수 (m per m³/s): 발전 방류, 여수로 방류 */
    riseTurbine: number;
    riseSpill: number;
  };

  unit: {
    count: number;
    capacity: number; // MW
    turbine: string;
    /** 러너 형식 (기본 프란시스) */
    runner?: 'francis' | 'kaplan';
    ratedHead: number; // m
    maxFlow: number; // m³/s, 가이드베인 100% · 정격낙차 기준
    ratedSpeed: number; // rpm
    poles: number;
    genVoltage: number; // kV
    ratedMVA: number;
    centerlineEL: number; // 수차 중심 표고
    noLoadGV: number; // 무부하 가이드베인 개도 %
    headLossK: number; // 손실수두 계수 h = kQ²
  };

  totalCapacity: number; // MW
  annualGeneration: number; // GWh/년
  /** 주변압기 승압 */
  stepUp: string;

  /** 시뮬레이터 초기값·외란 */
  sim: {
    initialUpstream: number; // EL.m
    inflowMean: number; // m³/s
    inflowAmp: number; // m³/s
    initialDispatch: number; // MW
    initialRunning: number; // 기동 상태로 시작하는 호기 수
    baseEnergy: number[]; // 호기별 금일 누적 발전량 초기값 MWh
    initialSpill?: number; // 여수로 수문 초기 개도 % (기본 15)
  };

  /** 발전소 내부 단면 씬: y = 표고 − datumEL (방수로 수면이 y≈16에 오도록) */
  scene: { datumEL: number };

  geo: {
    /** 댐 축 양 끝점 [lng, lat] */
    axis: LngLat[];
    /** 댐 폴리곤 */
    damPolygon: LngLat[];
    /** 발전소 부지 폴리곤 */
    powerhousePolygon: LngLat[];
    reservoirLabel: LngLat;
  };
}

/** 충주댐: 콘크리트 중력식, 수직축 프란시스 100MW × 4기 */
const CHUNGJU: PlantConfig = {
  id: 'chungju',
  short: '충주댐',
  name: '충주댐 수력발전소',
  nameEn: 'Chungju Hydro Power Plant',
  operator: 'K-water 한국수자원공사',
  river: '남한강',

  dam: {
    kind: 'gravity',
    type: '콘크리트 중력식',
    height: 97.5,
    length: 447,
    crestEL: 147.5,
    baseEL: 50, // 추정
    crestWidth: 10, // 추정
    upstreamSlope: 0,
    downstreamSlope: 0.8,
  },

  reservoir: {
    name: '충주호',
    floodWL: 145,
    normalWL: 141,
    lowWL: 110,
    totalStorage: 27.5,
    effectiveStorage: 17.89,
    area: 97e6,
  },

  spillway: {
    gates: 6, // 사진 기준
    gateWidth: 14, // 추정
    crestEL: 125, // 추정
    capacity: 16200, // 추정
  },

  tailwater: { baseEL: 65, riseTurbine: 0.0028, riseSpill: 0.0009 }, // 조정지댐 상류 (추정)

  unit: {
    count: 4,
    capacity: 100,
    turbine: '수직축 프란시스',
    ratedHead: 72, // 추정
    maxFlow: 175, // 추정
    ratedSpeed: 128.6, // 60Hz, 56극 추정
    poles: 56,
    genVoltage: 13.8, // 추정
    ratedMVA: 111,
    centerlineEL: 58, // 추정
    noLoadGV: 9,
    headLossK: 5.9e-5,
  },

  totalCapacity: 400,
  annualGeneration: 844,
  stepUp: '13.8kV → 154kV',

  sim: {
    initialUpstream: 136.4,
    inflowMean: 320,
    inflowAmp: 90,
    initialDispatch: 300,
    initialRunning: 3,
    baseEnergy: [742.3, 718.9, 655.1, 210.4],
  },

  scene: { datumEL: 50 },

  geo: {
    // way 200227245 (충주댐), way 640393478 (충주수력발전소)
    axis: [
      [127.99112, 37.00538],
      [127.99455, 37.00745],
    ],
    damPolygon: [
      [127.994644, 37.007383], [127.994459, 37.007481], [127.994356, 37.007504],
      [127.993699, 37.007275], [127.99345, 37.007133], [127.99294, 37.006792],
      [127.992357, 37.006411], [127.99223, 37.006331], [127.992154, 37.006276],
      [127.991994, 37.006164], [127.991671, 37.005947], [127.991183, 37.005579],
      [127.991041, 37.00518], [127.991234, 37.005084], [127.992455, 37.005909],
      [127.992956, 37.006248], [127.994644, 37.007383],
    ],
    powerhousePolygon: [
      [127.992357, 37.006411], [127.991532, 37.007172], [127.992498, 37.007866],
      [127.992619, 37.007949], [127.99345, 37.007133], [127.992357, 37.006411],
    ],
    reservoirLabel: [128.0035, 37.0005],
  },
};

/**
 * 소양강댐: 중앙 차수벽형 사력댐(석괴댐), 수직축 프란시스 100MW × 2기
 *  - 공개 제원: 높이 123m, 길이 530m, 마루 EL.203m, 상시만수위 EL.193.5m,
 *    계획홍수위 EL.198m, 저수위 EL.150m, 총저수량 29억 m³, 200MW
 *  - 소양호는 동쪽, 댐 마루는 호숫가를 따라 북서→남동, 하류는 서남서 (위성지도 기준)
 *  - 댐 축·하류 사면 경사는 OSM 댐 부지 폴리곤(way 583787488, 수면 위 하류 사면)에서 역산
 *  - 발전소는 하류 끝 북쪽(우안), 취수탑 → 도수터널 → 조압수조 → 수압관로 (사진 기준 배치)
 */
const SOYANG: PlantConfig = {
  id: 'soyang',
  short: '소양강댐',
  name: '소양강댐 수력발전소',
  nameEn: 'Soyanggang Hydro Power Plant',
  operator: 'K-water 한국수자원공사',
  river: '소양강',

  dam: {
    kind: 'rockfill',
    type: '중앙 차수벽형 사력댐',
    height: 123,
    length: 530,
    crestEL: 203,
    baseEL: 80,
    crestWidth: 12, // 추정
    upstreamSlope: 2.5, // 수면 아래 (추정)
    downstreamSlope: 2.3, // 소단 포함 평균, OSM 부지 폴리곤에서 역산 (추정)
  },

  reservoir: {
    name: '소양호',
    floodWL: 198,
    normalWL: 193.5,
    lowWL: 150,
    totalStorage: 29,
    effectiveStorage: 19,
    area: 70e6,
  },

  spillway: {
    gates: 5, // 사진 기준
    gateWidth: 10.5, // 추정
    crestEL: 185.5, // 추정
    capacity: 5500, // 추정
  },

  tailwater: { baseEL: 82, riseTurbine: 0.006, riseSpill: 0.0011 }, // 추정

  unit: {
    count: 2,
    capacity: 100,
    turbine: '수직축 프란시스',
    ratedHead: 103, // 추정
    maxFlow: 118, // 추정
    ratedSpeed: 163.6, // 60Hz, 44극 추정
    poles: 44,
    genVoltage: 13.8, // 추정
    ratedMVA: 111,
    centerlineEL: 74, // 추정
    noLoadGV: 8,
    headLossK: 2.2e-4, // 도수터널 포함 (추정)
  },

  totalCapacity: 200,
  annualGeneration: 353,
  stepUp: '13.8kV → 154kV',

  sim: {
    initialUpstream: 187.6,
    inflowMean: 150,
    inflowAmp: 45,
    initialDispatch: 150,
    initialRunning: 2,
    baseEnergy: [688.4, 452.7],
  },

  scene: { datumEL: 67 },

  geo: {
    // way 583787488 (소양강댐), way 884641941 (소양강수력발전소)
    // OSM 부지는 수면 위로 드러난 하류 사면: 북·동 꼭짓점을 잇는 호숫가 변 = 댐 마루(축),
    // 서·남 꼭짓점 쪽 = 하류 끝 (마루에서 약 290m)
    axis: [
      [127.813763, 37.947649],
      [127.816202, 37.944234],
    ],
    damPolygon: [
      [127.813763, 37.947649], [127.813286, 37.94742], [127.812323, 37.947162], [127.811667, 37.945618],
      [127.811468, 37.945446], [127.812442, 37.944141], [127.812497, 37.943795], [127.812541, 37.9437],
      [127.812519, 37.94355], [127.812403, 37.943563], [127.812383, 37.943333], [127.812448, 37.943264],
      [127.812513, 37.943244], [127.813363, 37.94332], [127.813422, 37.943072], [127.813493, 37.942782],
      [127.815051, 37.943195], [127.815918, 37.943191], [127.816001, 37.9432], [127.815923, 37.943546],
      [127.815849, 37.943837], [127.815998, 37.943916], [127.816202, 37.944234], [127.813917, 37.947411],
      [127.813763, 37.947649],
    ],
    powerhousePolygon: [
      [127.811158, 37.944584], [127.811178, 37.944477], [127.810512, 37.944397], [127.810492, 37.944504],
      [127.810452, 37.944711], [127.811176, 37.944798], [127.811216, 37.944591], [127.811158, 37.944584],
    ],
    reservoirLabel: [127.8205, 37.9555],
  },
};

/**
 * 팔당댐: 콘크리트 중력식 보(수문 15문이 댐 대부분), 수직축 카플란 30MW × 4기 (한강 본류, 남한강·북한강 합류 직하류)
 *  - 공개 제원(현장 안내판): 높이 29m, 길이 575m, 계획홍수위 EL.27.0m, 상시만수위 EL.25.5m, 저수위 EL.25.0m,
 *    총저수량 2억 4,400만 m³, 유효저수량 1,800만 m³, 최대방류량 26,000m³/s, 수문 15문(20 × 16.75m, 테인터 게이트), 30MW × 4기
 *  - 하류는 서북서(서울 방향), 상류는 동남동(팔당호). 발전소는 북동쪽(우안, 남양주) 끝에 댐과 한 몸으로 있다
 *  - 댐 축 = OSM 팔당댐 공도교(way 92185480), 부지 = OSM way 200227270
 */
const PALDANG: PlantConfig = {
  id: 'paldang',
  short: '팔당댐',
  name: '팔당댐 수력발전소',
  nameEn: 'Paldang Hydro Power Plant',
  operator: '한국수력원자력',
  river: '한강',

  dam: {
    kind: 'barrage',
    type: '콘크리트 중력식 (수문형 보)',
    height: 29,
    length: 575,
    crestEL: 30, // 추정 (공도교 노면)
    baseEL: 1, // 추정
    crestWidth: 12, // 추정
    upstreamSlope: 0,
    downstreamSlope: 0.7,
  },

  reservoir: {
    name: '팔당호',
    floodWL: 27,
    normalWL: 25.5,
    lowWL: 25,
    totalStorage: 2.44,
    effectiveStorage: 0.18,
    area: 36.5e6,
  },

  spillway: {
    gates: 15,
    gateWidth: 20,
    crestEL: 9, // 월류부 (문비 높이 16.75m → 문비 상단 EL.25.75m)
    capacity: 26000,
  },

  tailwater: { baseEL: 11, riseTurbine: 0.0012, riseSpill: 0.00025 }, // 추정

  unit: {
    count: 4,
    capacity: 30,
    turbine: '수직축 카플란',
    runner: 'kaplan',
    ratedHead: 14, // 추정
    maxFlow: 262, // 추정
    ratedSpeed: 100, // 60Hz, 72극 추정
    poles: 72,
    genVoltage: 13.8, // 추정
    ratedMVA: 33.3,
    centerlineEL: 2, // 추정
    noLoadGV: 11,
    headLossK: 2.5e-6,
  },

  totalCapacity: 120,
  annualGeneration: 450,
  stepUp: '13.8kV → 154kV',

  sim: {
    initialUpstream: 25.3,
    inflowMean: 980,
    inflowAmp: 240,
    initialDispatch: 90,
    initialRunning: 3,
    baseEnergy: [221.4, 205.8, 198.3, 64.2],
    initialSpill: 1,
  },

  scene: { datumEL: -5 },

  geo: {
    // way 92185480 (팔당댐 공도교 = 댐 축), way 200227270 (팔당댐 부지)
    axis: [
      [127.277832, 37.524741],
      [127.280807, 37.52861],
    ],
    damPolygon: [
      [127.278174, 37.524658], [127.279551, 37.526447], [127.280895, 37.528209], [127.280314, 37.528429],
      [127.280208, 37.528296], [127.278969, 37.526669], [127.277676, 37.524927], [127.277644, 37.524855],
      [127.277541, 37.524617], [127.277628, 37.524542], [127.277803, 37.52476], [127.278174, 37.524658],
    ],
    powerhousePolygon: [[127.280828,37.528292], [127.280313,37.527621], [127.27983,37.527858], [127.280346,37.528528], [127.280828,37.528292]],
    reservoirLabel: [127.2955, 37.5215],
  },
};

export const SITES: Record<SiteId, PlantConfig> = { chungju: CHUNGJU, soyang: SOYANG, paldang: PALDANG };
export const SITE_IDS = Object.keys(SITES) as SiteId[];
export const DEFAULT_SITE: SiteId = 'chungju';

export function isSiteId(v: unknown): v is SiteId {
  return typeof v === 'string' && v in SITES;
}
