import { useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import {
  day,
  formatOdds,
  money,
  pct,
  rank,
  velocity,
  type Market,
  type OddsFormat,
} from "./market";
import { Segments, Thumbnail } from "./ui";

type Position = [number, number, number];
type Props = {
  rows: Market[];
  timestamp: number;
  oddsFormat?: OddsFormat;
  open: (m: Market) => void;
};
const home = { rotation: -0.68, tilt: 0.48, zoom: 1 };
const steps = [0, 0.25, 0.5, 0.75, 1];
const categoryPalette: Record<string, string> = {
  Politics: "var(--series)",
  Crypto: "#d98a2b",
  Sports: "#2e86ab",
  Tech: "#5c6bc0",
  Economy: "#2e8b6e",
  Culture: "#c95b63",
  Other: "#8a96a8",
};

function axis(values: number[]) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  const min = Math.log10(lo),
    max = Math.log10(hi);
  return {
    scale: (value: number) =>
      max === min ? 0.5 : (Math.log10(value) - min) / (max - min),
    label: (t: number) => money(10 ** (min + t * (max - min))),
  };
}

type Axis = ReturnType<typeof axis>;

// Orthographic projection. Keep the labels horizontal as the plane rotates.
function projectPoint(
  [a, b, c]: Position,
  r: number,
  tilt: number,
  zoom: number,
) {
  const u = (a - 0.5) * 410,
    v = (b - 0.5) * 410;
  const depth = u * Math.sin(r) + v * Math.cos(r);
  return {
    x: 370 + zoom * (u * Math.cos(r) - v * Math.sin(r)),
    y: 210 + zoom * ((0.5 - c) * 200 * Math.cos(tilt) + depth * Math.sin(tilt)),
    depth,
  };
}

type Label = {
  key: string;
  text: string;
  at: { x: number; y: number };
  title?: boolean;
  start?: boolean;
};

// Label metrics at the 18-unit phone size, so the smaller desktop text fits too.
const charWidth = 11.4;
const lineHeight = 20;
const frame = { right: 740, top: -5, bottom: 478 };

// Keep the axis labels inside the viewBox. Titles take the outer line. A tick is
// left out when a pushed label would cover it or a zoomed-in grid runs off the edge.
function placeLabels(labels: Label[], zoom: number) {
  const clamp = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v));
  const framed = labels.map((label) => {
    const half = (label.text.length * charWidth) / 2;
    const center = label.at.x + (label.start ? half : 0);
    const inset = label.title ? 0 : lineHeight;
    const x = clamp(center, half, frame.right - half);
    const y = clamp(label.at.y, frame.top + inset, frame.bottom - inset);
    const moved = x !== center || y !== label.at.y;
    return { ...label, x, y, half, moved };
  });
  // The end of the days axis comes right after the titles, then the ticks that
  // kept their place.
  const order = (label: (typeof framed)[number]) =>
    label.title ? 0 : label.key === "z1" ? 1 : label.moved ? 3 : 2;
  const placed: typeof framed = [];
  for (const label of framed.sort((a, b) => order(a) - order(b))) {
    if (label.moved && !label.title && zoom > 1) continue;
    const covers = placed.some(
      (other) =>
        (label.moved || other.moved) &&
        Math.abs(other.x - label.x) < other.half + label.half &&
        Math.abs(other.y - label.y) < lineHeight,
    );
    if (label.title || !covers) placed.push(label);
  }
  return placed;
}

function dotColor(m: Market, mode: "probability" | "change" | "category") {
  if (mode === "category") return categoryPalette[m.category] ?? "#8a94a6";
  if (mode === "change") {
    const ch = m.change24h ?? 0;
    if (ch > 0.015) return "var(--up)";
    if (ch < -0.015) return "var(--down)";
    return "var(--muted)";
  }
  // Calibrated slate-to-cobalt scale legible on both light and dark canvases.
  const p = m.probability;
  return `hsl(${216 + p * 8} ${38 + p * 46}% ${66 - p * 22}%)`;
}

