import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { capHalfAngle, heatShieldArea, referenceArea } from '../physics/aero';
import { INSULATION_PROPS, MATERIALS, STRUCTURE_PROPS } from '../physics/constants';
import {
  baseRadiusBounds, cloneScenario, createPreset, isMaterialId, PRESET_LABELS,
  SCENARIO_BOUNDS, sanitizeScenario,
} from '../physics/presets';
import type { Scenario } from '../physics/types';
import { fmt, radToDeg } from '../physics/units';
import { useSimulationStore } from '../state/store';
import { RangeField, type RangeEdit, type RangeFieldProps } from './RangeField';
import { CloseIcon, GlobeIcon, ShieldIcon, SlidersIcon } from './icons';
import '../styles/mission-drawer.css';

interface MissionDrawerProps {
  open: boolean;
  onClose: () => void;
}

type NumericGroup = keyof typeof SCENARIO_BOUNDS;
type NumericKey<Group extends NumericGroup> = {
  [Key in keyof Scenario[Group]]: Scenario[Group][Key] extends number ? Key : never;
}[keyof Scenario[Group]] & string;
type FieldOptions = Omit<RangeFieldProps, 'id' | 'value' | 'edit' | 'onEdit'>;

function DrawerSection({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <details className="drawer-section" open>
      <summary className="drawer-section__head">
        <span className="drawer-section__icon" aria-hidden="true">{icon}</span>
        <span className="drawer-section__title">{title}</span>
      </summary>
      <div className="mission-drawer__section-content">{children}</div>
    </details>
  );
}

