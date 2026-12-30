import type { ReactNode } from 'react';
import { MaximizeIcon, RestoreIcon } from './icons';

export type PanelTone = 'heat' | 'accent' | 'ok' | 'accent2';

interface PanelHeaderProps {
  title: string;
  subtitle?: string;
  tone?: PanelTone;
  icon?: ReactNode;
  actions?: ReactNode;
  maximized: boolean;
  onToggleMaximize: () => void;
}

export function PanelHeader({ title, subtitle, tone = 'accent', icon, actions, maximized, onToggleMaximize }: PanelHeaderProps) {
  return (
    <header className="panel-header">
      <span className={`panel-icon panel-icon--${tone}`}>{icon}</span>
      <div className="panel-heading">
        <h2 className="panel-title">{title}</h2>
        {subtitle ? <span className="panel-sub">{subtitle}</span> : null}
      </div>
      <div className="panel-actions">
        {actions}
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleMaximize}
          title={maximized ? 'Restore panel' : 'Maximize panel'}
          aria-label={maximized ? `Restore ${title} panel` : `Maximize ${title} panel`}
          aria-pressed={maximized}
        >
          {maximized ? <RestoreIcon size={16} /> : <MaximizeIcon size={16} />}
        </button>
      </div>
    </header>
  );
}
