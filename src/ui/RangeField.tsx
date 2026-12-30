export interface RangeEdit {
  text?: string;
  value: number | null;
}

export interface RangeFieldProps {
  id: string;
  label: string;
  unit?: string;
  bounds: readonly [number, number];
  step: number;
  value: number;
  displayExponent?: number;
  edit?: RangeEdit;
  disabled?: boolean;
  onEdit: (edit: RangeEdit) => void;
}

/** Move the decimal for km, km/s and mm without multiplying in binary floating point. */
function shiftDecimal(value: number, places: number): number {
  if (places === 0) return value;
  const [coefficient, exponent] = value.toExponential().split('e');
  return Number(`${coefficient}e${Number(exponent) + places}`);
}

export function RangeField({
  id, label, unit, bounds, step, value, displayExponent = 0, edit, disabled, onEdit,
}: RangeFieldProps) {
  const min = shiftDecimal(bounds[0], displayExponent);
  const max = shiftDecimal(bounds[1], displayExponent);
  const displayedValue = shiftDecimal(value, displayExponent);
  const invalid = !disabled && edit?.value === null;
  const suffix = unit ? ` (${unit})` : '';

  return (
    <div className="mission-field">
      <label htmlFor={id}>{label}{unit && <span className="mission-field__unit">{suffix}</span>}</label>
      <div className="mission-field__controls">
        <input
          type="range"
          aria-label={`${label} slider${suffix}`}
          min={min}
          max={max}
          step={step}
          value={displayedValue}
          disabled={disabled}
          onChange={({ currentTarget }) => onEdit({
            value: shiftDecimal(currentTarget.valueAsNumber, -displayExponent),
          })}
        />
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step="any"
          required={!disabled}
          value={edit?.text ?? displayedValue}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={({ currentTarget }) => {
            const text = currentTarget.value;
            const number = currentTarget.valueAsNumber;
            const valid = Number.isFinite(number) && number >= min && number <= max;
            onEdit({ text, value: valid ? shiftDecimal(number, -displayExponent) : null });
          }}
        />
      </div>
      {invalid && <p id={`${id}-error`} className="mission-field__error" role="alert">
        Enter a number from {min} to {max}{unit && ` ${unit}`}.
      </p>}
    </div>
  );
}
