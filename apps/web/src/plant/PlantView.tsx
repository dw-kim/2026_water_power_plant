import { useEffect, useRef, useState } from 'react';
import { FAULT_LABEL, type FaultKind, type PlantSnapshot } from '@hydro/shared';
import { PLANT } from '../site';
import { PlantScene, VIEWS, type ViewName } from './PlantScene';
import { UnitPanel } from '../ui/UnitPanel';
import { TrendChart } from '../ui/TrendChart';
import { AlarmPanel } from '../ui/AlarmPanel';
import { currentSource } from '../data/source';
import { STATUS_LABEL, fmt, unitColor, unitLevel } from '../ui/format';

interface Props {
  snapshot: PlantSnapshot | null;
  history: PlantSnapshot[];
  onBack: () => void;
}

export function PlantView({ snapshot, history, onBack }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<PlantScene | null>(null);
  const [selected, setSelected] = useState<number>(1);
  const [fault, setFault] = useState<FaultKind>('bearing');
  const [dispatch, setDispatch] = useState<number>(() => currentSource().snapshot?.dispatchTarget ?? PLANT.sim.initialDispatch);

  useEffect(() => {
    const scene = new PlantScene(el.current!, {
      onSelect: (u) => {
        if (u) setSelected(u);
        scene.select(u ?? null);
      },
    });
    sceneRef.current = scene;
    scene.setInsets(294, 446, 150);
    const snap = currentSource().snapshot;
    if (snap) scene.update(snap);
    return () => scene.dispose();
  }, []);

  useEffect(() => {
    if (snapshot) sceneRef.current?.update(snapshot);
  }, [snapshot]);

  const choose = (u: number) => {
    setSelected(u);
    sceneRef.current?.select(u);
  };

  return (
    <div className="plant-view">
      <div ref={el} className="plant-canvas" />

      <aside className="panel left narrow">
        <div className="card">
          <h3>발전 호기</h3>
          <ul className="unit-cards">
            {snapshot?.units.map((u) => {
              const lv = unitLevel(snapshot, u);
              const alarm = lv === 'alarm';
              const warn = lv === 'warn';
              const color = unitColor(snapshot, u);
              return (
                <li key={u.id} className={`${selected === u.id ? 'sel' : ''} ${alarm ? 'alarm' : warn ? 'warn' : ''}`} onClick={() => choose(u.id)}>
                  <div className="uc-top">
                    <b>{u.id}호기</b>
                    <span style={{ color }}>● {STATUS_LABEL[u.status]}{alarm ? ' · 경보' : warn ? ' · 주의' : ''}</span>
                  </div>
                  <div className="uc-mw">
                    {fmt(u.activePower, 1)}
                    <small> / {PLANT.unit.capacity} MW</small>
                  </div>
                  <div className="uc-bar">
                    <i style={{ width: `${(u.activePower / PLANT.unit.capacity) * 100}%`, background: color }} />
                  </div>
                  <div className="uc-sub">
                    {fmt(u.rpm, 1)} rpm · GV {fmt(u.guideVane, 0)}% · {fmt(u.flow, 0)} m³/s
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="btn-row">
            {(Object.keys(VIEWS) as ViewName[]).map((k) => (
              <button key={k} onClick={() => sceneRef.current?.setView(k)}>
                {VIEWS[k].label}
              </button>
            ))}
          </div>
          <div className="btn-row">
            <button onClick={onBack}>← 지도로 돌아가기</button>
          </div>
        </div>

        <div className="card sim">
          <h3>시뮬레이션 제어</h3>
          <label className="field">
            <span>KPX 급전지시 (MW)</span>
            <div className="inline">
              <input type="range" min={0} max={PLANT.totalCapacity} step={10} value={dispatch} onChange={(e) => setDispatch(Number(e.target.value))} />
              <b>{dispatch}</b>
              <button onClick={() => currentSource().send({ type: 'dispatch', mw: dispatch })}>지시</button>
            </div>
          </label>
          <label className="field">
            <span>{selected}호기 이상 이벤트 주입</span>
            <div className="inline">
              <select value={fault} onChange={(e) => setFault(e.target.value as FaultKind)}>
                {(Object.keys(FAULT_LABEL) as FaultKind[]).map((k) => (
                  <option key={k} value={k}>
                    {FAULT_LABEL[k]}
                  </option>
                ))}
              </select>
              <button className="danger" onClick={() => currentSource().send({ type: 'inject', unit: selected, fault })}>
                주입
              </button>
            </div>
          </label>
          <p className="note">※ 가상 데이터입니다. 실제 SCADA 연동 시 이 영역은 제거됩니다.</p>
        </div>
        <AlarmPanel snapshot={snapshot} max={3} />
      </aside>

      <aside className="panel right wide">
        <UnitPanel snapshot={snapshot} history={history} unitId={selected} />
      </aside>

      <div className="bottom-trend">
        <TrendChart history={history} selected={selected} onSelect={choose} />
      </div>
      <div className="scene-hint">드래그: 회전 · 휠: 확대 · 우클릭: 이동 · 설비 클릭: 호기 선택 · 회전 애니메이션은 실제의 1/2 속도</div>
    </div>
  );
}
