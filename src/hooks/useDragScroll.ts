import { useCallback, useEffect, useRef } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";

type ActiveDrag = {
  element: HTMLElement;
  pointerId: number;
  startX: number;
  scrollLeft: number;
  moved: boolean;
};

export function useDragScroll<T extends HTMLElement>() {
  const activeDrag = useRef<ActiveDrag | null>(null);
  const suppressClick = useRef(false);
  const suppressTimer = useRef<number | null>(null);

  const handlePointerMove = useCallback((event: PointerEvent) => {
    const drag = activeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const distance = event.clientX - drag.startX;
    if (Math.abs(distance) > 4 && !drag.moved) {
      drag.moved = true;
      drag.element.classList.add("dragging");
    }
    if (!drag.moved) return;

    event.preventDefault();
    drag.element.scrollLeft = drag.scrollLeft - distance;
  }, []);

  const handlePointerEnd = useCallback((event: PointerEvent) => {
    const drag = activeDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    drag.element.classList.remove("dragging");
    if (drag.moved) {
      suppressClick.current = true;
      suppressTimer.current = window.setTimeout(() => {
        suppressClick.current = false;
        suppressTimer.current = null;
      }, 100);
    }
    activeDrag.current = null;
  }, []);

  useEffect(() => {
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      activeDrag.current?.element.classList.remove("dragging");
      if (suppressTimer.current !== null) window.clearTimeout(suppressTimer.current);
    };
  }, [handlePointerEnd, handlePointerMove]);

  const onPointerDown = useCallback((event: ReactPointerEvent<T>) => {
    if (!event.isPrimary || event.button !== 0) return;

    if (suppressTimer.current !== null) {
      window.clearTimeout(suppressTimer.current);
      suppressTimer.current = null;
    }
    suppressClick.current = false;
    activeDrag.current = {
      element: event.currentTarget,
      pointerId: event.pointerId,
      startX: event.clientX,
      scrollLeft: event.currentTarget.scrollLeft,
      moved: false,
    };
  }, []);

  const onClickCapture = useCallback((event: ReactMouseEvent<T>) => {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick.current = false;
    if (suppressTimer.current !== null) {
      window.clearTimeout(suppressTimer.current);
      suppressTimer.current = null;
    }
  }, []);

  return { onPointerDown, onClickCapture };
}
