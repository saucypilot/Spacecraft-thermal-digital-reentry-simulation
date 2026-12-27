import { useEffect, useState } from 'react';
import { TopBar } from './ui/TopBar';
import { PanelHeader } from './ui/PanelHeader';
import { CloseupViewport } from './ui/CloseupViewport';
import { EarthViewport } from './ui/EarthViewport';
import { TelemetryPanel } from './ui/TelemetryPanel';
import { Timeline } from './ui/Timeline';
import { MissionDrawer } from './ui/MissionDrawer';
import { ActivityIcon, FlameIcon, GlobeIcon } from './ui/icons';

type PanelId = 'left' | 'middle' | 'right';

export default function App() {
  const [maximized, setMaximized] = useState<PanelId | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (drawerOpen) setDrawerOpen(false);
      else if (maximized) setMaximized(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen, maximized]);

  const toggleMax = (id: PanelId) => setMaximized((current) => (current === id ? null : id));

  const panelClass = (id: PanelId) => {
    const classes = ['panel'];
    if (maximized === id) classes.push('panel--max');
    if (maximized && maximized !== id) classes.push('panel--hidden');
    return classes.join(' ');
  };

  return (
    <div className="app">
      <TopBar setupOpen={drawerOpen} onOpenSetup={() => setDrawerOpen(true)} />

      <main className="main" aria-label="Simulation views">
        <section className={panelClass('left')} data-panel="left" aria-label="Close-up thermal view">
          <PanelHeader
            title="Close-up"
            subtitle="Thermal response"
            tone="heat"
            icon={<FlameIcon size={15} />}
            maximized={maximized === 'left'}
            onToggleMaximize={() => toggleMax('left')}
          />
          <div className="panel-body">
            <CloseupViewport />
          </div>
        </section>

        <section className={panelClass('middle')} data-panel="middle" aria-label="Earth view and trajectory">
          <PanelHeader
            title="Earth view"
            subtitle="Position & trajectory"
            tone="accent"
            icon={<GlobeIcon size={15} />}
            maximized={maximized === 'middle'}
            onToggleMaximize={() => toggleMax('middle')}
          />
          <div className="panel-body">
            <EarthViewport />
          </div>
        </section>

        <section className={panelClass('right')} data-panel="right" aria-label="Thermal and telemetry">
          <PanelHeader
            title="Thermal & telemetry"
            subtitle="Live data"
            tone="ok"
            icon={<ActivityIcon size={15} />}
            maximized={maximized === 'right'}
            onToggleMaximize={() => toggleMax('right')}
          />
          <div className="panel-body panel-body--scroll">
            <TelemetryPanel />
          </div>
        </section>
      </main>

      <Timeline />

      <MissionDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </div>
  );
}
