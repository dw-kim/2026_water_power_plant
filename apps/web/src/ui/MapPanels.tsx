import { useEffect, useState } from 'react';
import { SITES, SITE_IDS, levelOf, type PlantSnapshot, type SiteId } from '@hydro/shared';
import { PLANT, PLANT_TAGS } from '../site';
import { currentSource, type dataSources } from '../data/source';
import { Sparkline } from './Sparkline';
import { AlarmPanel } from './AlarmPanel';
import { LEVEL_COLOR, STATUS_LABEL, fmt, unitColor, unitLevel } from './format';

interface Props {
  snapshot: PlantSnapshot | null;
  history: PlantSnapshot[];
  onEnter: () => void;
  onBack: () => void;
}

/** 저수지 수위 게이지 (저수위 ~ 댐 마루) */
function LevelGauge({ level }: { level: number }) {
  const lo = Math.floor((PLANT.reservoir.lowWL - 10) / 10) * 10;
  const hi = PLANT.dam.crestEL;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return (
    <div className="gauge">
      <div className="gauge-water" style={{ height: `${pct(level)}%` }} />
      {[
        { v: PLANT.reservoir.floodWL, t: `홍수위 ${PLANT.reservoir.floodWL}`, c: '#ef4444' },
        { v: PLANT.reservoir.normalWL, t: `만수위 ${PLANT.reservoir.normalWL}`, c: '#f59e0b' },
        { v: PLANT.reservoir.lowWL, t: `저수위 ${PLANT.reservoir.lowWL}`, c: '#94a3b8' },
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
  // 화면에 처음 들어올 때만 현재 수문 개도로 맞추고, 그 뒤로는 사용자가 정한 값을 유지한다
  const [draft, setDraft] = useState<number | null>(null);
  const hasSnap = !!snapshot;
  useEffect(() => {
    if (hasSnap && draft === null) setDraft(Math.round(snapshot!.spillGate));
  }, [hasSnap]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = draft ?? Math.round(snapshot?.spillGate ?? 0);
  return (
    <div className="card sim">
      <h3>방류량 제어 시뮬레이터</h3>
      <div className="kv-grid">
        <div className="kv">
          <label>수문 개도 ({PLANT.spillway.gates}문 평균)</label>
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
          <input type="range" min={0} max={100} step={1} value={open} onChange={(e) => setDraft(Number(e.target.value))} />
          <b>{open}</b>
          <button
            onClick={() => {
              currentSource().send({ type: 'spill', opening: open });
            }}
          >
            지시
          </button>
        </div>
      </label>
      <p className="note">※ 가상 데이터. 수문은 0.5%/s 속도로 움직이며 지도 위 방류 애니메이션에 반영됩니다.</p>
    </div>
  );
}

/** 전국 보기: 댐 목록 (클릭하면 해당 댐으로 이동) */
export function OverviewPanels({ sources, onFocus }: { sources: typeof dataSources; onFocus: (id: SiteId) => void }) {
  const snaps = SITE_IDS.map((id) => sources[id].snapshot);
  const total = snaps.reduce((t, s) => t + (s?.totalPower ?? 0), 0);
  const cap = SITE_IDS.reduce((t, id) => t + SITES[id].totalCapacity, 0);
  return (
    <aside className="panel left">
      <div className="card">
        <h3>수력발전 현황 (전국)</h3>
        <div className="big-kpi">
          <b>{fmt(total, 1)}</b>
          <span>MW</span>
          <em>/ {cap} MW</em>
        </div>
        <div className="bar">
          <i style={{ width: `${(total / cap) * 100}%` }} />
        </div>
      </div>
      <div className="card">
        <h3>댐 목록</h3>
        <ul className="site-cards">
          {SITE_IDS.map((id) => {
            const P = SITES[id];
            const s = sources[id].snapshot;
            const alarms = s?.alarms.filter((a) => a.level === 'alarm').length ?? 0;
            return (
              <li key={id} className={alarms ? 'alarm' : ''} onClick={() => onFocus(id)}>
                <div className="sc-top">
                  <b>{P.short}</b>
                  <span>{P.dam.type}</span>
                </div>
                <div className="sc-mw">
                  {fmt(s?.totalPower, 1)}
                  <small> / {P.totalCapacity} MW</small>
                  {alarms > 0 && <em className="dm-alarm">경보 {alarms}</em>}
                </div>
                <div className="sc-units">
                  {s?.units.map((u) => <span key={u.id} className="dot" style={{ background: unitColor(s, u) }} title={`${u.id}호기 ${STATUS_LABEL[u.status]}`} />)}
                  <small>
                    {P.reservoir.name} EL.{fmt(s?.upstreamLevel, 2)}m · {P.unit.capacity}MW × {P.unit.count}기
                  </small>
                </div>
                <div className="sc-cta">클릭하여 {P.short}으로 이동 →</div>
              </li>
            );
          })}
        </ul>
        <p className="note">※ 지도 위 댐 툴팁을 클릭해도 이동합니다. 이동한 뒤 댐 모델을 클릭하면 발전소 내부로 들어갑니다.</p>
      </div>
    </aside>
  );
}

export function MapPanels({ snapshot, history, onEnter, onBack }: Props) {
  const s = snapshot;
  const powerHist = history.map((h) => h.totalPower);
  return (
    <>
      <aside className="panel left">
        <div className="card">
          <h3>
            {PLANT.short} 개요
            <button className="link" onClick={onBack}>← 전국 지도</button>
          </h3>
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
