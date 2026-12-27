import { ActivityIcon, ClockIcon, GaugeIcon, ShieldIcon } from './icons';

const PRIMARY_TILES: { label: string; unit: string }[] = [
  { label: 'Altitude', unit: 'km' },
  { label: 'Velocity', unit: 'km/s' },
  { label: 'Mach', unit: '' },
  { label: 'Dynamic pressure', unit: 'kPa' },
  { label: 'Stagnation heat flux', unit: 'MW/m²' },
  { label: 'Integrated heat load', unit: 'MJ/m²' },
];

const SECONDARY_TILES: { label: string; unit: string }[] = [
  { label: 'Surface temperature', unit: 'K' },
  { label: 'Back-face temperature', unit: 'K' },
  { label: 'Recession', unit: 'mm' },
  { label: 'Remaining ablator', unit: 'mm' },
  { label: 'Mass loss', unit: 'kg' },
  { label: 'Load factor', unit: 'g' },
];

function EmptyBox({ label, height }: { label: string; height: number }) {
  return (
    <div className="empty-box" style={{ height }}>
      <span>{label}</span>
    </div>
  );
}

/** Placeholder telemetry column: static structure until the simulation engine is connected. */
export function TelemetryPanel() {
  return (
    <div className="telemetry">
      <div className="telemetry-status">
        <ClockIcon size={13} />
        <span>No trajectory loaded — values populate when a simulation runs.</span>
      </div>

      <div className="tiles" aria-label="Primary telemetry">
        {PRIMARY_TILES.map((tile) => (
          <div className="tile" key={tile.label}>
            <div className="tile__label">{tile.label}</div>
            <div className="tile__row">
              <span className="tile__value">—</span>
              <span className="tile__unit">{tile.unit}</span>
            </div>
            <div className="tile__bar" aria-hidden="true" />
          </div>
        ))}
      </div>

      <div className="secondary" aria-label="Thermal state">
        {SECONDARY_TILES.map((tile) => (
          <div className="secondary__item" key={tile.label}>
            <span className="secondary__label">{tile.label}</span>
            <span className="secondary__value">
              — <em>{tile.unit}</em>
            </span>
          </div>
        ))}
      </div>

      <section className="card">
        <div className="card__head">
          <span className="card__title">
            <ActivityIcon size={13} /> Heat flux history
          </span>
          <span className="card__meta">MW/m²</span>
        </div>
        <EmptyBox label="Convective · radiative · total flux curves" height={104} />
      </section>

      <section className="card">
        <div className="card__head">
          <span className="card__title">
            <ShieldIcon size={13} /> TPS cross-section
          </span>
          <span className="card__meta">through thickness</span>
        </div>
        <EmptyBox label="Char · ablator · insulation · structure temperature profile" height={132} />
      </section>

      <section className="card">
        <div className="card__head">
          <span className="card__title">
            <GaugeIcon size={13} /> Entry profile
          </span>
          <span className="card__meta">altitude vs velocity</span>
        </div>
        <EmptyBox label="Flown entry corridor with current-time marker" height={96} />
      </section>

      <section className="card">
        <div className="card__head">
          <span className="card__title">
            <ShieldIcon size={13} /> Limits &amp; events
          </span>
          <span className="card__meta">0 events</span>
        </div>
        <EmptyBox label="Back-face limit · ablator margin · event log" height={86} />
      </section>
    </div>
  );
}
