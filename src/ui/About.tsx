import { useLayoutEffect, useRef, useState } from 'react';
import { REVISION } from 'three';
import type { AppInfo } from '../types/global';

export function About({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    let mounted = true;
    void window.reentry?.getAppInfo().then((value) => { if (mounted) setInfo(value); }).catch(() => {});
    return () => {
      mounted = false;
      modal?.close();
    };
  }, []);
  return (
    <dialog ref={dialog} className="about-dialog" onCancel={(event) => {
      event.preventDefault();
      onClose();
    }} aria-labelledby="about-title">
      <h2 id="about-title">REENTRY {info?.version ?? ''}</h2>
      <p>Spacecraft Thermal Digital Twin</p>
      <p>Reduced-order engineering correlations for visualization, education and trade studies — not certified CFD or flight-qualified thermal analysis. Radiative heating is an approximate calibrated model.</p>
      <p className="about-versions">Electron {info?.electron ?? '—'} · Chromium {info?.chrome ?? '—'} · Three r{REVISION}</p>
      <h3>Controls</h3>
      <p>Space: play/pause · ←/→: seek 1% (at least 0.5 s) · Shift+←/→: seek 5% · Home/End: start/end · Escape: close overlay. Scrubbing pauses playback. 1× plays a full mission in 60 seconds.</p>
      <p>In a focused 3D view, use the arrow keys to orbit and +/− to zoom. Drag and scroll also work.</p>
      <h3>Model references</h3>
      <ul>
        <li>U.S. Standard Atmosphere, 1976 (NOAA / NASA).</li>
        <li>Sutton &amp; Graves (1971), NASA TR R-376: convective heating.</li>
        <li>Tauber &amp; Sutton (1991): radiative heating relations.</li>
        <li>Billig (1967): shock-wave shapes and standoff.</li>
      </ul>
      <button className="btn btn--primary" onClick={onClose} autoFocus>Close</button>
    </dialog>
  );
}
