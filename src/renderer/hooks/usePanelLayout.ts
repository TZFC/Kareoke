import { useCallback, useEffect, useRef, useState } from 'react';
import { GlobalConfig, PanelLayout } from '../types';

export const DEFAULT_PANEL_LAYOUT: PanelLayout = {
  leftWidth: 260,
  rightWidth: 350,
  transportHeight: 112,
  devicesMicHeight: 214,
  mixStripHeight: 176,
  devicesSplit: 0.47,
  mixSplit: 0.59
};

export type HorizontalAxis = 'left' | 'right' | 'devicesSplit' | 'mixSplit';
export type VerticalAxis = 'stageBottom' | 'transportBottom' | 'devicesBottom';

export interface ResizeAxes {
  x?: HorizontalAxis;
  y?: VerticalAxis;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function sanitizeLayout(saved?: Partial<PanelLayout>): PanelLayout {
  return {
    leftWidth: clamp(saved?.leftWidth ?? DEFAULT_PANEL_LAYOUT.leftWidth, 180, 520),
    rightWidth: clamp(saved?.rightWidth ?? DEFAULT_PANEL_LAYOUT.rightWidth, 240, 640),
    transportHeight: clamp(saved?.transportHeight ?? DEFAULT_PANEL_LAYOUT.transportHeight, 76, 190),
    devicesMicHeight: clamp(saved?.devicesMicHeight ?? DEFAULT_PANEL_LAYOUT.devicesMicHeight, 115, 360),
    mixStripHeight: clamp(saved?.mixStripHeight ?? DEFAULT_PANEL_LAYOUT.mixStripHeight, 100, 300),
    devicesSplit: clamp(saved?.devicesSplit ?? DEFAULT_PANEL_LAYOUT.devicesSplit, 0.28, 0.72),
    mixSplit: clamp(saved?.mixSplit ?? DEFAULT_PANEL_LAYOUT.mixSplit, 0.34, 0.78)
  };
}

export const usePanelLayout = (
  globalConfig: GlobalConfig,
  saveGlobal: (config: GlobalConfig) => void
) => {
  const [layout, setLayout] = useState<PanelLayout>(() => sanitizeLayout(globalConfig.panelLayout));
  const [activeDragKey, setActiveDragKey] = useState<string | null>(null);

  const layoutRef = useRef<PanelLayout>(layout);
  layoutRef.current = layout;

  const globalConfigRef = useRef(globalConfig);
  globalConfigRef.current = globalConfig;

  const isDraggingRef = useRef(false);

  // Sync from disk when loadGlobalConfig populates panelLayout on startup
  useEffect(() => {
    if (!isDraggingRef.current && globalConfig.panelLayout) {
      setLayout(sanitizeLayout(globalConfig.panelLayout));
    }
  }, [globalConfig.panelLayout]);

  const persistLayout = useCallback(
    (next: PanelLayout) => {
      saveGlobal({ ...globalConfigRef.current, panelLayout: next });
    },
    [saveGlobal]
  );

  const resetAxes = useCallback(
    (axes: ResizeAxes) => {
      const next: PanelLayout = { ...layoutRef.current };
      if (axes.x === 'left') next.leftWidth = DEFAULT_PANEL_LAYOUT.leftWidth;
      if (axes.x === 'right') next.rightWidth = DEFAULT_PANEL_LAYOUT.rightWidth;
      if (axes.x === 'devicesSplit') next.devicesSplit = DEFAULT_PANEL_LAYOUT.devicesSplit;
      if (axes.x === 'mixSplit') next.mixSplit = DEFAULT_PANEL_LAYOUT.mixSplit;
      if (axes.y === 'stageBottom') {
        next.devicesMicHeight = DEFAULT_PANEL_LAYOUT.devicesMicHeight;
        next.mixStripHeight = DEFAULT_PANEL_LAYOUT.mixStripHeight;
      }
      if (axes.y === 'transportBottom') {
        next.transportHeight = DEFAULT_PANEL_LAYOUT.transportHeight;
        next.devicesMicHeight = DEFAULT_PANEL_LAYOUT.devicesMicHeight;
      }
      if (axes.y === 'devicesBottom') {
        next.devicesMicHeight = DEFAULT_PANEL_LAYOUT.devicesMicHeight;
        next.mixStripHeight = DEFAULT_PANEL_LAYOUT.mixStripHeight;
      }
      layoutRef.current = next;
      setLayout(next);
      persistLayout(next);
    },
    [persistLayout]
  );

  const startResize = useCallback(
    (
      event: React.PointerEvent,
      axes: ResizeAxes,
      dragKey: string,
      cursor: string,
      containerEl?: HTMLElement | null
    ) => {
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startY = event.clientY;
      const startLayout: PanelLayout = { ...layoutRef.current };
      const containerWidth = containerEl?.clientWidth || window.innerWidth;
      const centerColHeight =
        document.querySelector('.center-stage-col')?.clientHeight || window.innerHeight - 76;
      const shellWidth = document.querySelector('.studio-grid')?.clientWidth || window.innerWidth;

      isDraggingRef.current = true;
      setActiveDragKey(dragKey);
      document.body.style.cursor = cursor;
      document.body.style.userSelect = 'none';

      const onPointerMove = (moveEvent: PointerEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        const next: PanelLayout = { ...startLayout };

        // Horizontal axis
        if (axes.x === 'left') {
          const maxLeft = Math.max(180, Math.min(520, shellWidth - startLayout.rightWidth - 420));
          next.leftWidth = Math.round(clamp(startLayout.leftWidth + dx, 180, maxLeft));
        } else if (axes.x === 'right') {
          const maxRight = Math.max(240, Math.min(640, shellWidth - startLayout.leftWidth - 420));
          next.rightWidth = Math.round(clamp(startLayout.rightWidth - dx, 240, maxRight));
        } else if (axes.x === 'devicesSplit' && containerWidth > 100) {
          next.devicesSplit = Number(clamp(startLayout.devicesSplit + dx / containerWidth, 0.28, 0.72).toFixed(3));
        } else if (axes.x === 'mixSplit' && containerWidth > 100) {
          next.mixSplit = Number(clamp(startLayout.mixSplit + dx / containerWidth, 0.34, 0.78).toFixed(3));
        }

        // Vertical axis inside Center Column (keeps Stage >= 115px)
        const minStage = 115;
        const rowGaps = 24;

        if (axes.y === 'stageBottom') {
          // Dragging down (dy > 0) grows Stage & shrinks lower stack; dragging up shrinks Stage & grows lower stack
          const maxLowerSum = Math.max(
            215,
            centerColHeight - minStage - startLayout.transportHeight - rowGaps
          );
          const startLowerSum = startLayout.devicesMicHeight + startLayout.mixStripHeight;
          const targetLowerSum = clamp(startLowerSum - dy, 215, maxLowerSum);
          const deltaLower = targetLowerSum - startLowerSum;

          const newDev = clamp(startLayout.devicesMicHeight + deltaLower, 115, 360);
          const devApplied = newDev - startLayout.devicesMicHeight;
          const rem = deltaLower - devApplied;
          const newMix = clamp(startLayout.mixStripHeight + rem, 100, 300);

          next.devicesMicHeight = Math.round(newDev);
          next.mixStripHeight = Math.round(newMix);
        } else if (axes.y === 'transportBottom') {
          // Dragging down grows Transport & shrinks Devices+Mic/Reverb 1:1 (Stage stays anchored)
          const sum = startLayout.transportHeight + startLayout.devicesMicHeight;
          const maxTransport = Math.min(190, sum - 115);
          const newTransport = clamp(startLayout.transportHeight + dy, 76, maxTransport);
          next.transportHeight = Math.round(newTransport);
          next.devicesMicHeight = Math.round(clamp(sum - newTransport, 115, 360));
        } else if (axes.y === 'devicesBottom') {
          // Dragging down grows Devices+Mic/Reverb & shrinks Mix/Routing 1:1 (Stage stays anchored)
          const sum = startLayout.devicesMicHeight + startLayout.mixStripHeight;
          const maxDev = Math.min(360, sum - 100);
          const newDev = clamp(startLayout.devicesMicHeight + dy, 115, maxDev);
          next.devicesMicHeight = Math.round(newDev);
          next.mixStripHeight = Math.round(clamp(sum - newDev, 100, 300));
        }

        layoutRef.current = next;
        setLayout(next);
      };

      const onPointerUp = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        isDraggingRef.current = false;
        setActiveDragKey(null);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        persistLayout(layoutRef.current);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [persistLayout]
  );

  return { layout, activeDragKey, startResize, resetAxes };
};

