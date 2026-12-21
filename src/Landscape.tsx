import { useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { day, money, pct, rank, type Market } from "./market";
import { Segments, Thumbnail } from "./ui";

type Position = [number, number, number];
type Props = { rows: Market[]; timestamp: number; open: (m: Market) => void };
const home = { rotation: -0.68, tilt: 0.48, zoom: 1 };
const steps = [0, 0.25, 0.5, 0.75, 1];
function axis(values: number[]) {
  const min = Math.log10(Math.min(...values)),
    max = Math.log10(Math.max(...values));
  return {
    scale: (value: number) =>
      max === min ? 0.5 : (Math.log10(value) - min) / (max - min),
    label: (t: number) => money(10 ** (min + t * (max - min))),
  };
}

export function Landscape({ rows, timestamp, open }: Props) {
  const [view, setView] = useState(home);
  const [selected, setSelected] = useState("");
  const [metric, setMetric] = useState<"volume" | "conviction">("volume");
  const drag = useRef<{
    x: number;
    y: number;
    rotation: number;
    tilt: number;
    moving: boolean;
  } | null>(null);
  const cloud = rows.filter(
    (m) => m.end && m.end >= timestamp && m.volume > 0 && m.liquidity > 0,
  );
  const days = (m: Market) => Math.ceil((m.end! - timestamp) / day);
  const maxDays = Math.max(1, ...cloud.map(days));
  const x = axis(cloud.map((m) => m.volume)),
    y = axis(cloud.map((m) => m.liquidity));
  const { rotation: r, tilt, zoom } = view;
  // Orthographic projection. Keep the labels horizontal as the plane rotates.
  function project([a, b, c]: Position) {
    const u = (a - 0.5) * 410,
      v = (b - 0.5) * 410;
    const depth = u * Math.sin(r) + v * Math.cos(r);
    return {
      x: 370 + zoom * (u * Math.cos(r) - v * Math.sin(r)),
      y:
        210 +
        zoom * ((0.5 - c) * 200 * Math.cos(tilt) + depth * Math.sin(tilt)),
      depth,
    };
  }
  const points = cloud
    .map((m) => ({
      m,
      ...project([x.scale(m.volume), y.scale(m.liquidity), days(m) / maxDays]),
    }))
    .sort((a, b) => a.depth - b.depth);
  const active = cloud.find((m) => m.id === selected) ?? cloud[0];
  const leaders = rank(rows, metric, true).slice(0, 7);
  function line(a: Position, b: Position) {
    const p = project(a),
      q = project(b);
    return <line x1={p.x} x2={q.x} y1={p.y} y2={q.y} className="gridline" />;
  }
  function zoomBy(n: number) {
    setView({ ...view, zoom: Math.min(2, Math.max(0.7, zoom + n)) });
  }
  return (
    <div className="split landscape">
      <section className="panel map">
        <div className="movers-head">
          <h2>Market landscape</h2>
          <div className="tools">
            <button
              className="icon"
              aria-label="Zoom out"
              onClick={() => zoomBy(-0.15)}
            >
              <Minus />
            </button>
            <button
              className="icon"
              aria-label="Zoom in"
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
        {active ? (
          <>
            <svg
              viewBox="0 -24 740 508"
              tabIndex={0}
              role="img"
              aria-label="3D market landscape, drag or use the arrow keys to rotate"
              onPointerDown={(e) => {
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
              onWheel={(e) => {
                if (e.shiftKey) zoomBy(e.deltaY < 0 ? 0.1 : -0.1);
              }}
              onKeyDown={(e) => {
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
                  <text {...project([t, 1.08, 0])} textAnchor="middle">
                    {x.label(t)}
                  </text>
                  {t !== 1 && (
                    <text {...project([-0.08, t, 0])} textAnchor="middle">
                      {y.label(t)}
                    </text>
                  )}
                  {t > 0 && (
                    <text {...project([1, 1.07, t])} textAnchor="start">
                      {Math.round(maxDays * t)}d
                    </text>
                  )}
                </g>
              ))}
              <text {...project([0.5, 1.21, 0])} textAnchor="middle">
                Volume
              </text>
              <text {...project([-0.21, 0.5, 0])} textAnchor="middle">
                Liquidity
              </text>
              {points.map(({ m, x, y }) => (
                <circle
                  key={m.id}
                  data-point={m.id}
                  cx={x}
                  cy={y}
                  r={m === active ? 8 : 5}
                  stroke={m === active ? "var(--text)" : "var(--panel)"}
                  fill={
                    "hsl(" +
                    (211 - 36 * m.probability) +
                    " 90% " +
                    (43 + 37 * m.probability) +
                    "%)"
                  }
                  onPointerEnter={() => {
                    if (!drag.current) setSelected(m.id);
                  }}
                />
              ))}
            </svg>
            <button className="map-value" onClick={() => open(active)}>
              <Thumbnail m={active} />
              <span>
                {active.question}
                <small>
                  {active.outcomes[0]} {pct(active.probability, 2)} · Vol{" "}
                  {money(active.volume)} · Liq {money(active.liquidity)} ·{" "}
                  {days(active)}d
                </small>
              </span>
            </button>
            <p>
              Drag to rotate · Height shows days left · Brighter dots mean
              higher probability
            </p>
          </>
        ) : (
          <p>No dated markets with positive volume and liquidity</p>
        )}
      </section>
      <section className="panel leaders">
        <Segments<"volume" | "conviction">
          label="Ranking"
          items={[
            ["volume", "Volume leaders"],
            ["conviction", "Conviction"],
          ]}
          selected={metric}
          select={setMetric}
        />
        <p>
          {metric === "volume"
            ? "Ranked by total volume"
            : "Distance from 50% · Left favors the second outcome"}
        </p>
        {leaders.map((m) => (
          <button key={m.id} title={m.question} onClick={() => open(m)}>
            <span>{m.question}</span>
            <b>
              {metric === "volume" ? money(m.volume) : pct(m.probability, 2)}
            </b>
            <div className={metric === "volume" ? "meter" : "meter diverging"}>
              <div
                style={
                  metric === "volume"
                    ? { width: (m.volume / leaders[0].volume) * 100 + "%" }
                    : {
                        marginLeft: Math.min(50, m.probability * 100) + "%",
                        width: Math.abs(m.probability - 0.5) * 100 + "%",
                        background:
                          m.probability < 0.5 ? "var(--down)" : "var(--series)",
                      }
                }
              />
            </div>
          </button>
        ))}
      </section>
    </div>
  );
}
