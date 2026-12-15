import type { UnitData, PlantSnapshot } from './types';

export type TagCategory = 'hydro' | 'mech' | 'elec';

export interface TagMeta<K extends string = string> {
  key: K;
  label: string;
  unit: string;
  digits: number;
  min: number;
  max: number;
  category: TagCategory;
  desc: string;
  warnHi?: number;
  alarmHi?: number;
  warnLo?: number;
  alarmLo?: number;
  /** 하한 경보는 운전 중일 때만 판정 */
  loOnlyWhenRunning?: boolean;
}

export const CATEGORY_INFO: Record<TagCategory, { title: string; subtitle: string }> = {
  hydro: { title: '수문 및 유체', subtitle: '발전량 결정 및 수문 제어' },
  mech: { title: '기계적 상태 및 설비 보호', subtitle: '예지보전' },
  elec: { title: '전기 및 전력 계통', subtitle: '전력 생산 및 송전' },
};

/** 발전소 공통 태그 */
export const PLANT_TAGS: TagMeta<keyof PlantSnapshot>[] = [
  { key: 'upstreamLevel', label: '상류 수위 (저수지)', unit: 'EL.m', digits: 2, min: 105, max: 147.5, category: 'hydro',
    desc: '충주호 수위. 상시만수위 EL.141m, 계획홍수위 EL.145m', warnHi: 141, alarmHi: 145, warnLo: 112, alarmLo: 110 },
  { key: 'downstreamLevel', label: '하류 수위 (방수로)', unit: 'EL.m', digits: 2, min: 60, max: 72, category: 'hydro',
    desc: '방수로(조정지댐 상류) 수위' },
  { key: 'grossHead', label: '총 낙차', unit: 'm', digits: 2, min: 40, max: 85, category: 'hydro',
    desc: '상류 수위 − 하류 수위' },
  { key: 'totalFlow', label: '총 발전 방류량', unit: 'm³/s', digits: 1, min: 0, max: 700, category: 'hydro',
    desc: '전 호기 수차 통과 유량 합계' },
  { key: 'spillFlow', label: '여수로 방류량', unit: 'm³/s', digits: 0, min: 0, max: 16200, category: 'hydro',
    desc: '여수로 수문 6문을 통한 방류량' },
  { key: 'spillGate', label: '여수로 수문 개도', unit: '%', digits: 1, min: 0, max: 100, category: 'hydro',
    desc: '여수로 레디얼 게이트 평균 개도' },
];

