import { useCallback, useEffect, useState } from 'react';
import type { SiteId } from '@hydro/shared';
import { MapView } from './map/MapView';
import { PlantView } from './plant/PlantView';
import { TopBar } from './ui/TopBar';
import { MapPanels, OverviewPanels } from './ui/MapPanels';
import { useAllPlantData } from './data/source';
import { INITIAL_SITE, setSite } from './site';

type View = 'map' | 'plant';

if (INITIAL_SITE) setSite(INITIAL_SITE);

/**
 * 화면 흐름: 전국 지도(모든 댐 툴팁) → 툴팁 클릭: 해당 댐으로 이동 → 댐 모델 클릭: 발전소 내부
 * 주소: ?site=<댐> (선택 댐), #plant (발전소 내부)
 */
export default function App() {
  const sources = useAllPlantData();
  const [focus, setFocusState] = useState<SiteId | null>(INITIAL_SITE);
  const [view, setView] = useState<View>(() => (INITIAL_SITE && location.hash === '#plant' ? 'plant' : 'map'));
  const [fading, setFading] = useState(false);

  const setFocus = useCallback((id: SiteId | null) => {
    if (id) setSite(id); // 라이브 바인딩 갱신 후 다시 그린다
    setFocusState(id);
  }, []);

  // URL과 화면 동기화
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (focus) q.set('site', focus);
    else q.delete('site');
    const qs = q.toString();
    window.history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${view === 'plant' ? '#plant' : ''}`);
  }, [focus, view]);

  const go = useCallback((next: View) => {
    setFading(true);
    window.setTimeout(() => {
      setView(next);
      window.setTimeout(() => setFading(false), 60);
    }, 380);
  }, []);

  const cur = focus ? sources[focus] : null;
  const snapshot = cur?.snapshot ?? null;
  const history = cur?.history ?? [];
  const mode = cur?.mode ?? Object.values(sources)[0].mode;

  return (
    <div className="app">
      <TopBar
        view={view}
        focus={focus}
        sources={sources}
        mode={mode}
        onFocus={(id) => {
          if (view === 'plant') go('map');
          setFocus(id);
        }}
        onBack={() => view !== 'map' && go('map')}
      />
      <main>
        <div className={`layer ${view === 'map' ? 'show' : 'hide'}`}>
          <MapView active={view === 'map'} focus={focus} onFocus={setFocus} onEnter={() => go('plant')} />
          {view === 'map' &&
            (focus ? (
              <MapPanels key={focus} snapshot={snapshot} history={history} onEnter={() => go('plant')} onBack={() => setFocus(null)} />
            ) : (
              <OverviewPanels sources={sources} onFocus={setFocus} />
            ))}
        </div>
        {view === 'plant' && focus && (
          <div className="layer show">
            <PlantView key={focus} snapshot={snapshot} history={history} onBack={() => go('map')} />
          </div>
        )}
        <div className={`fade ${fading ? 'on' : ''}`} />
      </main>
    </div>
  );
}
