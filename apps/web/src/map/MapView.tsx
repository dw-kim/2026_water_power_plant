import { useEffect, useRef, useState } from 'react';
import maplibregl, { type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { PLANT, type PlantSnapshot } from '@hydro/shared';
import { createDamLayer, damFrame, type DamLayer } from './damLayer';
import { dataSource } from '../data/source';
import { fmt, unitLevel } from '../ui/format';

type Basemap = 'satellite' | 'dark';

const HIT = damFrame.rect(-damFrame.length / 2 - 10, damFrame.length / 2 + 10, -30, 210);

/** 기본 구도(정면): 하류 정면 상공에서 상류(충주호)를 바라본다. 좌측 발전소, 우측 여수로 */
const FRONT_DIR: [number, number] = [0.12, -1]; // 로컬 (u, w) 시선 방향
const OVERVIEW = {
  center: damFrame.toLngLat(20, 60),
  zoom: 16.35,
  pitch: 68,
  bearing: damFrame.bearingOf(...FRONT_DIR),
};
/** 측면 구도: 하류 좌안(북동쪽) 언덕에서 댐을 비스듬히 내려다본다 */
const PHOTO_DIR: [number, number] = [160, -210];
const SIDE = {
  center: damFrame.toLngLat(45, 40),
  zoom: 16.15,
  pitch: 62,
  bearing: damFrame.bearingOf(...PHOTO_DIR),
};
/** 인트로: 충주호 전체를 본 뒤 댐으로 접근 */
const INTRO = {
  center: damFrame.toLngLat(150, -900),
  zoom: 13.6,
  pitch: 45,
  bearing: damFrame.bearingOf(...FRONT_DIR) - 30,
};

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
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 15,
      encoding: 'terrarium',
      attribution: 'Terrain: Mapzen / AWS Terrain Tiles',
    },
    'dam-hit': {
      type: 'geojson',
      data: { type: 'Feature', properties: { name: '충주댐' }, geometry: { type: 'Polygon', coordinates: [HIT] } },
      attribution: 'Dam geometry © OpenStreetMap contributors',
    },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': '#0b1220' } },
    { id: 'satellite', type: 'raster', source: 'satellite', paint: { 'raster-saturation': -0.15, 'raster-contrast': 0.05 } },
    { id: 'dark', type: 'raster', source: 'dark', layout: { visibility: 'none' } },
    { id: 'dark-labels', type: 'raster', source: 'darkLabels', layout: { visibility: 'none' } },
    { id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
    { id: 'dam-hit-fill', type: 'fill', source: 'dam-hit', paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0 } },
    { id: 'dam-hit-line', type: 'line', source: 'dam-hit', paint: { 'line-color': '#7dd3fc', 'line-width': 2, 'line-opacity': 0, 'line-dasharray': [2, 1] } },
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
  snapshot: PlantSnapshot | null;
  onEnter: () => void;
}

