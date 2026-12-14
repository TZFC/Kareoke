import React from 'react';
import { HorizontalAxis, ResizeAxes, VerticalAxis } from '../hooks/usePanelLayout';

interface VerticalResizeHandleProps {
  axis: HorizontalAxis;
  dragKey: string;
  activeDragKey: string | null;
  inner?: boolean;
  containerRef?: React.RefObject<HTMLDivElement>;
  startResize: (
    e: React.PointerEvent,
    axes: ResizeAxes,
    dragKey: string,
    cursor: string,
    containerEl?: HTMLElement | null
  ) => void;
  resetAxes: (axes: ResizeAxes) => void;
}

export const VerticalResizeHandle: React.FC<VerticalResizeHandleProps> = ({
  axis,
  dragKey,
  activeDragKey,
  inner = false,
  containerRef,
  startResize,
  resetAxes
}) => (
  <div
    className={`resize-handle resize-handle-v ${inner ? 'resize-handle-inner' : ''} ${
      activeDragKey === dragKey ? 'is-dragging' : ''
    }`}
    title="Drag to resize · Double-click to reset"
    onPointerDown={(e) => startResize(e, { x: axis }, dragKey, 'col-resize', containerRef?.current)}
    onDoubleClick={() => resetAxes({ x: axis })}
  />
);

interface HorizontalResizeHandleProps {
  axis: VerticalAxis;
  activeDragKey: string | null;
  startResize: (
    e: React.PointerEvent,
    axes: ResizeAxes,
    dragKey: string,
    cursor: string,
    containerEl?: HTMLElement | null
  ) => void;
  resetAxes: (axes: ResizeAxes) => void;
}

export const HorizontalResizeHandle: React.FC<HorizontalResizeHandleProps> = ({
  axis,
  activeDragKey,
  startResize,
  resetAxes
}) => {
  const leftCornerKey = `corner-${axis}-l`;
  const rightCornerKey = `corner-${axis}-r`;

  return (
    <div
      className={`resize-handle resize-handle-h ${activeDragKey === axis ? 'is-dragging' : ''}`}
      title="Drag edge to resize · Double-click to reset"
      onPointerDown={(e) => startResize(e, { y: axis }, axis, 'row-resize')}
      onDoubleClick={() => resetAxes({ y: axis })}
    >
      <div
        className={`resize-corner resize-corner-left ${activeDragKey === leftCornerKey ? 'is-dragging' : ''}`}
        title="Drag corner to resize both · Double-click to reset"
        onPointerDown={(e) => startResize(e, { x: 'left', y: axis }, leftCornerKey, 'nesw-resize')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          resetAxes({ x: 'left', y: axis });
        }}
      />
      <div
        className={`resize-corner resize-corner-right ${activeDragKey === rightCornerKey ? 'is-dragging' : ''}`}
        title="Drag corner to resize both · Double-click to reset"
        onPointerDown={(e) => startResize(e, { x: 'right', y: axis }, rightCornerKey, 'nwse-resize')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          resetAxes({ x: 'right', y: axis });
        }}
      />
    </div>
  );
};
