import { useEffect, useRef, useState } from 'react';
import maplibregl, { type FillExtrusionLayerSpecification, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { SITES, SITE_IDS, type SiteId } from '@hydro/shared';
import type { CameraPreset, DamLayer, SiteMap } from './damFrame';
import { chungjuMap } from './sites/chungju';
import { soyangMap } from './sites/soyang';
import { paldangMap } from './sites/paldang';
import { registerDemProtocol } from './demProtocol';

registerDemProtocol();
import { dataSources } from '../data/source';
import { fmt, unitLevel } from '../ui/format';

type Basemap = 'satellite' | 'dark';

export const SITE_MAPS: Record<SiteId, SiteMap> = { chungju: chungjuMap, soyang: soyangMap, paldang: paldangMap };

/** 첫 화면: 한반도 남부 전체 */
const NATIONAL: CameraPreset = { center: [127.75, 36.35], zoom: 6.45, pitch: 20, bearing: 0 };
/** 이 줌보다 멀면 전국 보기 (작은 툴팁, 호수 라벨 숨김) */
const FAR_ZOOM = 11;

/** 전국 보기에서 툴팁이 겹치지 않도록 남쪽 댐부터 번갈아 아래쪽에 단다 */
const BELOW = new Set(
  [...SITE_IDS].sort((a, b) => SITES[a].geo.axis[0][1] - SITES[b].geo.axis[0][1]).filter((_, i) => i % 2 === 0),
);

const style: StyleSpecification = {
  version: 8,
  sources: {
    satellite: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 17,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    dark: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
      attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors',
    },
    darkLabels: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
    },
    labels: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 16,
      attribution: 'Labels © Esri',
    },
    terrain: {
      type: 'raster-dem',
      // dem:// = 스파이크 제거 후 사용 (demProtocol.ts). z14·15 타일은 오류 픽셀이 많고 원본 해상도(SRTM 30m)도 z13과 같아 z13까지만 받는다
      tiles: ['dem://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 13,
      encoding: 'terrarium',
      attribution: 'Terrain: Mapzen / AWS Terrain Tiles',
    },
    // 건물 외곽선·높이 (OpenStreetMap 기반 벡터 타일, 키 불필요). 출처 표시는 TileJSON에 포함
    buildings: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b1220' } },
    { id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-saturation': -0.15, 'raster-contrast': 0.05 } },
    { id: 'dark', type: 'raster', source: 'dark', layout: { visibility: 'none' } },
    { id: 'dark-labels', type: 'raster', source: 'darkLabels', layout: { visibility: 'none' } },
    { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
  ],
  terrain: { source: 'terrain', exaggeration: 1 },
  sky: {
    'sky-color': '#7fb0e0',
    'horizon-color': '#dbe8f5',
    'fog-color': '#cddcea',
    'sky-horizon-blend': 0.7,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.6,
    'atmosphere-blend': 0.6,
  },
};

interface Props {
  active: boolean;
  /** 선택된 댐 (null = 전국 보기) */
  focus: SiteId | null;
  onFocus: (site: SiteId | null) => void;
  onEnter: () => void;
}

const hitLayer = (id: SiteId) => `hit-${id}`;

/** 주변 건물 입체 표시. 댐 클릭 영역과 겹치는 건물은 댐 3D 모델과 중복되므로 제외한다 */
const buildingLayer: FillExtrusionLayerSpecification = {
  id: 'buildings-3d',
  type: 'fill-extrusion',
  source: 'buildings',
  'source-layer': 'building',
  minzoom: 13,
  filter: [
    'all',
    ['!=', ['get', 'hide_3d'], true],
    ['>', ['distance', { type: 'MultiPolygon', coordinates: SITE_IDS.map((id) => [SITE_MAPS[id].hit]) }], 0],
  ],
  paint: {
    // 높을수록 밝고 푸르게
    'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 5], 0, '#cfc8bc', 20, '#d5d8dc', 80, '#b4c6da'],
    // 확대하면서 바닥에서 솟아오른다
    'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['coalesce', ['get', 'render_height'], 5]],
    'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, ['coalesce', ['get', 'render_min_height'], 0]],
    'fill-extrusion-opacity': 0.92,
  },
};

export function MapView({ active, focus, onFocus, onEnter }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layersRef = useRef<DamLayer[]>([]);
  const markerEls = useRef<Partial<Record<SiteId, HTMLDivElement>>>({});
  const lakeEls = useRef<Partial<Record<SiteId, HTMLDivElement>>>({});
  const layerById = useRef<Partial<Record<SiteId, DamLayer>>>({});
  const cb = useRef({ onEnter, onFocus, focus });
  cb.current = { onEnter, onFocus, focus };
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>('satellite');
  const [terrain, setTerrain] = useState(true);
  const [hover, setHover] = useState<SiteId | null>(null);
  const [far, setFar] = useState(true);
  /** 나중에 만들어지는 3D 모델이 현재 화면 상태를 바로 반영하도록 */
  const live = useRef({ active, terrain });
  live.current = { active, terrain };

  // ── 지도 생성 (1회): 모든 댐 모델·클릭 영역·툴팁을 한 지도에 올린다 ──
  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style,
      ...NATIONAL,
      maxPitch: 80,
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;
    // 출처 표시는 처음부터 접힌 상태(ⓘ 아이콘만)로 — MapLibre 기본은 첫 드래그 전까지 펼쳐져 있다
    map.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map; // 디버그용
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    const updateFar = () => setFar(map.getZoom() < FAR_ZOOM);
    map.on('zoom', updateFar);

    /** 댐 모델 클릭: 선택된 댐이면 발전소 내부로, 아니면 그 댐으로 이동 */
    const clickDam = (id: SiteId) => {
      if (cb.current.focus !== id) return cb.current.onFocus(id);
      map.once('moveend', () => cb.current.onEnter());
      map.flyTo({ ...SITE_MAPS[id].views.enter, duration: 2200, essential: true });
    };

    let alive = true;
    const layers = new Map<SiteId, DamLayer>();
    /** 3D 댐 모델 1개 생성 + 현재 상태(선택 댐·화면·지형) 반영 */
    const addDamLayer = (id: SiteId) => {
      const layer = SITE_MAPS[id].createLayer(() => dataSources[id].snapshot);
      layersRef.current.push(layer);
      layers.set(id, layer);
      layerById.current[id] = layer;
      map.addLayer(layer);
      const show = !cb.current.focus || cb.current.focus === id;
      map.setLayoutProperty(layer.id, 'visibility', show ? 'visible' : 'none');
      layer.setActive(live.current.active && show);
      if (!live.current.terrain) layer.setTerrain(false);
    };

    // 스타일이 준비되면 바로 툴팁·클릭 영역을 올린다 ('load'는 지형 타일까지 기다려서 느리다)
    let started = false;
    const start = () => {
      if (started || !alive) return;
      started = true;
      for (const id of SITE_IDS) {
        const site = SITE_MAPS[id];
        const P = SITES[id];

        map.addSource(hitLayer(id), {
          type: 'geojson',
          data: { type: 'Feature', properties: { name: P.short }, geometry: { type: 'Polygon', coordinates: [site.hit] } },
          attribution: 'Dam geometry © OpenStreetMap contributors',
        });
        map.addLayer({ id: `${hitLayer(id)}-fill`, type: 'fill', source: hitLayer(id), paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0 } });
        map.addLayer({ id: `${hitLayer(id)}-line`, type: 'line', source: hitLayer(id), paint: { 'line-color': '#7dd3fc', 'line-width': 2, 'line-opacity': 0, 'line-dasharray': [2, 1] } });

        // 댐 툴팁 (명칭·출력·호기 상태). 클릭하면 그 댐으로 이동
        const wrap = document.createElement('div');
        wrap.className = `dam-mk${BELOW.has(id) ? ' below' : ''}`;
        const m = document.createElement('div');
        m.className = 'dam-marker';
        m.addEventListener('click', (e) => {
          e.stopPropagation();
          cb.current.onFocus(id);
        });
        wrap.append(Object.assign(document.createElement('i'), { className: 'dm-pin' }), m);
        markerEls.current[id] = wrap;
        new maplibregl.Marker({ element: wrap, anchor: 'center' }).setLngLat(site.markerAt).addTo(map);

        const lake = document.createElement('div');
        lake.className = 'lake-label';
        lake.innerHTML = `${P.reservoir.name}<small>총저수량 ${P.reservoir.totalStorage}억 m³</small>`;
        lakeEls.current[id] = lake;
        new maplibregl.Marker({ element: lake }).setLngLat(P.geo.reservoirLabel).addTo(map);
      }
      // 지형에 깔리는 레이어(클릭 영역) 위, 댐 모델 아래에 둔다
      map.addLayer(buildingLayer);

      // 댐 모델 피킹 (호버·클릭): 3D 모델 메시와 화면 광선의 교차로 판정
      // 댐을 선택한 동안은 그 댐만 (다른 댐은 숨김 상태라 피킹하지 않음)
      const pickAt = (x: number, y: number): SiteId | null =>
        SITE_IDS.find((id) => (!cb.current.focus || cb.current.focus === id) && !!layers.get(id)?.pick(x, y)) ?? null;
      let raf = 0;
      let cur: SiteId | null = null;
      map.on('mousemove', (e) => {
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const id = map.isMoving() ? null : pickAt(e.point.x, e.point.y);
          if (id === cur) return;
          cur = id;
          map.getCanvas().style.cursor = id ? 'pointer' : '';
          setHover(id);
        });
      });
      map.on('mouseout', () => {
        cur = null;
        map.getCanvas().style.cursor = '';
        setHover(null);
      });
      map.on('click', (e) => {
        const id = pickAt(e.point.x, e.point.y);
        if (id) clickDam(id);
      });
      updateFar();
      setReady(true);

      // 3D 댐 모델은 첫 화면을 그린 뒤 선택한 댐부터 하나씩 만든다 (지오메트리·텍스처 생성 비용을 여러 프레임에 나눔)
      const order = [...SITE_IDS].sort((a, b) => Number(b === cb.current.focus) - Number(a === cb.current.focus));
      const next = () => {
        const id = order.shift();
        if (!id || !alive) return;
        addDamLayer(id);
        setTimeout(next, 16);
      };
      requestAnimationFrame(() => setTimeout(next, 0));
    };
    map.once('style.load', start);
    map.once('load', start);

    return () => {
      alive = false;
      map.remove();
    };
  }, []);

  // ── 선택 댐이 바뀌면 그 댐(또는 전국)으로 비행 ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !active) return;
    if (focus) map.flyTo({ ...SITE_MAPS[focus].views.overview, duration: 3200, essential: true });
    else map.flyTo({ ...NATIONAL, duration: 2600, essential: true });
  }, [focus, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 댐 선택 시 다른 댐의 3D 모델·클릭 영역·툴팁·호수 라벨을 숨기고 렌더링하지 않는다 (전국 화면에서는 모두 표시) ──
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const id of SITE_IDS) {
      const show = !focus || focus === id;
      const layer = layerById.current[id];
      const vis = show ? 'visible' : 'none';
      if (layer) {
        map.setLayoutProperty(layer.id, 'visibility', vis);
        layer.setActive(active && show);
      }
      map.setLayoutProperty(`${hitLayer(id)}-fill`, 'visibility', vis);
      map.setLayoutProperty(`${hitLayer(id)}-line`, 'visibility', vis);
      for (const e of [markerEls.current[id], lakeEls.current[id]]) if (e) e.style.display = show ? '' : 'none';
    }
  }, [focus, active, ready]);

  // ── 화면 전환 시 렌더 루프 on/off ──
  useEffect(() => {
    const map = mapRef.current;
    if (active && map && ready) {
      map.resize();
      map.easeTo({ ...(focus ? SITE_MAPS[focus].views.overview : NATIONAL), duration: 1600 });
    }
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    for (const id of SITE_IDS) {
      const on = hover === id && !far;
      map.setPaintProperty(`${hitLayer(id)}-fill`, 'fill-opacity', on ? 0.12 : 0);
      map.setPaintProperty(`${hitLayer(id)}-line`, 'line-opacity', on ? 0.9 : 0);
    }
  }, [hover, far, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer('satellite')) return;
    map.setLayoutProperty('satellite', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
    map.setLayoutProperty('dark', 'visibility', basemap === 'dark' ? 'visible' : 'none');
    map.setLayoutProperty('dark-labels', 'visibility', basemap === 'dark' ? 'visible' : 'none');
    map.setLayoutProperty('labels', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getSource('terrain')) return;
    map.setTerrain(terrain ? { source: 'terrain', exaggeration: 1 } : null);
    layersRef.current.forEach((l) => l.setTerrain(terrain));
  }, [terrain]);

  // ── 툴팁 실시간 갱신 (전 댐) ──
  const snaps = SITE_IDS.map((id) => dataSources[id].snapshot);
  useEffect(() => {
    for (const id of SITE_IDS) {
      const wrap = markerEls.current[id];
      const snap = dataSources[id].snapshot;
      if (!wrap || !snap) continue;
      const P = SITES[id];
      const selected = focus === id && !far;
      wrap.classList.toggle('far', !selected);
      wrap.classList.toggle('sel', focus === id);
      const alarms = snap.alarms.filter((a) => a.level === 'alarm').length;
      const units = snap.units
        .map((u) => {
          const lv = unitLevel(snap, u);
          return `<i class="dot ${u.status.toLowerCase()}${lv === 'normal' ? '' : ' ' + lv}" title="${u.id}호기"></i>`;
        })
        .join('');
      const cta = selected ? '댐 모델을 클릭하면 발전소 내부로 →' : `클릭하여 ${P.short}으로 이동 →`;
      (wrap.lastElementChild as HTMLDivElement).innerHTML = `
        <div class="dm-title">${P.name} ${alarms ? `<span class="dm-alarm">경보 ${alarms}</span>` : ''}</div>
        <div class="dm-power"><b>${fmt(snap.totalPower, 1)}</b> MW <span>/ ${P.totalCapacity} MW</span></div>
        <div class="dm-units">${units}</div>
        <div class="dm-cta">${cta}</div>`;
    }
  }, [...snaps, focus, far, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const fly = (p: CameraPreset) => mapRef.current?.flyTo({ ...p, duration: 1500 });
  const hint =
    hover && !far ? (hover === focus ? '클릭하면 발전소 내부(수차실)로 이동합니다' : `클릭하면 ${SITES[hover].short}으로 이동합니다`) : null;

  return (
    <div className={`map-wrap${far ? ' far' : ''}`}>
      <div ref={el} className="map" />
      <div className="map-toolbar">
        <button className={basemap === 'satellite' ? 'on' : ''} onClick={() => setBasemap('satellite')}>위성</button>
        <button className={basemap === 'dark' ? 'on' : ''} onClick={() => setBasemap('dark')}>다크</button>
        <span className="sep" />
        <button className={terrain ? 'on' : ''} onClick={() => setTerrain((t) => !t)}>3D 지형</button>
        <button onClick={() => (focus ? onFocus(null) : fly(NATIONAL))}>전국</button>
        <button disabled={!focus} onClick={() => focus && fly(SITE_MAPS[focus].views.overview)}>정면</button>
        <button disabled={!focus} onClick={() => focus && fly(SITE_MAPS[focus].views.side)}>{focus ? SITE_MAPS[focus].sideLabel : '측면'}</button>
      </div>
      {hint && <div className="map-hint">{hint}</div>}
      {!hint && !focus && <div className="map-hint">댐 툴팁을 클릭하면 해당 댐으로 이동합니다</div>}
      {focus && dataSources[focus].mode === 'connecting' && <div className="map-hint">데이터 연결 중…</div>}
    </div>
  );
}
