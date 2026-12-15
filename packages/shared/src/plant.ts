/**
 * 충주댐 수력발전소 기준 제원
 *
 * - 댐/저수지 제원: K-water 공개 자료 기준 (콘크리트 중력식, 높이 97.5m, 길이 447m)
 * - 발전설비: 본댐 수직축 프란시스 수차 4기 × 100MW = 400MW
 * - 정격낙차·정격유량·정격회전수·발전기 전압 등 세부 설비값은 공개 자료가 부족하여
 *   용량/낙차로부터 역산한 "추정치"입니다. 실제 설비 데이터시트로 교체하세요.
 * - 지리 좌표: OpenStreetMap (© OpenStreetMap contributors, ODbL)
 *   way 200227245 (충주댐), way 640393478 (충주수력발전소)
 */
export const PLANT = {
  name: '충주댐 수력발전소',
  nameEn: 'Chungju Hydro Power Plant',
  operator: 'K-water 한국수자원공사',

  dam: {
    type: '콘크리트 중력식',
    height: 97.5, // m
    length: 447, // m
    crestEL: 147.5, // EL.m
    baseEL: 50, // EL.m (기초 표고, 추정)
    crestWidth: 10, // m (추정)
    downstreamSlope: 0.8, // 하류면 경사 (수평:수직)
  },

  reservoir: {
    name: '충주호',
    floodWL: 145, // 계획홍수위 EL.m
    normalWL: 141, // 상시만수위 EL.m
    lowWL: 110, // 저수위 EL.m
    totalStorage: 27.5, // 억 m³
    effectiveStorage: 17.89, // 억 m³
    area: 97e6, // 만수면적 m² (약 97km²)
  },

  spillway: {
    gates: 6, // 수문 수 (사진 기준)
    gateWidth: 14, // m (추정)
    crestEL: 125, // 월류부 마루 표고 EL.m (추정)
    capacity: 16200, // 최대 방류능력 m³/s (추정, 계획홍수위·전개 기준)
  },

  tailwater: {
    baseEL: 65, // 방수로(조정지댐 상류) 기준 수위 EL.m (추정)
  },

  unit: {
    count: 4,
    capacity: 100, // MW
    turbine: '수직축 프란시스',
    ratedHead: 72, // m (추정)
    maxFlow: 175, // m³/s, 가이드베인 100% · 정격낙차 기준 (추정)
    ratedSpeed: 128.6, // rpm (60Hz, 56극 추정)
    poles: 56,
    genVoltage: 13.8, // kV (추정)
    ratedMVA: 111, // MVA (역률 0.9 기준)
    centerlineEL: 58, // 수차 중심 표고 (추정)
    noLoadGV: 9, // 무부하 가이드베인 개도 %
  },

  totalCapacity: 400, // MW
  annualGeneration: 844, // GWh/년 (계획)

  geo: {
    /** 댐 축 양 끝점 [lng, lat] (OSM 폴리곤에서 추출) */
    axis: [
      [127.99112, 37.00538],
      [127.99455, 37.00745],
    ] as [number, number][],
    /** 댐 마루 폴리곤 (OSM way 200227245) */
    damPolygon: [
      [127.994644, 37.007383], [127.994459, 37.007481], [127.994356, 37.007504],
      [127.993699, 37.007275], [127.99345, 37.007133], [127.99294, 37.006792],
      [127.992357, 37.006411], [127.99223, 37.006331], [127.992154, 37.006276],
      [127.991994, 37.006164], [127.991671, 37.005947], [127.991183, 37.005579],
      [127.991041, 37.00518], [127.991234, 37.005084], [127.992455, 37.005909],
      [127.992956, 37.006248], [127.994644, 37.007383],
    ] as [number, number][],
    /** 발전소 부지 폴리곤 (OSM way 640393478) */
    powerhousePolygon: [
      [127.992357, 37.006411], [127.991532, 37.007172], [127.992498, 37.007866],
      [127.992619, 37.007949], [127.99345, 37.007133], [127.992357, 37.006411],
    ] as [number, number][],
    reservoirLabel: [128.0035, 37.0005] as [number, number],
  },
} as const;
