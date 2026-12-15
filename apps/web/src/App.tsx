import { useCallback, useEffect, useState } from 'react';
import { MapView } from './map/MapView';
import { PlantView } from './plant/PlantView';
import { TopBar } from './ui/TopBar';
import { MapPanels } from './ui/MapPanels';
import { usePlantData } from './data/source';

type View = 'map' | 'plant';

export default function App() {
  const { snapshot, history, mode } = usePlantData();
  const [view, setView] = useState<View>(() => (location.hash === '#plant' ? 'plant' : 'map'));

  // URL 해시와 화면 동기화 (#plant 로 바로 진입 가능)
  useEffect(() => {
    window.history.replaceState(null, '', view === 'plant' ? '#plant' : location.pathname + location.search);
  }, [view]);
  const [fading, setFading] = useState(false);

  const go = useCallback((next: View) => {
    setFading(true);
    window.setTimeout(() => {
      setView(next);
      window.setTimeout(() => setFading(false), 60);
    }, 380);
  }, []);

  return (
    <div className="app">
      <TopBar view={view} snapshot={snapshot} mode={mode} onBack={() => view !== 'map' && go('map')} />
      <main>
        <div className={`layer ${view === 'map' ? 'show' : 'hide'}`}>
          <MapView active={view === 'map'} snapshot={snapshot} onEnter={() => go('plant')} />
          {view === 'map' && <MapPanels snapshot={snapshot} history={history} onEnter={() => go('plant')} />}
        </div>
        {view === 'plant' && (
          <div className="layer show">
            <PlantView snapshot={snapshot} history={history} onBack={() => go('map')} />
          </div>
        )}
        <div className={`fade ${fading ? 'on' : ''}`} />
      </main>
    </div>
  );
}
