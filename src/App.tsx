import { useEffect, useState } from 'react';
import { TopBar } from './ui/TopBar';
import { PanelHeader } from './ui/PanelHeader';
import { CloseupViewport } from './ui/CloseupViewport';
import { EarthViewport } from './ui/EarthViewport';
import { TelemetryPanel } from './ui/TelemetryPanel';
import { Timeline } from './ui/Timeline';
import { MissionDrawer } from './ui/MissionDrawer';
import { ActivityIcon, FlameIcon, GlobeIcon } from './ui/icons';
import { About } from './ui/About';
import { useSimulationStore, type PanelId } from './state/store';
import { playback } from './state/playback';
import { installTestHooks } from './state/testHooks';
import './styles/integration.css';

export default function App() {
  const maximized = useSimulationStore((state) => state.maximizedPanel);
  const drawerOpen = useSimulationStore((state) => state.drawerOpen);
  const loading = useSimulationStore((state) => state.loading);
  const result = useSimulationStore((state) => state.result);
  const error = useSimulationStore((state) => state.error);
  const setDrawerOpen = useSimulationStore((state) => state.setDrawerOpen);
  const toggleMax = useSimulationStore((state) => state.toggleMaximize);
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    const removeTestHooks = installTestHooks();
    playback.setVisible(!document.hidden);
    playback.start();
    const onVisibility = () => playback.setVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    const state = useSimulationStore.getState();
    void state.applyScenario(state.scenario);
    return () => {
      removeTestHooks();
      document.removeEventListener('visibilitychange', onVisibility);
      useSimulationStore.getState().cancelRun();
      playback.stop();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (aboutOpen) setAboutOpen(false);
        else if (drawerOpen) setDrawerOpen(false);
        else if (maximized) toggleMax(maximized);
        return;
      }
      const target = event.target;
      if (aboutOpen || drawerOpen || event.ctrlKey || event.altKey || event.metaKey ||
        (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,select,textarea,button,[role="slider"]')))) return;
      if (loading || !useSimulationStore.getState().result) return;
      const { duration } = playback.getSnapshot();
      const step = event.shiftKey ? duration * 0.05 : Math.max(0.5, duration * 0.01);
      if (event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) playback.toggle();
      } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        playback.setPlaying(false);
        playback.seek(event.key === 'Home' ? 0 : event.key === 'End' ? duration :
          playback.time + (event.key === 'ArrowLeft' ? -step : step));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aboutOpen, drawerOpen, maximized, loading, setDrawerOpen, toggleMax]);

  const panelClass = (id: PanelId) => {
    const classes = ['panel'];
    if (maximized === id) classes.push('panel--max');
    if (maximized && maximized !== id) classes.push('panel--hidden');
    return classes.join(' ');
  };

  return (
    <div className="app">
      <TopBar setupOpen={drawerOpen} onOpenSetup={() => setDrawerOpen(true)} onAbout={() => setAboutOpen(true)} />

      {error && <div className="error-banner" role="alert">
        <span>{error}</span>
        {!result && <button className="btn" onClick={() => {
          const state = useSimulationStore.getState();
          void state.applyPreset(state.scenario.basePreset ?? 'apollo-lunar');
        }}>Reset to preset</button>}
        <button className="btn" onClick={() => useSimulationStore.getState().clearError()}>Dismiss</button>
      </div>}

      <main className="main" aria-label="Simulation views">
        {loading && <div className="simulation-status" role="status">Recomputing trajectory…</div>}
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
      {aboutOpen && <About onClose={() => setAboutOpen(false)} />}
    </div>
  );
}
