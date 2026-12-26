import { useCallback, useEffect, useRef, type PointerEvent } from "react";

type Point = { x: number; y: number };

const inside = (p: Point, r: DOMRect) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;

/** Point-in-polygon for the safe area between the pointer and the panel. */
function inPolygon(p: Point, poly: Point[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * Five-point hover intent for a popover opened from a trigger: while the pointer travels
 * toward the panel, the safe area is the polygon from the pointer to the panel's four
 * corners, redrawn on every move. Leaving that area closes at once; holding the pointer
 * still for 50 ms re-arms whatever is underneath, so the panel closes then too.
 * Touch and keyboard keep using the trigger's own click handling.
 */
export function useHoverIntent(open: boolean, setOpen: (open: boolean) => void) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const stillTimer = useRef<number | undefined>(undefined);
  const tracking = useRef(false);

  const stop = useCallback(() => {
    tracking.current = false;
    window.clearTimeout(stillTimer.current);
  }, []);

  useEffect(() => stop, [stop]);

  const close = useCallback(() => {
    stop();
    setOpen(false);
  }, [setOpen, stop]);

  const onPointerEnter = (e: PointerEvent) => {
    if (e.pointerType === "mouse" || e.pointerType === "pen") {
      stop();
      setOpen(true);
    }
  };

  const onPointerLeave = (e: PointerEvent) => {
    if (!open || (e.pointerType !== "mouse" && e.pointerType !== "pen")) return;
    const panel = panelRef.current?.getBoundingClientRect();
    if (!panel) return close();
    tracking.current = true;
    let apex: Point = { x: e.clientX, y: e.clientY };
    const move = (ev: globalThis.PointerEvent) => {
      if (!tracking.current) return;
      const p = { x: ev.clientX, y: ev.clientY };
      const trigger = triggerRef.current?.getBoundingClientRect();
      if (inside(p, panel) || (trigger && inside(p, trigger))) {
        stop();
        window.removeEventListener("pointermove", move);
        return;
      }
      const corners: Point[] = [
        { x: panel.left, y: panel.top },
        { x: panel.right, y: panel.top },
        { x: panel.right, y: panel.bottom },
        { x: panel.left, y: panel.bottom },
      ];
      if (!inPolygon(p, [apex, ...corners])) {
        // Outside the safe area: the pointer is heading somewhere else.
        window.removeEventListener("pointermove", move);
        close();
        return;
      }
      apex = p;
      window.clearTimeout(stillTimer.current);
      stillTimer.current = window.setTimeout(() => {
        window.removeEventListener("pointermove", move);
        close();
      }, 50);
    };
    window.addEventListener("pointermove", move);
  };

  return { triggerRef, panelRef, triggerProps: { onPointerEnter, onPointerLeave } };
}
