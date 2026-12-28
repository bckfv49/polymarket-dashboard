import { useCallback, useState, type PointerEvent } from "react";

export function useChartWidth() {
  const [width, setWidth] = useState(760);
  const ref = useCallback((svg: SVGSVGElement | null) => {
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(240, Math.round(entry.contentRect.width)));
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

export function chartPointer(select: (x: number | null) => void) {
  function inspect(e: PointerEvent<SVGSVGElement>) {
    // The SVG viewport can include margins outside the scaled viewBox.
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      matrix.inverse(),
    );
    if (Number.isFinite(point.x)) select(point.x);
  }
  return {
    onPointerDown: inspect,
    onPointerMove: inspect,
    onPointerCancel: () => select(null),
    onPointerLeave: (e: PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== "touch") select(null);
    },
  };
}
