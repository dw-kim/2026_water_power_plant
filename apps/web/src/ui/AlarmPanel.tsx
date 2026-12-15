import type { PlantSnapshot } from '@hydro/shared';
import { fmt, fmtTime } from './format';

export function AlarmPanel({ snapshot, max = 6 }: { snapshot: PlantSnapshot | null; max?: number }) {
  const alarms = snapshot?.alarms ?? [];
  const events = snapshot?.events ?? [];
  return (
    <div className="card alarms">
      <h3>
        경보 <span className="count">{alarms.length}</span>
      </h3>
      {alarms.length === 0 && <div className="empty">활성 경보 없음 · 전 설비 정상</div>}
      <ul className="alarm-list">
        {alarms.slice(0, max).map((a) => (
          <li key={a.id} className={a.level}>
            <span className="badge">{a.level === 'alarm' ? '경보' : '주의'}</span>
            <span className="msg">{a.message}</span>
            <b>
              {fmt(a.value, a.unitOfMeasure === 'Hz' ? 2 : 1)}
              <small>{a.unitOfMeasure}</small>
            </b>
          </li>
        ))}
      </ul>
      <h3 className="sub">운전 이벤트</h3>
      <ul className="event-list">
        {events.slice(0, max + 2).map((e, i) => (
          <li key={`${e.ts}-${i}`} className={e.kind}>
            <time>{fmtTime(e.ts)}</time>
            <span>{e.message}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
