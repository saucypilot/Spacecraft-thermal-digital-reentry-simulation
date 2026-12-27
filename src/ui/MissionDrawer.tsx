import { useEffect, useRef } from 'react';
import { CloseIcon, GlobeIcon, ShieldIcon, SlidersIcon } from './icons';

interface MissionDrawerProps {
  open: boolean;
  onClose: () => void;
}

const SECTIONS = [
  {
    title: 'Mission',
    icon: <GlobeIcon size={15} />,
    text: 'Entry altitude, velocity, flight-path angle, bank profile, trim angle of attack and entry site for the ground track.',
  },
  {
    title: 'Vehicle',
    icon: <SlidersIcon size={15} />,
    text: 'Mass, nose radius, base radius, lift-to-drag ratio and drag coefficients of the blunt-body capsule.',
  },
  {
    title: 'Heat shield',
    icon: <ShieldIcon size={15} />,
    text: 'TPS material (Avcoat-like, PICA-like, carbon-phenolic) and ablator thickness driving the thermal response.',
  },
];

/** Slide-over setup drawer shell. Parameter controls are wired in the mission-setup phase. */
export function MissionDrawer({ open, onClose }: MissionDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  return (
    <>
      <div
        className={`drawer-backdrop${open ? ' is-open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        id="mission-drawer"
        className={`drawer${open ? ' is-open' : ''}`}
        aria-label="Mission setup"
        aria-hidden={!open}
        inert={!open}
      >
        <div className="drawer__head">
          <div>
            <div className="drawer__eyebrow">Configuration</div>
            <h2 className="drawer__title">Mission setup</h2>
          </div>
          <button ref={closeRef} type="button" className="icon-btn" onClick={onClose} aria-label="Close mission setup">
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="drawer__body">
          {SECTIONS.map((section) => (
            <section className="drawer-section" key={section.title}>
              <div className="drawer-section__head">
                <span className="drawer-section__icon">{section.icon}</span>
                <h3 className="drawer-section__title">{section.title}</h3>
              </div>
              <p className="drawer-section__text">{section.text}</p>
              <div className="empty-box empty-box--compact">
                <span>Controls connect with the simulation engine</span>
              </div>
            </section>
          ))}
        </div>

        <div className="drawer__foot">
          <span className="drawer__note">Edits re-run the trajectory and restart playback at entry interface.</span>
          <div className="drawer__actions">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn btn--primary" disabled>
              Apply &amp; re-run
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
