/**
 * 수력발전소 물리 기반 가상 데이터 시뮬레이터 (사이트 제원은 PlantConfig로 주입)
 *
 * 실제 SCADA 연동 전 단계에서 그럴듯한 실시간 데이터를 만들어 냅니다.
 *  - 출력 P = ρ·g·Q·H·η  (수차효율 η는 가이드베인 개도의 함수)
 *  - 유량 Q = Qmax · (GV/100) · √(H/Hr)
 *  - KPX 급전지시 → 호기 기동/정지 → 가이드베인 제어 → 출력
 *  - 베어링/권선 온도는 1차 지연, 부분부하 영역의 진동·압력맥동 증가, 부하차단 시 수격압·과속 재현
 *  - 이상 이벤트(베어링 과열·진동 증가·캐비테이션·권선 과열·부하차단) 주입 가능
 */
import { SITES, type PlantConfig } from './plant';
import { buildTags, levelOf, type PlantTags } from './tags';
import type { Alarm, FaultKind, PlantEvent, PlantSnapshot, UnitData, UnitStatus } from './types';

const G = 9.81;
const GEN_EFF = 0.985;
type UnitSpec = PlantConfig['unit'];

const FAULT_LABEL: Record<FaultKind, string> = {
  bearing: '스러스트 베어링 윤활 불량 (온도 상승)',
  vibration: '러너 불평형 (진동·축변위 증가)',
  cavitation: '캐비테이션 발생 (압력맥동·진동 증가)',
  stator: '고정자 냉각 불량 (권선 온도 상승)',
  loadRejection: '부하 차단 (계통 차단기 트립)',
};
export { FAULT_LABEL };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lag = (cur: number, target: number, tau: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-dt / tau));
const noise = (amp: number) => (Math.random() * 2 - 1) * amp;
const bell = (x: number, c: number, w: number) => Math.exp(-(((x - c) / w) ** 2));

