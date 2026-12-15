import type { PlantSnapshot } from '@hydro/shared';
import type { ConnectionMode } from '../data/source';
import { fmt, fmtTime } from './format';

interface Props {
  view: 'map' | 'plant';
  snapshot: PlantSnapshot | null;
  mode: ConnectionMode;
  onBack: () => void;
}

const MODE_LABEL: Record<ConnectionMode, string> = {
  connecting: '연결 중',
  live: '실시간 서버',
  local: '로컬 시뮬레이션',
};

export function TopBar({ view, snapshot, mode, onBack }: Props) {
  const alarms = snapshot?.alarms.filter((a) => a.level === 'alarm').length ?? 0;
  const warns = snapshot?.alarms.filter((a) => a.level === 'warn').length ?? 0;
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
          <span>충주댐 수력발전 디지털트윈</span>
        </div>
      </div>
      <nav className="crumbs">
        <button className={view === 'map' ? 'cur' : ''} onClick={onBack}>
          지도 · 충주댐
        </button>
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
          <b>{fmt(snapshot?.totalPower, 1)}</b>
          <small>MW</small>
        </div>
        <div>
          <label>급전지시</label>
          <b>{fmt(snapshot?.dispatchTarget, 0)}</b>
          <small>MW</small>
        </div>
        <div>
          <label>계통 주파수</label>
          <b>{fmt(snapshot?.gridFrequency, 3)}</b>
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
        <span className={`mode ${mode}`}>
          <i />
          {MODE_LABEL[mode]}
        </span>
        <span className="clock">{snapshot ? fmtTime(snapshot.ts) : '--:--:--'}</span>
      </div>
    </header>
  );
}
