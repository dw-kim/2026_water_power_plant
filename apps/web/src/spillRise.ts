/**
 * 여수로 방류에 따른 하류 수면 상승 (화면 표시용, 모든 댐 공통)
 *
 * 수면 상승은 방류량에 정비례한다 (소량 방류는 아주 조금만 오른다):
 *   상승량 = maxRise × (방류량 / 최대 방류능력)
 * 시뮬레이터의 하류 수위(downstreamLevel)는 그대로 두고, 3D 수면 높이에만 더한다.
 */
export const SPILL_RISE_MAX = 6; // m, 최대 방류능력에서의 상승량
const EXP = 1; // 방류량에 정비례 (개도 1% → 약 0.06m)
const TAU = 3; // s, 수면이 목표 높이를 따라가는 시간 상수

export function spillRiseTarget(spillFlow: number, capacity: number, maxRise = SPILL_RISE_MAX): number {
  if (!(spillFlow > 0) || !(capacity > 0)) return 0;
  return maxRise * Math.pow(Math.min(1, spillFlow / capacity), EXP);
}

/** 방류량 변화에 따라 수면 상승량을 부드럽게 따라가게 하는 상태 */
export class SpillRise {
  value = 0;
  constructor(
    private capacity: number,
    private maxRise = SPILL_RISE_MAX,
  ) {}
  update(spillFlow: number, dt: number): number {
    const target = spillRiseTarget(spillFlow, this.capacity, this.maxRise);
    this.value += (target - this.value) * (1 - Math.exp(-Math.max(0, dt) / TAU));
    return this.value;
  }
}
