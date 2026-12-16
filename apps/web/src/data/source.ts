import { useSyncExternalStore } from 'react';
import { HydroSimulator, SITES, SITE_IDS, type ClientMessage, type PlantSnapshot, type ServerMessage, type SiteId } from '@hydro/shared';
import { SITE_ID } from '../site';

/** 빌드 옵션: VITE_STATIC=true → 서버 없이 로컬 시뮬레이터, VITE_WS_URL → 외부 데이터 서버 주소 */
const STATIC = import.meta.env.VITE_STATIC === 'true' && !import.meta.env.VITE_WS_URL;
const WS_URL: string | undefined = import.meta.env.VITE_WS_URL;

export type ConnectionMode = 'connecting' | 'live' | 'local';

const HISTORY = 300;

/**
 * 실시간 데이터 소스 (사이트마다 1개)
 *  1) 데이터 서버(WebSocket /ws)에 접속 → 'live'
 *  2) 접속 실패 시 브라우저 내장 시뮬레이터로 동작 → 'local' (10초마다 서버 재접속 시도)
 */
class DataSource {
  snapshot: PlantSnapshot | null = null;
  history: PlantSnapshot[] = [];
  mode: ConnectionMode = 'connecting';

  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private localSim: HydroSimulator | null = null;
  private localTimer: number | null = null;
  private version = 0;

  constructor(readonly site: SiteId) {
    this.connect();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.listeners.forEach((fn) => fn());
  }

  private push(snap: PlantSnapshot) {
    this.snapshot = snap;
    this.history.push(snap);
    if (this.history.length > HISTORY) this.history.shift();
    this.emit();
  }

  private connect() {
    // 정적 배포(GitHub Pages 등)에서는 데이터 서버가 없으므로 바로 브라우저 시뮬레이터 사용
    if (STATIC) {
      this.fallback();
      return;
    }
    const base = WS_URL || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const url = `${base}${base.includes('?') ? '&' : '?'}site=${this.site}`;
    let opened = false;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.fallback();
      return;
    }
    this.ws = ws;
    const timeout = window.setTimeout(() => {
      if (!opened) ws.close();
    }, 2500);
    ws.onopen = () => {
      opened = true;
      window.clearTimeout(timeout);
      this.stopLocal();
      this.mode = 'live';
      this.emit();
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data) as ServerMessage;
      if (msg.type === 'history') {
        this.history = msg.data.slice(-HISTORY);
        this.snapshot = this.history.at(-1) ?? null;
        this.emit();
      } else if (msg.type === 'snapshot') this.push(msg.data);
    };
    ws.onclose = () => {
      window.clearTimeout(timeout);
      this.ws = null;
      this.fallback();
    };
  }

  private fallback() {
    if (!this.localSim) {
      this.localSim = new HydroSimulator({ plant: SITES[this.site], autoFaults: true, autoDispatch: true });
      if (this.mode !== 'live') this.history = [];
    }
    this.mode = 'local';
    this.emit();
    if (this.localTimer === null) {
      this.localTimer = window.setInterval(() => this.push(this.localSim!.advance(1)), 1000);
      this.push(this.localSim.step(1));
    }
    if (!STATIC)
      window.setTimeout(() => {
        if (!this.ws) this.connect();
      }, 10000);
  }

  private stopLocal() {
    if (this.localTimer !== null) window.clearInterval(this.localTimer);
    this.localTimer = null;
    this.localSim = null;
  }

  send(msg: ClientMessage) {
    if (this.mode === 'live' && this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return;
    }
    if (!this.localSim) return;
    if (msg.type === 'dispatch') this.localSim.setDispatch(msg.mw);
    if (msg.type === 'inject') this.localSim.injectFault(msg.unit, msg.fault);
    if (msg.type === 'spill') this.localSim.setSpill(msg.opening);
    if (msg.type === 'speed') this.localSim.setSpeed(msg.speed);
  }
}

export const dataSources = Object.fromEntries(SITE_IDS.map((id) => [id, new DataSource(id)])) as Record<SiteId, DataSource>;

/** 현재 선택된 사이트의 데이터 소스 */
export const currentSource = () => dataSources[SITE_ID];

let allVersion = 0;
const allListeners = new Set<() => void>();
for (const ds of Object.values(dataSources))
  ds.subscribe(() => {
    allVersion++;
    allListeners.forEach((fn) => fn());
  });
const subscribeAll = (fn: () => void) => {
  allListeners.add(fn);
  return () => allListeners.delete(fn);
};

/** 전 사이트 실시간 데이터 (어느 사이트든 갱신되면 다시 그린다) */
export function useAllPlantData() {
  useSyncExternalStore(subscribeAll, () => allVersion);
  return dataSources;
}

/** 현재 사이트 데이터 */
export function plantData(site: SiteId = SITE_ID) {
  const ds = dataSources[site];
  return { snapshot: ds.snapshot, history: ds.history, mode: ds.mode };
}