export function Landscape({
  rows,
  timestamp,
  oddsFormat = "pct",
  open,
}: Props) {
  const [view, setView] = useState(home);
  const [selected, setSelected] = useState("");
  const [announced, setAnnounced] = useState("");
  const [colorMode, setColorMode] = useState<
    "probability" | "change" | "category"
  >("probability");
  const [metric, setMetric] = useState<"volume" | "conviction" | "velocity">(
    "volume",
  );
  const drag = useRef<{
    x: number;
    y: number;
    rotation: number;
    tilt: number;
    moving: boolean;
  } | null>(null);

  const cloud = useMemo(
    () =>
      rows.filter(
        (m) => m.end && m.end >= timestamp && m.volume > 0 && m.liquidity > 0,
      ),
    [rows, timestamp],
  );
  const days = (m: Market) => Math.ceil((m.end! - timestamp) / day);
  const maxDays = useMemo(() => {
    let best = 1;
    for (const m of cloud) {
      const d = Math.ceil((m.end! - timestamp) / day);
      if (d > best) best = d;
    }
    return best;
  }, [cloud, timestamp]);
  const x = useMemo(
    () => (cloud.length ? axis(cloud.map((m) => m.volume)) : null),
    [cloud],
  );
  const y = useMemo(
    () => (cloud.length ? axis(cloud.map((m) => m.liquidity)) : null),
    [cloud],
  );

  // Stepping follows volume, because the drawing order changes as the plot turns.
  const ordered = useMemo(() => rank(cloud, "volume", true), [cloud]);

  const { rotation: r, tilt, zoom } = view;
  const project = (pos: Position) => projectPoint(pos, r, tilt, zoom);

  const points = useMemo(() => {
    if (!x || !y) return [];
    return cloud
      .map((m) => {
        const nx = x.scale(m.volume);
        const ny = y.scale(m.liquidity);
        const nz = Math.ceil((m.end! - timestamp) / day) / maxDays;
        return {
          m,
          ...projectPoint([nx, ny, nz], r, tilt, zoom),
          floor: projectPoint([nx, ny, 0], r, tilt, zoom),
        };
      })
      .sort((a, b) => a.depth - b.depth);
  }, [cloud, x, y, r, tilt, zoom, maxDays, timestamp]);

  const activePt =
    points.find((p) => p.m.id === selected) ?? points.at(-1) ?? null;
  const active = activePt?.m ?? null;

  const leaders = useMemo(() => {
    const ranked = rank(rows, metric, true);
    if (metric === "velocity")
      return ranked.filter((m) => velocity(m) !== null).slice(0, 7);
    return ranked.slice(0, 7);
  }, [rows, metric]);

  function step(to: (index: number) => number) {
    if (!active) return;
    const index = to(ordered.indexOf(active));
    const next =
      ordered[Math.max(0, Math.min(ordered.length - 1, index))] ?? active;
    setSelected(next.id);
    setAnnounced(
      `${next.question}. ${next.outcomes[0]} ${formatOdds(next.probability, oddsFormat)}, volume ${money(next.volume)}, ${days(next)} days left. ${ordered.indexOf(next) + 1} of ${ordered.length}`,
    );
  }
  function line(a: Position, b: Position) {
    const p = project(a),
      q = project(b);
    return <line x1={p.x} x2={q.x} y1={p.y} y2={q.y} className="gridline" />;
  }
  function labels(x: Axis, y: Axis): Label[] {
    return [
      { key: "x", text: "Volume", at: project([0.5, 1.3, 0]), title: true },
      { key: "y", text: "Liquidity", at: project([-0.3, 0.5, 0]), title: true },
      ...steps.flatMap((t) => [
        { key: `x${t}`, text: x.label(t), at: project([t, 1.08, 0]) },
        ...(t < 1
          ? [{ key: `y${t}`, text: y.label(t), at: project([-0.08, t, 0]) }]
          : []),
        ...(t > 0
          ? [
              {
                key: `z${t}`,
                text: `${Math.round(maxDays * t)}d`,
                at: project([1, 1.07, t]),
                start: true,
              },
            ]
          : []),
      ]),
    ];
  }
  function zoomBy(n: number) {
    setView((current) => ({
      ...current,
      zoom: Math.min(2, Math.max(0.7, current.zoom + n)),
    }));
  }
  return (
    <div className="split landscape">
      <section className="panel map">
        <div className="movers-head">
          <h2>Market landscape</h2>
          <div className="tools">
            <Segments<"probability" | "change" | "category">
              label="Dot coloring"
              items={[
                ["probability", "Prob"],
                ["change", "Move"],
                ["category", "Sector"],
              ]}
              selected={colorMode}
              select={setColorMode}
            />
            <button
              className="icon"
              aria-label="Zoom out"
              disabled={zoom <= 0.7}
              onClick={() => zoomBy(-0.15)}
            >
              <Minus />
            </button>
            <button
              className="icon"
              aria-label="Zoom in"
              disabled={zoom >= 2}
              onClick={() => zoomBy(0.15)}
            >
              <Plus />
            </button>
            <button
              className="icon"
              aria-label="Reset camera"
              onClick={() => setView(home)}
            >
              <RotateCcw />
            </button>
          </div>
        </div>
        {active && x && y ? (
          <>
            <svg
              viewBox="0 -24 740 508"
              tabIndex={0}
              role="img"
              aria-label="3D market landscape, drag or use the arrow keys to rotate, Page Up and Page Down to change the contract, Enter to open it"
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                drag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  rotation: r,
                  tilt,
                  moving: false,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!e.isPrimary) return;
                const d = drag.current;
                if (!d) return;
                if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4)
                  d.moving = true;
                if (d.moving)
                  setView({
                    ...view,
                    rotation: d.rotation + (e.clientX - d.x) * 0.008,
                    tilt: Math.max(
                      0.08,
                      Math.min(1.3, d.tilt + (e.clientY - d.y) * 0.005),
                    ),
                  });
              }}
              onPointerUp={(e) => {
                if (!e.isPrimary || e.button !== 0) return;
                if (drag.current && !drag.current.moving) {
                  const id = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.getAttribute("data-point");
                  const target = cloud.find((m) => m.id === id);
                  if (target) open(target);
                }
                drag.current = null;
              }}
              onPointerCancel={() => (drag.current = null)}
              onLostPointerCapture={() => (drag.current = null)}
              onWheel={(e) => {
                const delta = e.deltaY || e.deltaX;
                if (e.shiftKey && delta) zoomBy(delta < 0 ? 0.1 : -0.1);
              }}
              onKeyDown={(e) => {
                const jump = {
                  PageDown: (i: number) => i + 1,
                  PageUp: (i: number) => i - 1,
                  Home: () => 0,
                  End: () => ordered.length - 1,
                }[e.key];
                if (jump) {
                  e.preventDefault();
                  return step(jump);
                }
                if (e.key === "Enter") return open(active);
                if (!e.key.startsWith("Arrow")) return;
                e.preventDefault();
                setView({
                  rotation:
                    r +
                    (e.key === "ArrowRight"
                      ? 0.1
                      : e.key === "ArrowLeft"
                        ? -0.1
                        : 0),
                  tilt: Math.max(
                    0.08,
                    Math.min(
                      1.3,
                      tilt +
                        (e.key === "ArrowDown"
                          ? 0.08
                          : e.key === "ArrowUp"
                            ? -0.08
                            : 0),
                    ),
                  ),
                  zoom,
                });
              }}
            >
              {steps.map((t) => (
                <g key={t}>
                  {line([0, t, 0], [1, t, 0])}
                  {line([t, 0, 0], [t, 1, 0])}
                  {line([0, 0, t], [1, 0, t])}
                  {line([1, 0, t], [1, 1, t])}
                  {line([1, t, 0], [1, t, 1])}
                  {line([t, 0, 0], [t, 0, 1])}
                </g>
              ))}
              {placeLabels(labels(x, y), zoom).map((label) => (
                <text
                  key={label.key}
                  x={label.start ? label.x - label.half : label.x}
                  y={label.y}
                  textAnchor={label.start ? "start" : "middle"}
                >
                  {label.text}
                </text>
              ))}
              {activePt && (
                <line
                  x1={activePt.x}
                  y1={activePt.y}
                  x2={activePt.floor.x}
                  y2={activePt.floor.y}
                  stroke="var(--series)"
                  strokeOpacity="0.6"
                  strokeDasharray="3 3"
                />
              )}
              {points.map(({ m, x: px, y: py }) => (
                <circle
                  key={m.id}
                  data-point={m.id}
                  cx={px}
                  cy={py}
                  r={m === active ? 7.5 : 4.5}
                  stroke={m === active ? "var(--text)" : "var(--panel)"}
                  strokeWidth={m === active ? 2 : 1}
                  fill={dotColor(m, colorMode)}
                  onPointerEnter={() => {
                    if (!drag.current) setSelected(m.id);
                  }}
                />
              ))}
            </svg>
            <div className="map-selection">
              <button
                className="icon"
                aria-label="Previous contract by volume"
                disabled={active === ordered[0]}
                onClick={() => step((i) => i - 1)}
              >
                <ChevronLeft />
              </button>
              <button className="map-value" onClick={() => open(active)}>
                <Thumbnail m={active} />
                <span>
                  {active.question}
                  <small>
                    {active.outcomes[0]}{" "}
                    {formatOdds(active.probability, oddsFormat)} · Vol{" "}
                    {money(active.volume)} · Liq {money(active.liquidity)} ·{" "}
                    {days(active)}d
                  </small>
                </span>
              </button>
              <button
                className="icon"
                aria-label="Next contract by volume"
                disabled={active === ordered.at(-1)}
                onClick={() => step((i) => i + 1)}
              >
                <ChevronRight />
              </button>
            </div>
            <span className="sr-only" role="status">
              {announced}
            </span>
            <p>
              Drag to rotate · Height shows days left ·{" "}
              {colorMode === "probability"
                ? "Deeper blue indicates higher probability"
                : colorMode === "change"
                  ? "Green rose >1.5 pp, red fell >1.5 pp in 24h"
                  : "Color grouped by market sector"}
            </p>
          </>
        ) : (
          <p>No dated markets with positive volume and liquidity</p>
        )}
      </section>
      <section className="panel leaders">
        <Segments<"volume" | "conviction" | "velocity">
          label="Ranking"
          items={[
            ["volume", "Volume leaders"],
            ["conviction", "Conviction"],
            ["velocity", "Velocity"],
          ]}
          selected={metric}
          select={setMetric}
        />
        <p>
          {metric === "volume"
            ? "Ranked by total lifetime volume"
            : metric === "conviction"
              ? "Distance from 50% · Left favors the second outcome"
              : "24h volume relative to 7-day daily average"}
        </p>
        {leaders.map((m) => {
          const vel = velocity(m) ?? 0;
          const topVol = leaders[0].volume;
          const topVel = velocity(leaders[0]) ?? 0;
          return (
            <button key={m.id} title={m.question} onClick={() => open(m)}>
              <span>{m.question}</span>
              <b>
                {metric === "volume"
                  ? money(m.volume)
                  : metric === "velocity"
                    ? vel.toFixed(1) + "×"
                    : pct(m.probability, 2)}
              </b>
              <div
                className={
                  metric === "conviction" ? "meter diverging" : "meter"
                }
              >
                <div
                  style={
                    metric === "volume"
                      ? {
                          width:
                            topVol > 0 ? (m.volume / topVol) * 100 + "%" : "0%",
                        }
                      : metric === "velocity"
                        ? {
                            width:
                              topVel > 0
                                ? Math.min(100, (vel / topVel) * 100) + "%"
                                : "0%",
                          }
                        : {
                            marginLeft: Math.min(50, m.probability * 100) + "%",
                            width: Math.abs(m.probability - 0.5) * 100 + "%",
                            background:
                              m.probability < 0.5
                                ? "var(--down)"
                                : "var(--series)",
                          }
                  }
                />
              </div>
            </button>
          );
        })}
        {!leaders.length && (
          <p className="muted">No contracts with velocity data in this view</p>
        )}
      </section>
    </div>
  );
}