/** 호기별 태그 (사용자 요구 데이터 항목 기준) */
export const UNIT_TAGS: TagMeta<keyof UnitData>[] = [
  // 1. 수문 및 유체
  { key: 'effectiveHead', label: '유효 낙차', unit: 'm', digits: 2, min: 40, max: 85, category: 'hydro',
    desc: '총낙차에서 수압관로 손실수두를 뺀 값. 터빈에 가해지는 수압 에너지' },
  { key: 'flow', label: '발전 방류량', unit: 'm³/s', digits: 1, min: 0, max: 180, category: 'hydro',
    desc: '터빈 통과 유량. 목표 출력에 맞게 조절' },
  { key: 'guideVane', label: '가이드베인 개도율', unit: '%', digits: 1, min: 0, max: 100, category: 'hydro',
    desc: '수차 유입 유량·각도를 조절하는 안내깃 열림 정도' },

  // 2. 기계적 상태 및 설비 보호
  { key: 'rpm', label: '회전 속도', unit: 'rpm', digits: 1, min: 0, max: 180, category: 'mech',
    desc: '수차·발전기 축 회전수 (정격 128.6rpm, 60Hz)', warnHi: 140, alarmHi: 155 },
  { key: 'vibration', label: '주축 진동', unit: 'μm', digits: 0, min: 0, max: 250, category: 'mech',
    desc: '러너·주축 진동 (p-p). 캐비테이션·기계적 이상 진단', warnHi: 100, alarmHi: 150 },
  { key: 'shaftDisplacement', label: '축 변위', unit: 'μm', digits: 0, min: 0, max: 400, category: 'mech',
    desc: '주축 흔들림(런아웃)', warnHi: 200, alarmHi: 300 },
  { key: 'thrustBearingTemp', label: '스러스트 베어링 온도', unit: '°C', digits: 1, min: 20, max: 100, category: 'mech',
    desc: '축 하중 지지 베어링 메탈 온도', warnHi: 70, alarmHi: 80 },
  { key: 'guideBearingTemp', label: '가이드 베어링 온도', unit: '°C', digits: 1, min: 20, max: 100, category: 'mech',
    desc: '상·하부 가이드 베어링 메탈 온도', warnHi: 65, alarmHi: 75 },
  { key: 'oilTemp', label: '윤활유 온도', unit: '°C', digits: 1, min: 20, max: 80, category: 'mech',
    desc: '베어링 윤활유 온도', warnHi: 55, alarmHi: 65 },
  { key: 'oilPressure', label: '윤활유 압력', unit: 'bar', digits: 2, min: 0, max: 5, category: 'mech',
    desc: '윤활유 공급 압력', warnLo: 2.5, alarmLo: 2.0, loOnlyWhenRunning: true },
  { key: 'oilFlow', label: '윤활유 유량', unit: 'L/min', digits: 0, min: 0, max: 200, category: 'mech',
    desc: '윤활유 순환 유량', warnLo: 100, alarmLo: 80, loOnlyWhenRunning: true },
  { key: 'penstockPressure', label: '수압관로 압력', unit: 'bar', digits: 2, min: 0, max: 14, category: 'mech',
    desc: '수압관로 내부 압력. 수격현상(Water Hammer) 감시', warnHi: 10, alarmHi: 11.5 },
  { key: 'pressurePulsation', label: '압력 맥동', unit: '%', digits: 1, min: 0, max: 15, category: 'mech',
    desc: '수압 변동폭 (드래프트튜브 와류·캐비테이션 지표)', warnHi: 6, alarmHi: 9 },

  // 3. 전기 및 전력 계통
  { key: 'activePower', label: '유효전력', unit: 'MW', digits: 1, min: 0, max: 110, category: 'elec',
    desc: 'KPX 급전지시 대응 발전 출력' },
  { key: 'reactivePower', label: '무효전력', unit: 'MVar', digits: 1, min: -20, max: 60, category: 'elec',
    desc: '전압 유지용 무효전력' },
  { key: 'energy', label: '누적 발전량', unit: 'MWh', digits: 2, min: 0, max: 1e9, category: 'elec',
    desc: '금일 누적 발전량' },
  { key: 'statorVoltage', label: '고정자 전압', unit: 'kV', digits: 2, min: 0, max: 16, category: 'elec',
    desc: '발전기 단자 전압 (정격 13.8kV)' },
  { key: 'statorCurrent', label: '고정자 전류', unit: 'A', digits: 0, min: 0, max: 5500, category: 'elec',
    desc: '발전기 단자 전류', warnHi: 4900, alarmHi: 5200 },
  { key: 'rotorVoltage', label: '회전자(계자) 전압', unit: 'V', digits: 0, min: 0, max: 450, category: 'elec',
    desc: '여자기 출력 전압' },
  { key: 'rotorCurrent', label: '회전자(계자) 전류', unit: 'A', digits: 0, min: 0, max: 2000, category: 'elec',
    desc: '여자기 출력 전류' },
  { key: 'powerFactor', label: '역률', unit: '', digits: 3, min: 0, max: 1, category: 'elec',
    desc: '유효전력 / 피상전력' },
  { key: 'frequency', label: '계통 주파수', unit: 'Hz', digits: 3, min: 59, max: 61, category: 'elec',
    desc: '정격 60Hz', warnHi: 60.2, alarmHi: 60.5, warnLo: 59.8, alarmLo: 59.5, loOnlyWhenRunning: true },
  { key: 'statorWindingTemp', label: '고정자 권선 온도', unit: '°C', digits: 1, min: 20, max: 140, category: 'elec',
    desc: '고정자 권선 RTD 온도 (F종 절연)', warnHi: 110, alarmHi: 125 },
];

export const UNIT_TAG_MAP = Object.fromEntries(UNIT_TAGS.map((t) => [t.key, t])) as Record<string, TagMeta>;

export function levelOf(meta: TagMeta, value: number, running = true): 'normal' | 'warn' | 'alarm' {
  if (meta.alarmHi !== undefined && value >= meta.alarmHi) return 'alarm';
  const checkLo = running || !meta.loOnlyWhenRunning;
  if (checkLo && meta.alarmLo !== undefined && value <= meta.alarmLo) return 'alarm';
  if (meta.warnHi !== undefined && value >= meta.warnHi) return 'warn';
  if (checkLo && meta.warnLo !== undefined && value <= meta.warnLo) return 'warn';
  return 'normal';
}
