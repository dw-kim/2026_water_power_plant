/**
 * 실시간 데이터 서버
 *
 * 지금은 HydroSimulator가 데이터를 만들지만, 실제 운영 시에는 이 자리에
 * SCADA/OPC-UA/MQTT 수집기를 붙여 같은 PlantSnapshot 형식으로 내보내면 됩니다.
 *
 *   ws://localhost:8787/ws?site=chungju|soyang|paldang   (사이트마다 별도 시뮬레이터, 기본 chungju)
 *     ← { type: 'history', data: PlantSnapshot[] }   (접속 직후 1회)
 *     ← { type: 'snapshot', data: PlantSnapshot }    (1초 주기)
 *     → { type: 'dispatch', mw }                     (급전지시 변경)
 *     → { type: 'inject', unit, fault }              (이상 이벤트 주입 - 시뮬레이션 전용)
 */
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { DEFAULT_SITE, HydroSimulator, SITES, SITE_IDS, isSiteId, type ClientMessage, type PlantSnapshot, type ServerMessage, type SiteId } from '@hydro/shared';

const PORT = Number(process.env.PORT ?? 8787);
const TICK_MS = 1000;
const HISTORY = 300;

interface Site {
  sim: HydroSimulator;
  history: PlantSnapshot[];
  clients: Set<WebSocket>;
}
const sites = Object.fromEntries(
  SITE_IDS.map((id) => [id, { sim: new HydroSimulator({ plant: SITES[id], autoFaults: true, autoDispatch: true }), history: [] as PlantSnapshot[], clients: new Set<WebSocket>() } satisfies Site]),
) as Record<SiteId, Site>;

const siteOf = (rawUrl: string | undefined): SiteId => {
  const v = new URL(rawUrl ?? '/', 'http://localhost').searchParams.get('site');
  return isSiteId(v) ? v : DEFAULT_SITE;
};

const http = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (path === '/api/snapshot') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(sites[siteOf(req.url)].history.at(-1) ?? null));
    return;
  }
  if (path === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, clients: wss.clients.size }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ server: http, path: '/ws' });

const send = (ws: WebSocket, msg: ServerMessage) => {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};

wss.on('connection', (ws, req) => {
  const site = sites[siteOf(req.url)];
  const { sim } = site;
  site.clients.add(ws);
  ws.on('close', () => site.clients.delete(ws));
  // 이력은 트렌드 표시용이므로 알람/이벤트 목록은 빼고 보낸다 (용량 절감)
  send(ws, { type: 'history', data: site.history.map((s) => ({ ...s, alarms: [], events: [] })) });
  ws.on('message', (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type === 'dispatch' && Number.isFinite(msg.mw)) sim.setDispatch(msg.mw);
    if (msg.type === 'inject' && Number.isInteger(msg.unit)) sim.injectFault(msg.unit, msg.fault);
    if (msg.type === 'spill' && Number.isFinite(msg.opening)) sim.setSpill(msg.opening);
    if (msg.type === 'speed' && Number.isFinite(msg.speed)) sim.setSpeed(msg.speed);
  });
});

setInterval(() => {
  for (const site of Object.values(sites)) {
    const snap = site.sim.advance(TICK_MS / 1000); // 배속만큼 진행
    site.history.push(snap);
    if (site.history.length > HISTORY) site.history.shift();
    const payload = JSON.stringify({ type: 'snapshot', data: snap } satisfies ServerMessage);
    for (const ws of site.clients) if (ws.readyState === WebSocket.OPEN) ws.send(payload);
  }
}, TICK_MS);

http.listen(PORT, () => {
  console.log(`[hydro-server] 수력발전 디지털트윈 데이터 서버  ws://localhost:${PORT}/ws?site=${SITE_IDS.join('|')}`);
});
