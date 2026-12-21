import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
  touch: boolean;
}

const HALF_WIDTH = 120;
/** A touch has no "hover", so a card stays until the next tap elsewhere or this long after the last touch. */
const TOUCH_HIDE_MS = 4000;

/**
 * Hover card for charts: a themed replacement for the browser's `title` tooltip.
 * `bind(content)` gives the props for one element; render `tip` once next to the chart.
 *
 * Mouse: the card follows the pointer. Touch: put a finger down and slide it along the chart; cells can be
 * thinner than a finger, so the element under the finger is looked up on every move (a touch pointer stays
 * "captured" by the element it started on and never enters its neighbours).
 */
export function useTip(): { bind: (content: ReactNode) => TipHandlers; tip: ReactNode } {
  const [state, setState] = useState<TipState>();
  const contents = useRef(new WeakMap<Element, ReactNode>());

  const bind = useCallback((content: ReactNode): TipHandlers => {
    const show = (e: PointerEvent) => setState({ x: e.clientX, y: e.clientY, content, touch: e.pointerType === 'touch' });
    const mouseOnly = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') show(e);
    };
    return {
      ref: (el) => {
        if (el) contents.current.set(el, content);
      },
      onPointerEnter: mouseOnly,
      onPointerMove: mouseOnly,
      onPointerDown: show,
      onPointerLeave: (e) => {
        if (e.pointerType !== 'touch') setState(undefined);
      },
    };
  }, []);

  // Touch: follow the finger across cells, and let go of the card on a tap elsewhere.
  useEffect(() => {
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const content = el ? contents.current.get(el) : undefined;
      if (content !== undefined) setState({ x: e.clientX, y: e.clientY, content, touch: true });
    };
    const down = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'touch' && !(e.target instanceof Element && contents.current.has(e.target))) setState(undefined);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerdown', down, true);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', down, true);
    };
  }, []);

  useEffect(() => {
    if (!state?.touch) return;
    const timer = setTimeout(() => setState(undefined), TOUCH_HIDE_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const tip = state ? (
    <div
      className="tip"
      role="tooltip"
      style={{
        // Keep the card on screen: centred on the pointer, clamped at both edges.
        left: Math.min(Math.max(state.x, HALF_WIDTH + 8), window.innerWidth - HALF_WIDTH - 8),
        top: state.y,
        // Under a finger the card goes higher, so the hand does not cover it.
        ...(state.touch ? { transform: 'translate(-50%, calc(-100% - 36px))' } : null),
      }}
    >
      {state.content}
    </div>
  ) : null;

  return { bind, tip };
}

export interface TipHandlers {
  ref: (el: Element | null) => void;
  onPointerEnter: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerDown: (e: PointerEvent) => void;
  onPointerLeave: (e: PointerEvent) => void;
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
