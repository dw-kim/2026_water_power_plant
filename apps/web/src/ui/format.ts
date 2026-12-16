import { levelOf, type PlantSnapshot, type UnitData, type UnitStatus } from '@hydro/shared';
import { unitTagsOf } from '../site';

export const STATUS_COLOR: Record<UnitStatus, string> = {
  RUNNING: '#22c55e',
  STARTING: '#f59e0b',
  STOPPING: '#f59e0b',
  STANDBY: '#64748b',
};

export const STATUS_LABEL: Record<UnitStatus, string> = {
  RUNNING: '발전 중',
  STARTING: '기동 중',
  STOPPING: '정지 중',
  STANDBY: '대기',
};

export const LEVEL_COLOR = {
  normal: '#38bdf8',
  warn: '#f59e0b',
  alarm: '#ef4444',
} as const;

export type HealthLevel = 'normal' | 'warn' | 'alarm';

/**
 * 호기 상태 등급: 활성 경보 + 전체 태그 임계값 중 가장 나쁜 등급
 * (경보 목록에 아직 올라오지 않았어도 값이 임계값을 넘으면 반영)
 */
export function unitLevel(snap: PlantSnapshot | null | undefined, u: UnitData): HealthLevel {
  let level: HealthLevel = 'normal';
  for (const a of snap?.alarms ?? []) {
    if (a.unit !== u.id) continue;
    if (a.level === 'alarm') return 'alarm';
    level = 'warn';
  }
  const running = u.status === 'RUNNING';
  for (const t of unitTagsOf(snap)) {
    const v = u[t.key];
    if (typeof v !== 'number') continue;
    const l = levelOf(t, v, running);
    if (l === 'alarm') return 'alarm';
    if (l === 'warn') level = 'warn';
  }
  return level;
}

/** 호기 상태 표시색: 경보 빨강 > 주의 주황 > 운전 상태색 */
export function unitColor(snap: PlantSnapshot | null | undefined, u: UnitData): string {
  const l = unitLevel(snap, u);
  return l === 'normal' ? STATUS_COLOR[u.status] : LEVEL_COLOR[l];
}

export function fmt(v: number | undefined | null, digits = 1): string {
  if (v === undefined || v === null || !Number.isFinite(v)) return '—';
  return v.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('ko-KR', { hour12: false });
}
