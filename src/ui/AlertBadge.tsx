import type { LimitStatus } from './chartGeometry';

export function AlertBadge({ status }: { status: LimitStatus | 'info' }) {
  return <span className={`telemetry-badge telemetry-badge--${status}`}>
    {status === 'breach' ? 'BREACH' : status === 'warn' ? 'WARN' : status === 'info' ? 'INFO' : 'OK'}
  </span>;
}