export function MapView({ active, snapshot, onEnter }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layerRef = useRef<DamLayer | null>(null);
  const markerEl = useRef<HTMLDivElement | null>(null);
  const enterRef = useRef(onEnter);
  enterRef.current = onEnter;
  const [basemap, setBasemap] = useState<Basemap>('satellite');
  const [terrain, setTerrain] = useState(true);
  const [hover, setHover] = useState(false);

  // ── 지도 생성 (1회) ──
  useEffect(() => {
    const map = new maplibregl.Map({
      container: el.current!,
      style,
      ...INTRO,
      maxPitch: 80,
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: maplibregl.Map }).__map = map; // 디버그용
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    const enter = () => {
      map.once('moveend', () => enterRef.current());
      map.flyTo({
        center: damFrame.toLngLat(-30, 110),
        zoom: 17.9,
        pitch: 70,
        bearing: damFrame.bearingOf(...FRONT_DIR),
        duration: 2200,
        essential: true,
      });
    };

    map.on('load', () => {
      const layer = createDamLayer(() => dataSource.snapshot);
      layerRef.current = layer;
      map.addLayer(layer);

      // 댐 라벨 마커 (클릭 시 발전소 내부로)
      const m = document.createElement('div');
      m.className = 'dam-marker';
      m.addEventListener('click', enter);
      markerEl.current = m;
      new maplibregl.Marker({ element: m, anchor: 'bottom', offset: [0, -70] }).setLngLat(damFrame.toLngLat(20, 0)).addTo(map);

      const lake = document.createElement('div');
      lake.className = 'lake-label';
      lake.innerHTML = `${PLANT.reservoir.name}<small>총저수량 ${PLANT.reservoir.totalStorage}억 m³</small>`;
      new maplibregl.Marker({ element: lake }).setLngLat(PLANT.geo.reservoirLabel).addTo(map);

      map.on('mouseenter', 'dam-hit-fill', () => {
        map.getCanvas().style.cursor = 'pointer';
        setHover(true);
      });
      map.on('mouseleave', 'dam-hit-fill', () => {
        map.getCanvas().style.cursor = '';
        setHover(false);
      });
      map.on('click', 'dam-hit-fill', enter);

      map.flyTo({ ...OVERVIEW, duration: 5000, essential: true });
    });

    return () => map.remove();
  }, []);

  // ── 화면 전환 시 렌더 루프 on/off ──
  useEffect(() => {
    const map = mapRef.current;
    layerRef.current?.setActive(active);
    if (active && map) {
      map.resize();
      map.easeTo({ ...OVERVIEW, duration: 1600 });
    }
  }, [active]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;
    map.setPaintProperty('dam-hit-fill', 'fill-opacity', hover ? 0.12 : 0);
    map.setPaintProperty('dam-hit-line', 'line-opacity', hover ? 0.9 : 0);
  }, [hover]);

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
    layerRef.current?.setTerrain(terrain);
  }, [terrain]);

  // ── 마커 실시간 갱신 ──
  useEffect(() => {
    const m = markerEl.current;
    if (!m || !snapshot) return;
    const alarms = snapshot.alarms.filter((a) => a.level === 'alarm').length;
    const units = snapshot.units
      .map((u) => {
        const lv = unitLevel(snapshot, u);
        return `<i class="dot ${u.status.toLowerCase()}${lv === 'normal' ? '' : ' ' + lv}" title="${u.id}호기"></i>`;
      })
      .join('');
    m.innerHTML = `
      <div class="dm-title">충주댐 수력발전소 ${alarms ? `<span class="dm-alarm">경보 ${alarms}</span>` : ''}</div>
      <div class="dm-power"><b>${fmt(snapshot.totalPower, 1)}</b> MW <span>/ ${PLANT.totalCapacity} MW</span></div>
      <div class="dm-units">${units}</div>
      <div class="dm-cta">클릭하여 발전소 내부 보기 →</div>`;
  }, [snapshot]);

  return (
    <div className="map-wrap">
      <div ref={el} className="map" />
      <div className="map-toolbar">
        <button className={basemap === 'satellite' ? 'on' : ''} onClick={() => setBasemap('satellite')}>위성</button>
        <button className={basemap === 'dark' ? 'on' : ''} onClick={() => setBasemap('dark')}>다크</button>
        <span className="sep" />
        <button className={terrain ? 'on' : ''} onClick={() => setTerrain((t) => !t)}>3D 지형</button>
        <button onClick={() => mapRef.current?.flyTo({ ...OVERVIEW, duration: 1500 })}>정면</button>
        <button onClick={() => mapRef.current?.flyTo({ ...SIDE, duration: 1500 })}>측면</button>
      </div>
      {hover && <div className="map-hint">클릭하면 발전소 내부(수차실)로 이동합니다</div>}
      {dataSource.mode === 'connecting' && <div className="map-hint">데이터 연결 중…</div>}
    </div>
  );
}
