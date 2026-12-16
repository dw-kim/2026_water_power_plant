import { SIM_SPEEDS, SITES, SITE_IDS, type PlantSnapshot, type SiteId } from '@hydro/shared';
import type { ConnectionMode, dataSources } from '../data/source';
import { fmt, fmtTime } from './format';

interface Props {
  view: 'map' | 'plant';
  focus: SiteId | null;
  sources: typeof dataSources;
  mode: ConnectionMode;
  onFocus: (site: SiteId | null) => void;
  onBack: () => void;
}

/** 전국 보기: 전 댐 합계 / 댐 선택: 그 댐 값 */
function kpis(focus: SiteId | null, sources: typeof dataSources) {
  const snaps = (focus ? [sources[focus].snapshot] : SITE_IDS.map((id) => sources[id].snapshot)).filter(Boolean) as PlantSnapshot[];
  if (!snaps.length) return null;
  const sum = (f: (s: PlantSnapshot) => number) => snaps.reduce((t, s) => t + f(s), 0);
  return {
    power: sum((s) => s.totalPower),
    dispatch: sum((s) => s.dispatchTarget),
    freq: snaps[0].gridFrequency,
    alarms: sum((s) => s.alarms.filter((a) => a.level === 'alarm').length),
    warns: sum((s) => s.alarms.filter((a) => a.level === 'warn').length),
    ts: Math.max(...snaps.map((s) => s.ts)),
  };
}

const MODE_LABEL: Record<ConnectionMode, string> = {
  connecting: '연결 중',
  live: '실시간 서버',
  local: '로컬 시뮬레이션',
};

export function TopBar({ view, focus, sources, mode, onFocus, onBack }: Props) {
  const k = kpis(focus, sources);
  const alarms = k?.alarms ?? 0;
  const warns = k?.warns ?? 0;
  // 배속: 댐 선택 시 그 댐, 전국 화면에서는 모든 댐에 적용
  const speedSites = focus ? [focus] : SITE_IDS;
  const speed = sources[speedSites[0]].snapshot?.simSpeed ?? 1;
  const setSpeed = (v: number) => speedSites.forEach((id) => sources[id].send({ type: 'speed', speed: v }));
  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="26" height="26">
          <rect width="32" height="32" rx="7" fill="#0f2238" />
          <path d="M6 22c3 0 3-2 6-2s3 2 6 2 3-2 6-2 2 1 2 1" stroke="#38bdf8" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          <path d="M17 5l-5 9h4l-2 7 6-10h-4l2-6z" fill="#facc15" />
        </svg>
        <div>
          <b>HYDRO TWIN</b>
          <span>{focus ? SITES[focus].short : 'K-water 다목적댐'} 수력발전 디지털트윈</span>
        </div>
      </div>
      <div className="site-switch" role="tablist" aria-label="댐 선택">
        <button role="tab" aria-selected={!focus} className={!focus ? 'on' : ''} onClick={() => onFocus(null)}>
          전국
        </button>
        {SITE_IDS.map((id: SiteId) => (
          <button key={id} role="tab" aria-selected={id === focus} className={id === focus ? 'on' : ''} onClick={() => onFocus(id)}>
            {SITES[id].short}
          </button>
        ))}
      </div>
      <nav className="crumbs">
        <button className={view === 'map' && !focus ? 'cur' : ''} onClick={() => onFocus(null)}>
          전국 지도
        </button>
        {focus && (
          <>
            <span>›</span>
            <button className={view === 'map' ? 'cur' : ''} onClick={onBack}>
              {SITES[focus].short}
            </button>
          </>
        )}
        {view === 'plant' && (
          <>
            <span>›</span>
            <button className="cur">발전소 내부 · 수차실</button>
          </>
        )}
      </nav>
      <div className="top-kpis">
        <div>
          <label>총 발전출력</label>
          <b>{fmt(k?.power, 1)}</b>
          <small>MW</small>
        </div>
        <div>
          <label>급전지시</label>
          <b>{fmt(k?.dispatch, 0)}</b>
          <small>MW</small>
        </div>
        <div>
          <label>계통 주파수</label>
          <b>{fmt(k?.freq, 3)}</b>
          <small>Hz</small>
        </div>
        <div className={alarms ? 'bad' : warns ? 'warn' : ''}>
          <label>경보 / 주의</label>
          <b>
            {alarms} / {warns}
          </b>
        </div>
      </div>
      <div className="top-right">
        <div className="site-switch speed-switch" role="group" aria-label="시뮬레이션 배속" title="실제 1초에 진행하는 시뮬레이션 시간">
          {SIM_SPEEDS.map((v) => (
            <button key={v} className={v === speed ? 'on' : ''} onClick={() => setSpeed(v)}>
              {v}s
            </button>
          ))}
        </div>
        <span className={`mode ${mode}`}>
          <i />
          {MODE_LABEL[mode]}
        </span>
        <span className="clock">{k ? fmtTime(k.ts) : '--:--:--'}</span>
      </div>
    </header>
  );
}
