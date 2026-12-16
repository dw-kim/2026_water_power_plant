import type { SiteId } from './plant';

export type UnitStatus = 'RUNNING' | 'STARTING' | 'STOPPING' | 'STANDBY';
export type AlarmLevel = 'warn' | 'alarm';
export type FaultKind = 'bearing' | 'vibration' | 'cavitation' | 'stator' | 'loadRejection';

/** 호기(수차-발전기 1세트)별 실시간 데이터 */
export interface UnitData {
  id: number;
  status: UnitStatus;
  setpoint: number; // 급전지시 출력 MW

  // 1. 수문 및 유체
  effectiveHead: number; // 유효낙차 m
  flow: number; // 발전 방류량 m³/s
  guideVane: number; // 가이드베인 개도율 %

  // 2. 기계적 상태 및 설비 보호
  rpm: number;
  vibration: number; // 러너/주축 진동 μm p-p
  shaftDisplacement: number; // 축 변위 μm
  thrustBearingTemp: number; // °C
  guideBearingTemp: number; // °C
  oilTemp: number; // °C
  oilPressure: number; // bar
  oilFlow: number; // L/min
  penstockPressure: number; // 수압관로 압력 bar
  pressurePulsation: number; // 압력 맥동 %

  // 3. 전기 및 전력 계통
  activePower: number; // MW
  reactivePower: number; // MVar
  energy: number; // 누적 발전량 MWh
  statorVoltage: number; // kV
  statorCurrent: number; // A
  rotorVoltage: number; // 계자 전압 V
  rotorCurrent: number; // 계자 전류 A
  powerFactor: number;
  frequency: number; // Hz
  statorWindingTemp: number; // °C

  efficiency: number; // 종합 효율 %
  fault: FaultKind | null;
}

export interface Alarm {
  id: string;
  unit: number | null; // null = 발전소 공통
  tag: string;
  label: string;
  level: AlarmLevel;
  value: number;
  unitOfMeasure: string;
  message: string;
  since: number;
}

export interface PlantEvent {
  ts: number;
  unit: number | null;
  kind: 'dispatch' | 'start' | 'stop' | 'sync' | 'fault' | 'recover' | 'trip' | 'info';
  message: string;
}

/** 발전소 전체 스냅샷 (1초 주기) */
export interface PlantSnapshot {
  /** 사이트 (댐) */
  site: SiteId;
  ts: number;
  upstreamLevel: number; // 상류(저수지) 수위 EL.m
  downstreamLevel: number; // 하류(방수로) 수위 EL.m
  grossHead: number; // 총낙차 m
  inflow: number; // 유입량 m³/s
  totalFlow: number; // 총 발전 방류량 m³/s
  spillGate: number; // 여수로 수문 개도 %
  spillFlow: number; // 여수로 방류량 m³/s
  storageRate: number; // 저수율 %
  dispatchTarget: number; // KPX 급전지시 MW
  totalPower: number; // MW
  totalReactive: number; // MVar
  totalEnergy: number; // 누적 MWh
  gridFrequency: number; // Hz
  simSpeed: number; // 시뮬레이션 배속 (실제 1초에 진행하는 시뮬레이션 초)
  units: UnitData[];
  alarms: Alarm[];
  events: PlantEvent[];
}

export type ServerMessage =
  | { type: 'snapshot'; data: PlantSnapshot }
  | { type: 'history'; data: PlantSnapshot[] };

export type ClientMessage =
  | { type: 'inject'; unit: number; fault: FaultKind }
  | { type: 'dispatch'; mw: number }
  | { type: 'spill'; opening: number }
  | { type: 'speed'; speed: number };
