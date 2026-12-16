import { useCallback, useState, type PointerEvent, type ReactNode } from 'react';

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

const HALF_WIDTH = 120;

/**
 * Hover card for charts: a themed replacement for the browser's `title` tooltip.
 * `bind(content)` gives the handlers for one element; render `tip` once next to the chart.
 */
export function useTip(): { bind: (content: ReactNode) => TipHandlers; tip: ReactNode } {
  const [state, setState] = useState<TipState>();

  const bind = useCallback(
    (content: ReactNode): TipHandlers => {
      const show = (e: PointerEvent) => setState({ x: e.clientX, y: e.clientY, content });
      return { onPointerEnter: show, onPointerMove: show, onPointerDown: show, onPointerLeave: () => setState(undefined) };
    },
    [],
  );

  const tip = state ? (
    <div
      className="tip"
      role="tooltip"
      style={{
        // Keep the card on screen: centred on the pointer, clamped at both edges.
        left: Math.min(Math.max(state.x, HALF_WIDTH + 8), window.innerWidth - HALF_WIDTH - 8),
        top: state.y,
      }}
    >
      {state.content}
    </div>
  ) : null;

  return { bind, tip };
}

export interface TipHandlers {
  onPointerEnter: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerDown: (e: PointerEvent) => void;
  onPointerLeave: () => void;
}

/** Standard card body: a time line and one value line. */
export function TipBody({ when, value, tone }: { when: string; value: string; tone?: 'bad' }) {
  return (
    <>
      <span className="tip-when">{when}</span>
      <span className={`tip-value${tone ? ` is-${tone}` : ''}`}>{value}</span>
    </>
  );
}
