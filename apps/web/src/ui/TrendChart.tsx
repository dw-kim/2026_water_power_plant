import type { PlantSnapshot, UnitData } from '@hydro/shared';
import { fmt, fmtTime, unitColor, unitLevel } from './format';

interface Series {
  label: string;
  color: string;
  unit: string;
  max: number;
  get: (u: UnitData) => number;
}

/** 모든 호기에 공통으로 그리는 시리즈 (값은 시리즈별 최대값 기준으로 정규화) */
const SERIES: Series[] = [
  { label: '유효전력', color: '#facc15', unit: 'MW', max: 110, get: (u) => u.activePower },
  { label: '가이드베인', color: '#38bdf8', unit: '%', max: 100, get: (u) => u.guideVane },
  { label: '진동', color: '#f472b6', unit: 'μm', max: 250, get: (u) => u.vibration },
  { label: '스러스트 베어링', color: '#fb923c', unit: '°C', max: 100, get: (u) => u.thrustBearingTemp },
];

const W = 300;
const H = 90;
const pad = { l: 4, r: 4, t: 6, b: 6 };

function MiniTrend({ history, index, snapshot, selected, onSelect }: { history: PlantSnapshot[]; index: number; snapshot: PlantSnapshot | null; selected: boolean; onSelect: () => void }) {
  const n = history.length;
  const x = (i: number) => pad.l + (i / Math.max(1, n - 1)) * (W - pad.l - pad.r);
  const y = (v: number, max: number) => pad.t + (1 - Math.min(1.05, v / max)) * (H - pad.t - pad.b);
  const u = snapshot?.units[index];
  const level = u ? unitLevel(snapshot, u) : 'normal';
  return (
    <div className={`mini-trend ${selected ? 'sel' : ''} ${level}`} onClick={onSelect} title={`${index + 1}호기 선택`}>
      <div className="mt-head">
        <span className="dot" style={{ background: u ? unitColor(snapshot, u) : undefined }} />
        <b>{index + 1}호기</b>
        {u && (
          <span className="mt-vals">
            <em style={{ color: SERIES[0].color }}>{fmt(u.activePower, 1)}MW</em>
            <em style={{ color: SERIES[2].color }}>{fmt(u.vibration, 0)}μm</em>
            <em style={{ color: SERIES[3].color }}>{fmt(u.thrustBearingTemp, 1)}°C</em>
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={pad.l} x2={W - pad.r} y1={pad.t + g * (H - pad.t - pad.b)} y2={pad.t + g * (H - pad.t - pad.b)} className="grid" />
        ))}
        {n > 1 &&
          SERIES.map((s) => (
            <path
              key={s.label}
              d={history.map((h, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(s.get(h.units[index]), s.max).toFixed(1)}`).join('')}
              fill="none"
              stroke={s.color}
              strokeWidth={1.4}
              vectorEffect="non-scaling-stroke"
            />
          ))}
      </svg>
    </div>
  );
}

/** 전 호기 최근 트렌드 (호기별 소형 차트 4개, 클릭 시 호기 선택) */
export function TrendChart({ history, selected, onSelect }: { history: PlantSnapshot[]; selected: number; onSelect: (unit: number) => void }) {
  const n = history.length;
  const last = history.at(-1) ?? null;
  const unitCount = last?.units.length ?? 4;
  return (
    <div className="trend">
      <div className="trend-legend">
        <b>전 호기 트렌드 (최근 {Math.max(1, Math.round(n / 60))}분)</b>
        {SERIES.map((s) => (
          <span key={s.label}>
            <i style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        {n > 1 && (
          <span className="trend-range">
            {fmtTime(history[0].ts)} ~ {fmtTime(history[n - 1].ts)}
          </span>
        )}
      </div>
      <div className="trend-grid">
        {Array.from({ length: unitCount }, (_, i) => (
          <MiniTrend key={i} history={history} index={i} snapshot={last} selected={selected === i + 1} onSelect={() => onSelect(i + 1)} />
        ))}
      </div>
    </div>
  );
}