function MissionForm({ initialScenario, onClose }: Omit<MissionDrawerProps, 'open'> & { initialScenario: Scenario }) {
  const [reference, setReference] = useState(initialScenario);
  const [draft, setDraft] = useState(() => cloneScenario(initialScenario));
  const [edits, setEdits] = useState<Record<string, RangeEdit>>({});
  const submitting = useRef(false);
  const busy = useSimulationStore((state) => state.loading || state.ioBusy);
  const invalid = Object.values(edits).some((edit) => edit.value === null);
  const basePreset = draft.basePreset ?? (draft.preset === 'custom' ? 'apollo-lunar' : draft.preset);
  const scheduled = Boolean(draft.entry.bankSchedule?.length);
  const canRestoreSchedule = Boolean(reference.entry.bankSchedule?.length);
  const { noseRadius, baseRadius } = draft.vehicle;
  const { entry: entryBounds, vehicle: vehicleBounds, tps: tpsBounds } = SCENARIO_BOUNDS;
  const material = MATERIALS[draft.tps.material];
  const arealMass = draft.tps.ablatorThickness * material.rho
    + draft.tps.insulationThickness * INSULATION_PROPS.rho
    + draft.tps.structureThickness * STRUCTURE_PROPS.rho;

  function field<Group extends NumericGroup>(group: Group, key: NumericKey<Group>, options: FieldOptions) {
    return (
      <RangeField
        {...options}
        id={`mission-${key}`}
        value={Number(draft[group][key])}
        edit={edits[key]}
        onEdit={(edit) => {
          const nextEdits = { ...edits, [key]: edit };
          if (edit.value !== null) {
            const next = { ...draft, [group]: { ...draft[group], [key]: edit.value } };
            if (group === 'vehicle' && key === 'noseRadius') {
              const [min, max] = baseRadiusBounds(edit.value);
              const pending = edits.baseRadius;
              const pendingBase = pending?.text ? Number(pending.text) : NaN;
              if (pending?.value === null && pendingBase >= min && pendingBase <= max) {
                next.vehicle.baseRadius = pendingBase;
                nextEdits.baseRadius = { text: pending.text, value: pendingBase };
              } else if (next.vehicle.baseRadius > max) {
                next.vehicle.baseRadius = max;
                delete nextEdits.baseRadius;
              }
            }
            setDraft(next);
          }
          setEdits(nextEdits);
        }}
      />
    );
  }

  function setConstantBank(constant: boolean) {
    setDraft({
      ...draft,
      entry: {
        ...draft.entry,
        bankSchedule: constant ? undefined : reference.entry.bankSchedule,
        bankAngleDeg: constant ? draft.entry.bankAngleDeg : reference.entry.bankAngleDeg,
      },
    });
    setEdits((previous) => {
      const next = { ...previous };
      delete next.bankAngleDeg;
      return next;
    });
  }

  function reset() {
    const preset = createPreset(basePreset);
    setReference(preset);
    setDraft(preset);
    setEdits({});
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const state = useSimulationStore.getState();
    if (invalid || submitting.current || state.loading || state.ioBusy) return;
    submitting.current = true;
    const scenario = sanitizeScenario(draft);
    if (scenario.preset !== 'custom' && JSON.stringify(scenario) !== JSON.stringify(sanitizeScenario(reference))) {
      scenario.preset = 'custom';
      scenario.name = 'Custom';
    }
    onClose();
    void state.applyScenario(scenario);
  }

  return (
    <form className="mission-drawer__form" onSubmit={submit} noValidate>
      <div className="drawer__body">
        <DrawerSection title="Mission" icon={<GlobeIcon size={15} />}>
          {field('entry', 'altitude', { label: 'Entry altitude', unit: 'km', bounds: entryBounds.altitude, step: 0.1, displayExponent: -3 })}
          {field('entry', 'velocity', { label: 'Entry velocity', unit: 'km/s', bounds: entryBounds.velocity, step: 0.01, displayExponent: -3 })}
          {field('entry', 'flightPathAngleDeg', { label: 'Flight-path angle', unit: '°', bounds: entryBounds.flightPathAngleDeg, step: 0.05 })}
          {canRestoreSchedule && (
            <div className="mission-drawer__bank">
              <p>Scheduled bank: {reference.entry.bankSchedule?.length} time points.</p>
              <label>
                <input type="checkbox" checked={!scheduled} onChange={(event) => setConstantBank(event.currentTarget.checked)} />
                Use constant bank
              </label>
            </div>
          )}
          {field('entry', 'bankAngleDeg', { label: 'Bank angle', unit: '°', bounds: entryBounds.bankAngleDeg, step: 1, disabled: scheduled })}
          {field('entry', 'angleOfAttackDeg', { label: 'Angle of attack', unit: '°', bounds: entryBounds.angleOfAttackDeg, step: 0.1 })}
          {field('entry', 'latitudeDeg', { label: 'Entry latitude', unit: '°', bounds: entryBounds.latitudeDeg, step: 0.1 })}
          {field('entry', 'longitudeDeg', { label: 'Entry longitude', unit: '°', bounds: entryBounds.longitudeDeg, step: 0.1 })}
          {field('entry', 'headingDeg', { label: 'Entry heading', unit: '°', bounds: entryBounds.headingDeg, step: 0.1 })}
        </DrawerSection>

        <DrawerSection title="Vehicle" icon={<SlidersIcon size={15} />}>
          {field('vehicle', 'mass', { label: 'Mass', unit: 'kg', bounds: vehicleBounds.mass, step: 10 })}
          {field('vehicle', 'noseRadius', { label: 'Nose radius', unit: 'm', bounds: vehicleBounds.noseRadius, step: 0.01 })}
          {field('vehicle', 'baseRadius', { label: 'Base radius', unit: 'm', bounds: baseRadiusBounds(noseRadius), step: 0.01 })}
          <p className="mission-drawer__hint">Base radius adjusts to at most 95% of the nose radius.</p>
          {field('vehicle', 'ldRatio', { label: 'Lift-to-drag ratio', bounds: vehicleBounds.ldRatio, step: 0.01 })}
          {field('vehicle', 'cdHypersonic', { label: 'Hypersonic drag coefficient', bounds: vehicleBounds.cdHypersonic, step: 0.01 })}
          {field('vehicle', 'cdSubsonic', { label: 'Subsonic drag coefficient', bounds: vehicleBounds.cdSubsonic, step: 0.01 })}
          <dl className="mission-drawer__readouts">
            <dt>Cap half-angle</dt><dd>{fmt(radToDeg(capHalfAngle(noseRadius, baseRadius)), 1)}°</dd>
            <dt>Reference area</dt><dd>{fmt(referenceArea(baseRadius))} m²</dd>
            <dt>Shield area</dt><dd>{fmt(heatShieldArea(noseRadius, baseRadius))} m²</dd>
          </dl>
        </DrawerSection>

        <DrawerSection title="Heat shield" icon={<ShieldIcon size={15} />}>
          <div className="mission-field">
            <label htmlFor="mission-material">TPS material</label>
            <select
              id="mission-material"
              value={draft.tps.material}
              onChange={(event) => {
                const value = event.currentTarget.value;
                if (isMaterialId(value)) setDraft({ ...draft, tps: { ...draft.tps, material: value } });
              }}
            >
              {Object.values(MATERIALS).map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
          </div>
          {field('tps', 'ablatorThickness', { label: 'Ablator thickness', unit: 'mm', bounds: tpsBounds.ablatorThickness, step: 0.5, displayExponent: 3 })}
          <dl className="mission-drawer__readouts" aria-label="Ablator properties and TPS mass">
            <dt>Density</dt><dd>{material.rho} kg/m³</dd>
            <dt>Conductivity</dt><dd>{fmt(material.k)} W/(m·K)</dd>
            <dt>Specific heat</dt><dd>{material.cp} J/(kg·K)</dd>
            <dt>Emissivity</dt><dd>{material.emissivity}</dd>
            <dt>Ablation temperature</dt><dd>{material.tAblate} K</dd>
            <dt>Effective heat of ablation</dt><dd>{material.hEff / 1e6} MJ/kg</dd>
            <dt>TPS areal mass</dt><dd>{fmt(arealMass)} kg/m²</dd>
          </dl>
        </DrawerSection>
      </div>

      <footer className="drawer__foot">
        <p className="drawer__note" role="status">
          {invalid ? 'Correct the highlighted values before applying.'
            : busy ? 'Wait for the current operation to finish before applying.'
              : 'Applying edits restarts playback at entry interface.'}
        </p>
        <div className="drawer__actions">
          <button type="button" className="btn btn--ghost" onClick={reset} title={`Reset draft to ${PRESET_LABELS[basePreset]}`}>
            Reset to preset
          </button>
          <button type="submit" className="btn btn--primary" disabled={invalid || busy}>
            Apply &amp; re-run
          </button>
        </div>
      </footer>
    </form>
  );
}

export function MissionDrawer({ open, onClose }: MissionDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const scenario = useSimulationStore((state) => state.scenario);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      // Applying from the preset select can disable that control before dialog focus is restored.
      if (!opener || opener === document.body || opener.matches(':disabled') || document.activeElement !== opener) {
        document.querySelector<HTMLButtonElement>('button[aria-controls="mission-drawer"]')?.focus();
      }
    };
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      id="mission-drawer"
      className={`drawer${open ? ' is-open' : ''}`}
      aria-labelledby="mission-drawer-title"
      closedby="any"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="drawer__head">
        <div>
          <div className="drawer__eyebrow">Configuration</div>
          <h2 id="mission-drawer-title" className="drawer__title">Mission setup</h2>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close mission setup">
          <CloseIcon size={18} />
        </button>
      </div>
      {open && <MissionForm initialScenario={scenario} onClose={onClose} />}
    </dialog>
  );
}