/** 수차 효율 곡선 (가이드베인 개도 %) */
export function turbineEfficiency(U: UnitSpec, gv: number): number {
  if (gv <= U.noLoadGV) return 0;
  return 0.94 * (1 - Math.exp(-(gv - U.noLoadGV) / 10)) * (1 - 0.35 * ((gv - 85) / 100) ** 2);
}
export function unitFlow(U: UnitSpec, gv: number, head: number): number {
  return U.maxFlow * (gv / 100) * Math.sqrt(Math.max(head, 1) / U.ratedHead);
}
export function unitPower(U: UnitSpec, gv: number, grossHead: number): { p: number; q: number; h: number } {
  let q = unitFlow(U, gv, grossHead);
  let h = grossHead - U.headLossK * q * q;
  q = unitFlow(U, gv, h);
  h = grossHead - U.headLossK * q * q;
  return { p: (G * q * h * turbineEfficiency(U, gv) * GEN_EFF) / 1000, q, h };
}
/** 목표 출력에 필요한 가이드베인 개도 (이분법) */
function gvForPower(U: UnitSpec, mw: number, grossHead: number): number {
  if (mw <= 0) return U.noLoadGV;
  let lo: number = U.noLoadGV;
  let hi: number = 100;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (unitPower(U, mid, grossHead).p < mw) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

interface FaultState {
  kind: FaultKind;
  elapsed: number;
  duration: number;
}

class UnitModel {
  status: UnitStatus = 'STANDBY';
  phaseTime = 0;
  setpoint = 0;
  gv = 0;
  prevGv = 0;
  rpm = 0;
  breaker = false;
  tripped = false;
  lockout = 0;
  runSeconds = 0;
  vib = 15;
  vibNoise = 0;
  thrust = 24;
  guideB = 23;
  oilT = 22;
  statorT = 22;
  voltage = 0;
  qvar = 0;
  spike = 0;
  energy: number;
  fault: FaultState | null = null;
  last: UnitData;

  constructor(
    public id: number,
    private U: UnitSpec,
  ) {
    this.energy = 0;
    this.last = this.compose(0, 0, 0, 60, 70);
  }

  faultRamp(kind: FaultKind): number {
    const f = this.fault;
    if (!f || f.kind !== kind) return 0;
    if (f.elapsed < f.duration) return Math.min(1, f.elapsed / 40);
    return Math.max(0, 1 - (f.elapsed - f.duration) / 30);
  }

  start(): void {
    this.status = 'STARTING';
    this.phaseTime = 0;
    this.tripped = false;
  }
  stop(trip = false): void {
    this.status = 'STOPPING';
    this.phaseTime = 0;
    this.tripped = trip;
    if (trip) {
      this.breaker = false;
      this.lockout = 150;
    }
  }

  step(dt: number, grossHead: number, gridF: number, upstream: number): UnitData {
    const U = this.U;
    const RATED_RPM = U.ratedSpeed;
    this.phaseTime += dt;
    if (this.lockout > 0) this.lockout -= dt;
    if (this.fault) this.fault.elapsed += dt;

    // ── 가이드베인 목표 결정 ─────────────────────────
    let gvTarget = 0;
    let gvRate = 1.0; // %/s
    switch (this.status) {
      case 'STANDBY':
        gvTarget = 0;
        break;
      case 'STARTING':
        gvTarget = this.phaseTime < 8 ? 0 : this.rpm < RATED_RPM * 0.9 ? 15 : U.noLoadGV + 0.6;
        break;
      case 'RUNNING':
        gvTarget = gvForPower(U, Math.min(this.setpoint, U.capacity), grossHead);
        break;
      case 'STOPPING':
        if (this.tripped) {
          gvTarget = 0;
          gvRate = 12;
        } else {
          gvTarget = this.breaker ? U.noLoadGV - 0.2 : 0;
          gvRate = 1.6;
        }
        break;
    }
    this.prevGv = this.gv;
    const dGv = clamp(gvTarget - this.gv, -gvRate * dt, gvRate * dt);
    this.gv = clamp(this.gv + dGv, 0, 100);
    const gvSpeed = dGv / dt;

    // ── 수력 ────────────────────────────────────────
    const hyd = unitPower(U, this.gv, grossHead);
    const flow = this.gv > 0.2 ? hyd.q : 0;
    const head = this.gv > 0.2 ? hyd.h : grossHead;
    let power = 0;

    // ── 회전수 / 차단기 / 상태 전이 ─────────────────
    switch (this.status) {
      case 'STANDBY':
        this.rpm = lag(this.rpm, 0, 6, dt);
        if (this.rpm < 0.05) this.rpm = 0;
        break;
      case 'STARTING': {
        const target = this.gv > U.noLoadGV + 2 ? RATED_RPM * 1.05 : this.gv > 3 ? RATED_RPM * 1.003 : 0;
        this.rpm = lag(this.rpm, target, 11, dt);
        if (this.rpm > RATED_RPM * 0.985 && this.voltage > U.genVoltage * 0.97) {
          this.status = 'RUNNING';
          this.breaker = true;
          this.phaseTime = 0;
        }
        break;
      }
      case 'RUNNING':
        this.rpm = RATED_RPM * (gridF / 60) + noise(0.03);
        power = hyd.p;
        this.runSeconds += dt;
        break;
      case 'STOPPING':
        if (this.tripped) {
          // 부하 차단 → 과속 상승 후 감속
          this.rpm = this.phaseTime <= 3 ? lag(this.rpm, RATED_RPM * 1.34, 1.5, dt) : lag(this.rpm, 0, this.rpm < RATED_RPM * 0.3 ? 5 : 18, dt);
        } else if (this.breaker) {
          this.rpm = RATED_RPM * (gridF / 60) + noise(0.03);
          power = hyd.p;
          if (power < 1.2 && this.gv <= U.noLoadGV + 0.1) this.breaker = false;
        } else {
          this.rpm = lag(this.rpm, 0, this.rpm < RATED_RPM * 0.3 ? 5 : 18, dt);
        }
        if (!this.breaker && this.rpm < 0.5) {
          this.rpm = 0;
          this.status = 'STANDBY';
          this.phaseTime = 0;
          if (this.fault?.kind === 'loadRejection') this.fault = null;
        }
        break;
    }
    power = Math.max(0, power);
    const rr = this.rpm / RATED_RPM;

    // ── 기계 상태 ────────────────────────────────────
    const turning = this.rpm > 1;
    const roughZone = this.breaker ? 48 * bell(this.gv, 38, 10) : 0;
    this.vibNoise = lag(this.vibNoise, noise(6), 2, dt);
    const vibTarget =
      (turning ? 16 + 34 * rr * rr : 4) +
      roughZone +
      (this.status === 'STARTING' && turning ? 18 : 0) +
      (this.tripped && turning ? 70 * bell(rr, 1.3, 0.2) : 0) +
      115 * this.faultRamp('vibration') +
      60 * this.faultRamp('cavitation');
    this.vib = lag(this.vib, vibTarget, 2.5, dt);
    const vibration = Math.max(0, this.vib + this.vibNoise);
    const shaftDisplacement = Math.max(0, (turning ? 40 : 8) + vibration * 1.05 + 110 * this.faultRamp('vibration') + noise(3));

    const bearingFault = this.faultRamp('bearing');
    const pumpOn = this.status !== 'STANDBY' || turning;
    const oilPressure = pumpOn ? 3.4 - 0.9 * bearingFault + noise(0.03) : 0.1 + noise(0.02);
    const oilFlow = pumpOn ? 146 - 58 * bearingFault + noise(1.5) : 0;
    this.thrust = lag(this.thrust, 24 + 30 * rr + 6 * (power / 100) + 32 * bearingFault, 70, dt);
    this.guideB = lag(this.guideB, 23 + 24 * rr + 0.04 * vibration + 6 * bearingFault, 80, dt);
    this.oilT = lag(this.oilT, 22 + 19 * rr + 0.35 * Math.max(0, this.thrust - 55), 110, dt);

    // 수격압: 가이드베인이 빠르게 닫힐수록 압력 상승
    this.spike = lag(this.spike, 0, 3, dt) + Math.max(0, -gvSpeed) * 0.1 * dt;
    const staticHead = upstream - U.centerlineEL;
    const penstockPressure = Math.max(0, (staticHead - U.headLossK * flow * flow - (flow / 30) ** 2 / (2 * G)) * 0.0981 + this.spike + noise(0.04));
    const pressurePulsation = Math.max(
      0,
      (flow > 1 ? 1.1 : 0.25) + (this.breaker ? 4.6 * bell(this.gv, 38, 10) : 0) + 7.5 * this.faultRamp('cavitation') + this.spike * 1.5 + noise(0.25),
    );

    // ── 전기 ─────────────────────────────────────────
    const excited = this.breaker || (this.status === 'STARTING' && this.rpm > RATED_RPM * 0.9);
    this.voltage = lag(this.voltage, excited ? U.genVoltage : 0, excited ? 4 : 1.5, dt);
    const voltage = this.voltage > 0.05 ? this.voltage + (excited ? noise(0.02) : 0) : 0;
    this.qvar = lag(this.qvar, this.breaker ? 0.22 * power + 4 + noise(1.5) : 0, 4, dt);
    const reactivePower = this.breaker ? this.qvar : 0;
    const apparent = Math.hypot(power, reactivePower);
    const statorCurrent = voltage > 1 && this.breaker ? (apparent * 1000) / (Math.sqrt(3) * voltage) : 0;
    const rotorCurrent = this.breaker ? 640 + 5.6 * power + 9 * reactivePower + noise(4) : voltage > 0.5 ? 600 * (voltage / U.genVoltage) : 0;
    const rotorVoltage = rotorCurrent > 0 ? rotorCurrent * 0.21 + noise(1.5) : 0;
    this.statorT = lag(this.statorT, 24 + 62 * (apparent / U.ratedMVA) ** 2 + 8 * rr + 48 * this.faultRamp('stator'), 120, dt);
    this.energy += (power * dt) / 3600;

    // 이상 이벤트 종료
    if (this.fault && this.fault.kind !== 'loadRejection' && this.fault.elapsed > this.fault.duration + 30) this.fault = null;

    this.last = this.compose(power, flow, vibration, gridF, head, {
      shaftDisplacement,
      oilPressure,
      oilFlow,
      penstockPressure,
      pressurePulsation,
      reactivePower,
      statorVoltage: voltage,
      statorCurrent,
      rotorCurrent,
      rotorVoltage,
      powerFactor: apparent > 0.5 ? power / apparent : 0,
    });
    return this.last;
  }

  private compose(power: number, flow: number, vibration: number, gridF: number, head: number, extra: Partial<UnitData> = {}): UnitData {
    const U = this.U;
    const RATED_RPM = U.ratedSpeed;
    const eff = power > 0.5 ? turbineEfficiency(U, this.gv) * GEN_EFF * 100 : 0;
    return {
      id: this.id,
      status: this.status,
      setpoint: this.status === 'RUNNING' ? Math.min(this.setpoint, U.capacity) : 0,
      effectiveHead: head,
      flow,
      guideVane: this.gv,
      rpm: this.rpm,
      vibration,
      shaftDisplacement: 0,
      thrustBearingTemp: this.thrust,
      guideBearingTemp: this.guideB,
      oilTemp: this.oilT,
      oilPressure: 0,
      oilFlow: 0,
      penstockPressure: 0,
      pressurePulsation: 0,
      activePower: power,
      reactivePower: 0,
      energy: this.energy,
      statorVoltage: 0,
      statorCurrent: 0,
      rotorVoltage: 0,
      rotorCurrent: 0,
      powerFactor: 0,
      frequency: this.breaker ? gridF : (this.rpm / RATED_RPM) * 60,
      statorWindingTemp: this.statorT,
      efficiency: eff,
      fault: this.fault?.kind ?? null,
      ...extra,
    };
  }
}

export interface SimulatorOptions {
  /** 사이트 제원 (기본: 충주댐) */
  plant?: PlantConfig;
  /** 자동 이상 이벤트 발생 여부 */
  autoFaults?: boolean;
  /** 자동 급전지시 변경 여부 */
  autoDispatch?: boolean;
}

/** 자동 급전지시 단계 (총 설비용량 대비 비율) */
const DISPATCH_RATIOS = [0.375, 0.525, 0.65, 0.75, 0.85, 0.9625, 0.6];

/** 선택 가능한 배속 (실제 1초당 시뮬레이션 초) */
export const SIM_SPEEDS = [1, 10, 60, 300] as const;
export type SimSpeed = (typeof SIM_SPEEDS)[number];

export class HydroSimulator {
  readonly plant: PlantConfig;
  readonly tags: PlantTags;
  private units: UnitModel[];
  private t = 0;
  private upstream: number;
  private downstream: number;
  private dispatchTarget: number;
  private dispatchLevels: number[];
  private spillTarget: number;
  private spillGate = 0;
  private nextDispatchAt = 200;
  private nextFaultAt = 150;
  private alarmsActive = new Map<string, Alarm>();
  private events: PlantEvent[] = [];
  private startTs = Date.now();
  /** 배속: 실제 1초에 진행하는 시뮬레이션 초 */
  private speed = 1;
  private opts: Required<Omit<SimulatorOptions, 'plant'>>;

  constructor(opts: SimulatorOptions = {}) {
    const { plant = SITES.chungju, ...rest } = opts;
    this.plant = plant;
    this.tags = buildTags(plant);
    const U = plant.unit;
    const RATED_RPM = U.ratedSpeed;
    this.opts = { autoFaults: true, autoDispatch: true, ...rest };
    this.upstream = plant.sim.initialUpstream;
    this.downstream = plant.tailwater.baseEL + 0.8;
    this.dispatchTarget = plant.sim.initialDispatch;
    this.spillTarget = plant.sim.initialSpill ?? 15;
    this.dispatchLevels = DISPATCH_RATIOS.map((r) => Math.round((plant.totalCapacity * r) / 5) * 5);
    this.units = Array.from({ length: U.count }, (_, i) => new UnitModel(i + 1, U));
    // 금일 누적 발전량 초기값 (오전 운전분 가정)
    this.units.forEach((u, i) => (u.energy = plant.sim.baseEnergy[i] ?? 0));
    // 일부 호기를 운전 상태로 초기화 후 정상상태까지 워밍업
    const nRun = plant.sim.initialRunning;
    for (const u of this.units.slice(0, nRun)) {
      u.status = 'RUNNING';
      u.breaker = true;
      u.rpm = RATED_RPM;
      u.voltage = U.genVoltage;
      u.gv = 80;
      u.thrust = 60;
      u.guideB = 50;
      u.oilT = 42;
      u.statorT = 86;
      u.runSeconds = 3600 * (nRun - u.id);
    }
    const saved = { ...this.opts };
    this.opts.autoFaults = false;
    this.opts.autoDispatch = false;
    for (let i = 0; i < 240; i++) this.step(1, true);
    this.opts = saved;
    this.t = 0;
    this.events = [];
    this.alarmsActive.clear();
    this.log(null, 'info', `시뮬레이터 시작 · 급전지시 ${this.dispatchTarget}MW`);
  }

  private log(unit: number | null, kind: PlantEvent['kind'], message: string) {
    this.events.unshift({ ts: this.now(), unit, kind, message });
    if (this.events.length > 40) this.events.length = 40;
  }
  private now() {
    return this.startTs + this.t * 1000;
  }

  setDispatch(mw: number) {
    this.dispatchTarget = clamp(Math.round(mw), 0, this.plant.totalCapacity);
    this.nextDispatchAt = this.t + 240;
    this.log(null, 'dispatch', `KPX 급전지시 변경 → ${this.dispatchTarget} MW (수동)`);
  }

  /** 배속 변경 (1 · 10 · 60 · 300) */
  setSpeed(speed: number) {
    const s = SIM_SPEEDS.includes(speed as SimSpeed) ? speed : 1;
    if (s === this.speed) return;
    this.speed = s;
    this.log(null, 'dispatch', `시뮬레이션 배속 변경 → ${s}s/s`);
  }

  /** 실제 경과 시간(realDt초) × 배속만큼 1초 단위로 진행하고 마지막 스냅샷을 반환 */
  advance(realDt = 1): PlantSnapshot {
    const n = Math.max(1, Math.round(realDt * this.speed));
    for (let i = 0; i < n - 1; i++) this.step(1);
    return this.step(1);
  }

  setSpill(opening: number) {
    this.spillTarget = clamp(Math.round(opening), 0, 100);
    this.log(null, 'dispatch', this.spillTarget > 0 ? `여수로 수문 개도 지시 → ${this.spillTarget}%` : '여수로 수문 전폐 지시');
  }

  injectFault(unitId: number, kind: FaultKind): boolean {
    const u = this.units[unitId - 1];
    if (!u || u.status !== 'RUNNING' || u.fault) {
      this.log(unitId, 'info', `${unitId}호기 이상 주입 불가 (운전 중이 아니거나 이미 이상 상태)`);
      return false;
    }
    u.fault = { kind, elapsed: 0, duration: kind === 'loadRejection' ? 0 : 100 };
    this.log(unitId, 'fault', `${unitId}호기 ${FAULT_LABEL[kind]}`);
    if (kind === 'loadRejection') {
      u.stop(true);
      this.log(unitId, 'trip', `${unitId}호기 발전기 차단기 트립 · 가이드베인 급폐쇄`);
    }
    return true;
  }

  /** dt초 진행하고 스냅샷 반환 */
  step(dt = 1, silent = false): PlantSnapshot {
    this.t += dt;
    const t = this.t;

    // 계통 주파수
    const gridF = 60 + 0.018 * Math.sin(t / 37) + 0.008 * Math.sin(t / 5.3) + noise(0.003);

    // 자동 급전지시
    if (this.opts.autoDispatch && t >= this.nextDispatchAt) {
      const choices = this.dispatchLevels.filter((v) => v !== this.dispatchTarget);
      this.dispatchTarget = choices[Math.floor(Math.random() * choices.length)];
      this.nextDispatchAt = t + 150 + Math.random() * 120;
      if (!silent) this.log(null, 'dispatch', `KPX 급전지시 수신 → ${this.dispatchTarget} MW`);
    }

    this.commitUnits(silent);

    // 자동 이상 이벤트
    if (this.opts.autoFaults && t >= this.nextFaultAt) {
      this.nextFaultAt = t + 200 + Math.random() * 200;
      const running = this.units.filter((u) => u.status === 'RUNNING' && !u.fault);
      if (running.length > 1) {
        const u = running[Math.floor(Math.random() * running.length)];
        const kinds: FaultKind[] = ['bearing', 'vibration', 'cavitation', 'stator', 'bearing', 'vibration', 'loadRejection'];
        this.injectFault(u.id, kinds[Math.floor(Math.random() * kinds.length)]);
      }
    }

    // 수위
    const grossHead = this.upstream - this.downstream;
    const prevStatus = this.units.map((u) => u.status);
    const prevFault = this.units.map((u) => u.fault?.kind ?? null);
    const unitData = this.units.map((u) => u.step(dt, grossHead, gridF, this.upstream));
    unitData.forEach((d, i) => {
      if (silent) return;
      if (prevStatus[i] === 'STARTING' && d.status === 'RUNNING') this.log(d.id, 'sync', `${d.id}호기 계통 병입 (동기화 완료)`);
      if (prevStatus[i] === 'STOPPING' && d.status === 'STANDBY') this.log(d.id, 'stop', `${d.id}호기 정지 완료 · 대기`);
      if (prevFault[i] && !d.fault && prevFault[i] !== 'loadRejection') this.log(d.id, 'recover', `${d.id}호기 ${FAULT_LABEL[prevFault[i]!]} 해소`);
    });

    const totalFlow = unitData.reduce((s, d) => s + d.flow, 0);
    // 여수로: 수문 개도는 0.5%/s로 이동, 방류량 ∝ 개도 · √(월류수심)
    this.spillGate += clamp(this.spillTarget - this.spillGate, -0.5 * dt, 0.5 * dt);
    const P = this.plant;
    const SP = P.spillway;
    const spillHead = Math.max(0, this.upstream - SP.crestEL) / (P.reservoir.floodWL - SP.crestEL);
    const spillFlow = this.spillGate > 0.05 ? SP.capacity * (this.spillGate / 100) * Math.sqrt(spillHead) : 0;
    const inflow = P.sim.inflowMean + P.sim.inflowAmp * Math.sin((2 * Math.PI * t) / 5400) + (P.sim.inflowAmp / 6) * Math.sin(t / 97);
    this.upstream = clamp(this.upstream + ((inflow - totalFlow - spillFlow) * dt) / P.reservoir.area, P.reservoir.lowWL - 3, P.reservoir.floodWL);
    const TW = P.tailwater;
    this.downstream = lag(this.downstream, TW.baseEL + TW.riseTurbine * totalFlow + TW.riseSpill * spillFlow + 0.05 * Math.sin(t / 23), 45, dt);

    const totalPower = unitData.reduce((s, d) => s + d.activePower, 0);
    const vol = ((this.upstream - P.dam.baseEL) / (P.reservoir.floodWL - P.dam.baseEL)) ** 2.6;

    const snap: PlantSnapshot = {
      site: P.id,
      ts: this.now(),
      upstreamLevel: this.upstream + noise(0.004),
      downstreamLevel: this.downstream + noise(0.01),
      grossHead,
      inflow,
      totalFlow,
      spillGate: this.spillGate,
      spillFlow,
      storageRate: clamp(vol * 100, 0, 100),
      dispatchTarget: this.dispatchTarget,
      totalPower,
      totalReactive: unitData.reduce((s, d) => s + d.reactivePower, 0),
      totalEnergy: unitData.reduce((s, d) => s + d.energy, 0),
      gridFrequency: gridF,
      simSpeed: this.speed,
      units: unitData,
      alarms: [],
      events: this.events.slice(),
    };
    snap.alarms = this.evaluateAlarms(snap, silent);
    return snap;
  }

  /** 급전지시에 맞춰 호기 기동/정지 및 출력 배분 */
  private commitUnits(silent: boolean) {
    const U = this.plant.unit;
    const target = this.dispatchTarget;
    const need = target <= 0 ? 0 : clamp(Math.ceil(target / (U.capacity * 0.97)), 1, U.count);
    const online = this.units.filter((u) => u.status === 'RUNNING' || u.status === 'STARTING');
    const transitioning = this.units.some((u) => u.status === 'STARTING' || (u.status === 'STOPPING' && !u.tripped));

    if (!transitioning) {
      if (online.length < need) {
        const cand = this.units.filter((u) => u.status === 'STANDBY' && u.lockout <= 0).sort((a, b) => a.runSeconds - b.runSeconds)[0];
        if (cand) {
          cand.start();
          if (!silent) this.log(cand.id, 'start', `${cand.id}호기 기동 개시 (급전지시 ${target}MW 대응)`);
        }
      } else if (online.length > need) {
        const cand = this.units.filter((u) => u.status === 'RUNNING').sort((a, b) => b.runSeconds - a.runSeconds)[0];
        if (cand) {
          cand.stop();
          if (!silent) this.log(cand.id, 'stop', `${cand.id}호기 정지 개시 (급전지시 ${target}MW 대응)`);
        }
      }
    }
    const running = this.units.filter((u) => u.status === 'RUNNING');
    const share = running.length ? Math.min(U.capacity, target / running.length) : 0;
    running.forEach((u) => (u.setpoint = share));
  }

  private evaluateAlarms(snap: PlantSnapshot, silent: boolean): Alarm[] {
    const seen = new Set<string>();
    const check = (unit: number | null, key: string, label: string, unitOfMeasure: string, level: 'normal' | 'warn' | 'alarm', value: number) => {
      const id = `${unit ?? 'P'}:${key}`;
      if (level === 'normal') return;
      seen.add(id);
      const prev = this.alarmsActive.get(id);
      if (!prev || prev.level !== level) {
        const a: Alarm = {
          id,
          unit,
          tag: key,
          label,
          level,
          value,
          unitOfMeasure,
          since: prev?.since ?? snap.ts,
          message: `${unit ? `${unit}호기 ` : ''}${label} ${level === 'alarm' ? '경보' : '주의'}`,
        };
        this.alarmsActive.set(id, a);
      } else prev.value = value;
    };
    for (const meta of this.tags.plant) {
      const v = snap[meta.key] as number;
      check(null, meta.key, meta.label, meta.unit, levelOf(meta, v), v);
    }
    for (const d of snap.units) {
      if (d.status === 'STANDBY') continue;
      for (const meta of this.tags.unit) {
        const v = d[meta.key] as number;
        check(d.id, meta.key, meta.label, meta.unit, levelOf(meta, v, d.status === 'RUNNING'), v);
      }
    }
    for (const id of [...this.alarmsActive.keys()]) if (!seen.has(id)) this.alarmsActive.delete(id);
    void silent;
    return [...this.alarmsActive.values()].sort((a, b) => (a.level === b.level ? b.since - a.since : a.level === 'alarm' ? -1 : 1));
  }
}
