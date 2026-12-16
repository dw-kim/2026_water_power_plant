import { CATEGORY_INFO, levelOf, FAULT_LABEL, type PlantSnapshot, type TagCategory, type TagMeta } from '@hydro/shared';
import { PLANT_TAGS, UNIT_TAGS } from '../site';
import { Sparkline } from './Sparkline';
import { LEVEL_COLOR, STATUS_LABEL, fmt, unitColor } from './format';

interface Props {
  snapshot: PlantSnapshot | null;
  history: PlantSnapshot[];
  unitId: number;
}

const TREND_POINTS = 120;

function TagRow({ meta, value, hist, running }: { meta: TagMeta; value: number; hist: number[]; running: boolean }) {
  const lv = levelOf(meta, value, running);
  const color = LEVEL_COLOR[lv];
  const range = meta.max - meta.min;
  const pct = meta.key === 'energy' ? 0 : Math.max(0, Math.min(100, ((value - meta.min) / range) * 100));
  return (
    <div className={`tag-row ${lv}`} title={meta.desc}>
      <div className="tag-label">
        <span className="lv" style={{ background: color }} />
        {meta.label}
      </div>
      <div className="tag-value">
        <b style={{ color: lv === 'normal' ? undefined : color }}>{fmt(value, meta.digits)}</b>
        <small>{meta.unit}</small>
      </div>
      <Sparkline values={hist} color={color} width={78} height={20} />
      {meta.key !== 'energy' && (
        <div className="tag-bar">
          <i style={{ width: `${pct}%`, background: color }} />
          {meta.warnHi !== undefined && <u style={{ left: `${((meta.warnHi - meta.min) / range) * 100}%` }} />}
          {meta.warnLo !== undefined && <u style={{ left: `${((meta.warnLo - meta.min) / range) * 100}%` }} />}
        </div>
      )}
    </div>
  );
}

export function UnitPanel({ snapshot, history, unitId }: Props) {
  const u = snapshot?.units[unitId - 1];
  if (!snapshot || !u) return null;
  const hist = history.slice(-TREND_POINTS);
  const running = u.status === 'RUNNING';
  const unitAlarms = snapshot.alarms.filter((a) => a.unit === unitId);

  const section = (cat: TagCategory) => (
    <section className={`cat cat-${cat}`} key={cat}>
      <header>
        <h4>{CATEGORY_INFO[cat].title}</h4>
        <span>{CATEGORY_INFO[cat].subtitle}</span>
      </header>
      {cat === 'hydro' &&
        PLANT_TAGS.filter((t) => ['upstreamLevel', 'downstreamLevel', 'grossHead'].includes(t.key)).map((t) => (
          <TagRow key={t.key} meta={t as TagMeta} value={snapshot[t.key] as number} hist={hist.map((h) => h[t.key] as number)} running />
        ))}
      {UNIT_TAGS.filter((t) => t.category === cat).map((t) => (
        <TagRow
          key={t.key}
          meta={t as TagMeta}
          value={u[t.key] as number}
          hist={hist.map((h) => h.units[unitId - 1][t.key] as number)}
          running={running}
        />
      ))}
    </section>
  );

  return (
    <div className="unit-panel">
      <div className="up-head">
        <div>
          <h2>{unitId}호기</h2>
          <span className="st" style={{ color: unitColor(snapshot, u) }}>
            ● {STATUS_LABEL[u.status]}
          </span>
        </div>
        <div className="up-kpi">
          <b>{fmt(u.activePower, 1)}</b>
          <small>MW</small>
          <em>지시 {fmt(u.setpoint, 1)} MW · 효율 {fmt(u.efficiency, 1)}%</em>
        </div>
      </div>
      {u.fault && <div className="fault-banner">⚠ 이상 진행 중: {FAULT_LABEL[u.fault]}</div>}
      {unitAlarms.length > 0 && (
        <div className="up-alarms">
          {unitAlarms.map((a) => (
            <span key={a.id} className={a.level}>
              {a.label} {fmt(a.value, 1)}
              {a.unitOfMeasure}
            </span>
          ))}
        </div>
      )}
      <div className="up-body">{(['hydro', 'mech', 'elec'] as TagCategory[]).map(section)}</div>
    </div>
  );
}
