import { useState } from 'react';
import { PLANT, PLANT_TAGS, levelOf, type PlantSnapshot } from '@hydro/shared';
import { dataSource } from '../data/source';
import { Sparkline } from './Sparkline';
import { AlarmPanel } from './AlarmPanel';
import { LEVEL_COLOR, STATUS_LABEL, fmt, unitColor, unitLevel } from './format';

interface Props {
  snapshot: PlantSnapshot | null;
  history: PlantSnapshot[];
  onEnter: () => void;
}

/** 저수지 수위 게이지 (저수위 ~ 댐 마루) */
function LevelGauge({ level }: { level: number }) {
  const lo = 100;
  const hi = PLANT.dam.crestEL;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="gauge">
      <div className="gauge-water" style={{ height: `${pct(level)}%` }} />
      {[
        { v: PLANT.reservoir.floodWL, t: '홍수위 145', c: '#ef4444' },
        { v: PLANT.reservoir.normalWL, t: '만수위 141', c: '#f59e0b' },
        { v: PLANT.reservoir.lowWL, t: '저수위 110', c: '#94a3b8' },
      ].map((m) => (
        <div key={m.v} className="gauge-mark" style={{ bottom: `${pct(m.v)}%`, borderColor: m.c }}>
          <span style={{ color: m.c }}>{m.t}</span>
        </div>
      ))}
      <div className="gauge-cur" style={{ bottom: `${pct(level)}%` }}>
        EL.{fmt(level, 2)}
      </div>
    </div>
  );
}

function SpillControl({ snapshot }: { snapshot: PlantSnapshot | null }) {
  const [open, setOpen] = useState<number>(() => Math.round(snapshot?.spillGate ?? 15));
  return (
    <div className="card sim">
      <h3>여수로 수문 제어</h3>
      <div className="kv-grid">
        <div className="kv">
          <label>수문 개도 (6문 평균)</label>
          <b>{fmt(snapshot?.spillGate, 1)}</b>
          <small>%</small>
        </div>
        <div className="kv">
          <label>여수로 방류량</label>
          <b>{fmt(snapshot?.spillFlow, 0)}</b>
          <small>m³/s</small>
        </div>
      </div>
      <label className="field" style={{ marginTop: 8 }}>
        <span>개도 지시 (%)</span>
        <div className="inline">
          <input type="range" min={0} max={100} step={5} value={open} onChange={(e) => setOpen(Number(e.target.value))} />
          <b>{open}</b>
          <button onClick={() => dataSource.send({ type: 'spill', opening: open })}>지시</button>
        </div>
      </label>
      <p className="note">※ 가상 데이터. 수문은 0.5%/s 속도로 움직이며 지도 위 방류 애니메이션에 반영됩니다.</p>
    </div>
  );
}

export function MapPanels({ snapshot, history, onEnter }: Props) {
  const s = snapshot;
  const powerHist = history.map((h) => h.totalPower);
  return (
    <>
      <aside className="panel left">
        <div className="card">
          <h3>충주댐 개요</h3>
          <dl className="spec">
            <dt>형식</dt>
            <dd>{PLANT.dam.type}</dd>
            <dt>제원</dt>
            <dd>
              높이 {PLANT.dam.height}m · 길이 {PLANT.dam.length}m
            </dd>
            <dt>총저수량</dt>
            <dd>
              {PLANT.reservoir.totalStorage}억 m³ (유효 {PLANT.reservoir.effectiveStorage}억 m³)
            </dd>
            <dt>발전설비</dt>
            <dd>
              {PLANT.unit.turbine} {PLANT.unit.capacity}MW × {PLANT.unit.count}기 = {PLANT.totalCapacity}MW
            </dd>
            <dt>운영</dt>
            <dd>{PLANT.operator}</dd>
          </dl>
        </div>
        <div className="card">
          <h3>수문 현황</h3>
          <div className="hydro-row">
            {s && <LevelGauge level={s.upstreamLevel} />}
            <div className="hydro-vals">
              {PLANT_TAGS.map((t) => {
                const v = s ? (s[t.key] as number) : NaN;
                const lv = s ? levelOf(t, v) : 'normal';
                return (
                  <div key={t.key} className="kv">
                    <label>{t.label}</label>
                    <b style={{ color: lv === 'normal' ? undefined : LEVEL_COLOR[lv] }}>{fmt(v, t.digits)}</b>
                    <small>{t.unit}</small>
                  </div>
                );
              })}
              <div className="kv">
                <label>저수율 (추정)</label>
                <b>{fmt(s?.storageRate, 1)}</b>
                <small>%</small>
              </div>
              <div className="kv">
                <label>유입량</label>
                <b>{fmt(s?.inflow, 1)}</b>
                <small>m³/s</small>
              </div>
            </div>
          </div>
        </div>
        <SpillControl snapshot={s} />
      </aside>

      <aside className="panel right">
        <div className="card">
          <h3>발전 현황</h3>
          <div className="big-kpi">
            <b>{fmt(s?.totalPower, 1)}</b>
            <span>MW</span>
            <em>/ {PLANT.totalCapacity} MW</em>
          </div>
          <div className="bar">
            <i style={{ width: `${((s?.totalPower ?? 0) / PLANT.totalCapacity) * 100}%` }} />
            <u style={{ left: `${((s?.dispatchTarget ?? 0) / PLANT.totalCapacity) * 100}%` }} title="급전지시" />
          </div>
          <Sparkline values={powerHist} width={300} height={44} color="#facc15" min={0} max={PLANT.totalCapacity} />
          <div className="kv-grid">
            <div className="kv">
              <label>KPX 급전지시</label>
              <b>{fmt(s?.dispatchTarget, 0)}</b>
              <small>MW</small>
            </div>
            <div className="kv">
              <label>무효전력</label>
              <b>{fmt(s?.totalReactive, 1)}</b>
              <small>MVar</small>
            </div>
            <div className="kv">
              <label>금일 누적 발전량</label>
              <b>{fmt(s?.totalEnergy, 1)}</b>
              <small>MWh</small>
            </div>
            <div className="kv">
              <label>총 발전 방류량</label>
              <b>{fmt(s?.totalFlow, 1)}</b>
              <small>m³/s</small>
            </div>
          </div>
          <ul className="unit-rows">
            {s?.units.map((u) => {
              const alarm = unitLevel(s, u) === 'alarm';
              return (
                <li key={u.id} className={alarm ? 'alarm' : ''} onClick={onEnter}>
                  <span className="dot" style={{ background: unitColor(s, u) }} />
                  <b>{u.id}호기</b>
                  <em>{STATUS_LABEL[u.status]}</em>
                  <span className="mw">{fmt(u.activePower, 1)} MW</span>
                  <span className="rpm">{fmt(u.rpm, 1)} rpm</span>
                </li>
              );
            })}
          </ul>
          <button className="primary wide" onClick={onEnter}>
            발전소 내부 보기 →
          </button>
        </div>
        <AlarmPanel snapshot={s} max={4} />
      </aside>
    </>
  );
}
