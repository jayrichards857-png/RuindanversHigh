"use client";

/**
 * A simulated hallway camera with a watch area, drawn as an SVG (not video).
 *
 * Two kinds of view: a main hallway seen from one end, and the space under or
 * beside a stairwell seen from the side. People appear as identical plain
 * figures with no face, clothing, height or any other trait, because the
 * simulation knows nothing about anyone except "a figure has been in view
 * since time X". A figure that has stayed longer than the school's limit gets
 * an amber outline and a minutes tag. Bathroom interiors never appear.
 */
import { useId } from "react";
import { formatClock } from "@/lib/format";
import type { WatchZone, ZonePerson, ZoneState } from "@/lib/types";

const W = 640;
const H = 360;
const MIN = 60_000;

/* Hallway perspective (same camera model as the bathroom entrance views). */
const CX = 320;
const HORIZON = 96;
const F = 300;
const CAM_H = 1.05;
const CEIL = 1.3;
const Z_NEAR = 0.8;
const Z_FAR = 8;
type Pt = [number, number];
const P = (x: number, y: number, z: number): Pt => [CX + (x * F) / z, HORIZON + ((CAM_H - y) * F) / z];
const poly = (pts: Pt[]) => pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

interface Placed {
  id: string;
  sx: number;
  sy: number;
  scale: number;
  minutes: number;
  long: boolean;
}

/** Where a figure is drawn, as of time t. Walkers cross the view; others stay put. */
function progress(p: ZonePerson, t: number) {
  if (p.still) return p.x;
  const span = Math.max(1, p.leaveAt - p.since);
  const k = Math.min(1, Math.max(0, (t - p.since) / span));
  return p.dir === 1 ? k : 1 - k;
}

function placeHallway(people: ZonePerson[], t: number, limit: number, depth = 4.6): Placed[] {
  return people.map((p) => {
    const k = progress(p, t);
    const z = 1.9 + k * depth;
    const lateral = (p.y - 0.75) * 4.4; // -0.66 … 0.66
    const [sx, sy] = P(lateral, 0, z);
    const minutes = (t - p.since) / MIN;
    return { id: p.id, sx, sy, scale: 270 / z, minutes, long: minutes >= limit };
  });
}

/* Stairwell side view geometry. */
const FLOOR_Y = 300;
const STAIR_X0 = 250; // foot of the stairs
const STAIR_X1 = 560; // top of the flight
const STAIR_TOP = 92;
const ALCOVE = { x0: 400, x1: 600 };

function placeStairwell(people: ZonePerson[], t: number, limit: number): Placed[] {
  return people.map((p) => {
    const k = progress(p, t);
    const depth = (p.y - 0.6) / 0.3; // 0 = back, 1 = front
    const sy = FLOOR_Y - 18 + depth * 46;
    const sx = p.still ? ALCOVE.x0 + 14 + (p.x - 0.05) * (ALCOVE.x1 - ALCOVE.x0 - 28) : 40 + k * 560;
    const minutes = (t - p.since) / MIN;
    return { id: p.id, sx, sy, scale: 78 + depth * 26, minutes, long: minutes >= limit };
  });
}

function Figure({ f }: { f: Placed }) {
  const s = f.scale;
  const head = s * 0.11;
  const bodyW = s * 0.26;
  const bodyH = s * 0.56;
  const top = f.sy - bodyH - head * 1.7;
  const stroke = f.long ? "#f59e0b" : "#1f2937";
  return (
    <g>
      <ellipse cx={f.sx} cy={f.sy} rx={bodyW * 0.7} ry={Math.max(1.5, s * 0.03)} fill="#000" opacity="0.25" />
      <rect x={f.sx - bodyW / 2} y={f.sy - bodyH} width={bodyW} height={bodyH} rx={bodyW / 2} fill="#cbd5e1" stroke={stroke} strokeWidth={f.long ? 2.2 : 1} />
      <circle cx={f.sx} cy={top + head} r={head} fill="#cbd5e1" stroke={stroke} strokeWidth={f.long ? 2.2 : 1} />
    </g>
  );
}

export function WatchAreaView({ zone, state, now, running, limit, flagging }: { zone: WatchZone; state: ZoneState | undefined; now: number; running: boolean; limit: number; flagging: boolean }) {
  const uid = useId().replace(/:/g, "");
  const asOf = state?.asOf ?? now;
  // Between updates, walkers keep moving for a few seconds; a paused feed freezes.
  const t = running ? Math.min(now, asOf + 4000) : asOf;
  const people = (state?.people ?? []).filter((p) => p.since <= t && p.leaveAt > t);
  const corridor = zone.kind !== "stairwell";
  const back = zone.kind === "back-hallway";
  // A back hallway is short: it ends at a fire exit a few meters away.
  const end = back ? 5.4 : Z_FAR;
  const placed = corridor ? placeHallway(people, t, limit, back ? 2.9 : 4.6) : placeStairwell(people, t, limit);
  placed.sort((a, b) => a.sy - b.sy);
  const longCount = placed.filter((f) => f.long).length;
  const longest = Math.max(0, ...placed.map((f) => f.minutes));
  const tag: [number, number] = corridor ? [W / 2 - 75, 60] : [ALCOVE.x0 + 25, FLOOR_Y - 120];
  const label = `Simulated camera ${zone.id}, ${zone.name}: ${people.length} anonymous ${people.length === 1 ? "figure" : "figures"} in view${longCount ? `, ${longCount} staying ${limit}+ minutes` : ""}. Drawn by HallTempo, not video.`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={label}>
      <defs>
        <pattern id={`scan${uid}`} width="4" height="3" patternUnits="userSpaceOnUse">
          <rect width="4" height="1" fill="#000" opacity="0.07" />
        </pattern>
        <radialGradient id={`vig${uid}`} cx="0.5" cy="0.45" r="0.75">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </radialGradient>
      </defs>

      <g opacity={running ? 1 : 0.75}>{corridor ? <HallwayScene end={end} back={back} /> : <StairwellScene />}</g>

      {/* Watch area outline */}
      {corridor ? (
        <polygon
          points={poly([P(-0.85, 0, 1.3), P(0.85, 0, 1.3), P(0.85, 0, end - 0.6), P(-0.85, 0, end - 0.6)])}
          fill={flagging ? "#f59e0b" : "#38bdf8"}
          fillOpacity="0.08"
          stroke={flagging ? "#f59e0b" : "#38bdf8"}
          strokeOpacity="0.7"
          strokeDasharray="6 4"
          strokeWidth="1.5"
        />
      ) : (
        <polygon
          points={`${ALCOVE.x0},${FLOOR_Y + 34} ${ALCOVE.x0},${FLOOR_Y - 92} ${ALCOVE.x1},${FLOOR_Y - 92} ${ALCOVE.x1},${FLOOR_Y + 34}`}
          fill={flagging ? "#f59e0b" : "#38bdf8"}
          fillOpacity="0.1"
          stroke={flagging ? "#f59e0b" : "#38bdf8"}
          strokeOpacity="0.75"
          strokeDasharray="6 4"
          strokeWidth="1.5"
        />
      )}
      <text
        x={corridor ? P(-0.8, 0, 1.45)[0] + 4 : ALCOVE.x0 + 6}
        y={corridor ? P(-0.8, 0, 1.45)[1] - 6 : FLOOR_Y - 78}
        fontSize="10"
        fontWeight="700"
        fill={flagging ? "#fbbf24" : "#7dd3fc"}
        fontFamily="ui-monospace, monospace"
      >
        WATCH AREA
      </text>

      {placed.map((f) => (
        <Figure key={f.id} f={f} />
      ))}
      {longCount > 0 && (
        <g fontFamily="ui-monospace, monospace">
          <rect x={tag[0]} y={tag[1]} width="150" height="20" rx="4" fill={flagging ? "#f59e0b" : "#000"} opacity={flagging ? 0.95 : 0.6} />
          <text x={tag[0] + 75} y={tag[1] + 14} fontSize="11" fontWeight="700" textAnchor="middle" fill={flagging ? "#111827" : "#fff"}>
            {longCount} STAYING · {Math.floor(longest)} MIN
          </text>
        </g>
      )}

      <rect width={W} height={H} fill={`url(#scan${uid})`} />
      <rect width={W} height={H} fill={`url(#vig${uid})`} />

      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fill="#fff">
        <rect x="10" y="10" width="270" height="38" rx="4" fill="#000" opacity="0.5" />
        <text x="18" y="26" fontSize="13" fontWeight="700">
          {zone.id}
        </text>
        <text x="18" y="41" fontSize="10" opacity="0.85">
          {zone.view.length > 43 ? `${zone.view.slice(0, 42)}…` : zone.view}
        </text>
        <rect x={W - 170} y="10" width="160" height="22" rx="4" fill="#000" opacity="0.5" />
        <text x={W - 18} y="25" fontSize="12" textAnchor="end">
          {new Date(t).toLocaleDateString("en-US", { timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric" })} {formatClock(t, true)}
        </text>
        <rect x="10" y={H - 30} width="196" height="20" rx="4" fill="#000" opacity="0.55" />
        <circle cx="21" cy={H - 20} r="4" fill={running ? "#f59e0b" : "#9ca3af"} className={running ? "motion-safe:animate-pulse" : undefined} />
        <text x="30" y={H - 16} fontSize="11" fontWeight="700">
          {running ? "SIMULATED · NOT VIDEO" : "SIM PAUSED"}
        </text>
        <rect x={W - 150} y={H - 30} width="140" height="20" rx="4" fill="#000" opacity="0.55" />
        <text x={W - 18} y={H - 16} fontSize="11" textAnchor="end">
          {people.length} in view{longCount ? ` · ${longCount} ${limit}m+` : ""}
        </text>
      </g>
      {!running && (
        <g>
          <rect x={W / 2 - 120} y={H / 2 - 22} width="240" height="44" rx="8" fill="#000" opacity="0.6" />
          <text x={W / 2} y={H / 2 + 5} fontSize="15" fontWeight="700" fill="#fff" textAnchor="middle" fontFamily="ui-monospace, monospace">
            SIMULATED FEED PAUSED
          </text>
        </g>
      )}
    </svg>
  );
}

function HallwayScene({ end, back }: { end: number; back: boolean }) {
  const lockers: number[] = [];
  for (let z = 1.1; z < end - 1.6; z += 0.32) lockers.push(z);
  const floorLines: number[] = [];
  for (let z = 1; z < end; z *= 1.22) floorLines.push(z);
  const lights = back ? [1.6, 3.6] : [1.4, 2.7, 4.0, 5.3, 6.6];
  return (
    <g>
      <polygon points={poly([P(-1, CEIL, Z_NEAR), P(1, CEIL, Z_NEAR), P(1, CEIL, end), P(-1, CEIL, end)])} fill={back ? "#c9c8c0" : "#d6d5cd"} />
      <polygon points={poly([P(-1, 0, Z_NEAR), P(1, 0, Z_NEAR), P(1, 0, end), P(-1, 0, end)])} fill={back ? "#96978f" : "#a3a49c"} />
      <polygon points={poly([P(-1, 0, Z_NEAR), P(-1, CEIL, Z_NEAR), P(-1, CEIL, end), P(-1, 0, end)])} fill={back ? "#b8b7ae" : "#c4c3ba"} />
      <polygon points={poly([P(1, 0, Z_NEAR), P(1, CEIL, Z_NEAR), P(1, CEIL, end), P(1, 0, end)])} fill={back ? "#bbbab1" : "#c7c6bd"} />
      <polygon points={poly([P(-1, 0, end), P(1, 0, end), P(1, CEIL, end), P(-1, CEIL, end)])} fill="#9c9c93" />
      {back ? (
        <g>
          {/* Fire exit at the dead end */}
          <polygon points={poly([P(-0.35, 0, end), P(0.35, 0, end), P(0.35, 0.95, end), P(-0.35, 0.95, end)])} fill="#8b3a33" />
          <line x1={P(-0.3, 0.45, end)[0]} y1={P(0, 0.45, end)[1]} x2={P(0.3, 0.45, end)[0]} y2={P(0, 0.45, end)[1]} stroke="#d1d5db" strokeWidth="3" />
          <rect x={P(-0.14, 1.1, end)[0]} y={P(0, 1.1, end)[1]} width={(0.28 * F) / end} height={(0.08 * F) / end} fill="#3fae5a" />
        </g>
      ) : (
        <polygon points={poly([P(-0.3, 0, end), P(0.3, 0, end), P(0.3, 0.95, end), P(-0.3, 0.95, end)])} fill="#6f757b" />
      )}
      {floorLines.map((z) => (
        <line key={z} x1={P(-1, 0, z)[0]} y1={P(-1, 0, z)[1]} x2={P(1, 0, z)[0]} y2={P(1, 0, z)[1]} stroke="#7d7e78" strokeOpacity="0.45" strokeWidth={Math.max(0.5, 1.6 / z)} />
      ))}
      {lights.map((z) => (
        <polygon key={z} points={poly([P(-0.22, CEIL, z), P(0.22, CEIL, z), P(0.22, CEIL, z + 0.5), P(-0.22, CEIL, z + 0.5)])} fill="#fffdf0" opacity={back ? 0.7 : 0.9} />
      ))}
      {/* Lockers: both walls in a main hallway, one wall in a back hallway */}
      {(back ? [-1] : [-1, 1]).map((side) => (
        <g key={side}>
          <polygon points={poly([P(side, 0.05, 1.1), P(side, 0.86, 1.1), P(side, 0.86, end - 1.6), P(side, 0.05, end - 1.6)])} fill="#6e8196" />
          {lockers.map((z) => (
            <line key={z} x1={P(side, 0.05, z)[0]} y1={P(side, 0.05, z)[1]} x2={P(side, 0.86, z)[0]} y2={P(side, 0.86, z)[1]} stroke="#4f5f71" strokeWidth={Math.max(0.6, 2 / z)} />
          ))}
        </g>
      ))}
      {back ? (
        <polygon points={poly([P(1, 0, 2.2), P(1, 0.95, 2.2), P(1, 0.95, 2.65), P(1, 0, 2.65)])} fill="#8a6a4a" />
      ) : (
        <>
          {[2.4, 4.6].map((z) => (
            <polygon key={z} points={poly([P(1, 0, z), P(1, 0.95, z), P(1, 0.95, z + 0.45), P(1, 0, z + 0.45)])} fill="#8a6a4a" />
          ))}
          <polygon points={poly([P(-1, 0, 6.9), P(-1, 0.95, 6.9), P(-1, 0.95, 7.4), P(-1, 0, 7.4)])} fill="#8a6a4a" />
        </>
      )}
    </g>
  );
}

function StairwellScene() {
  const steps = 12;
  const stepW = (STAIR_X1 - STAIR_X0) / steps;
  const stepH = (FLOOR_Y - STAIR_TOP) / steps;
  const treads: string[] = [];
  let d = `M${STAIR_X0},${FLOOR_Y}`;
  for (let i = 0; i < steps; i++) {
    const x = STAIR_X0 + i * stepW;
    const y = FLOOR_Y - (i + 1) * stepH;
    d += ` L${x.toFixed(1)},${y.toFixed(1)} L${(x + stepW).toFixed(1)},${y.toFixed(1)}`;
    treads.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  d += ` L${STAIR_X1 + 40},${STAIR_TOP} L${STAIR_X1 + 40},${STAIR_TOP + 22} L${STAIR_X0 + 30},${FLOOR_Y} Z`;
  return (
    <g>
      {/* Back wall, floor and ceiling */}
      <rect width={W} height={H} fill="#c9c8bf" />
      <rect y="0" width={W} height="40" fill="#dddcd4" />
      <polygon points={`0,${FLOOR_Y - 20} ${W},${FLOOR_Y - 20} ${W},${H} 0,${H}`} fill="#a3a49c" />
      {[0, 1, 2, 3, 4].map((i) => (
        <line key={i} x1="0" y1={FLOOR_Y - 20 + i * 18} x2={W} y2={FLOOR_Y - 20 + i * 18} stroke="#7d7e78" strokeOpacity="0.35" />
      ))}
      {/* Doors along the hall */}
      <rect x="60" y={FLOOR_Y - 150} width="62" height="130" fill="#8a6a4a" />
      <rect x="70" y={FLOOR_Y - 140} width="16" height="40" fill="#cfd8dc" opacity="0.7" />
      <rect x="160" y={FLOOR_Y - 120} width="40" height="16" fill="#3fae5a" opacity="0.9" />
      {/* Shadowed alcove under the stairs */}
      <polygon points={`${STAIR_X0 + 30},${FLOOR_Y - 20} ${STAIR_X1 + 40},${STAIR_TOP + 22} ${STAIR_X1 + 40},${FLOOR_Y - 20}`} fill="#76776f" />
      {/* Stair flight */}
      <path d={d} fill="#b4b3aa" stroke="#6b6c66" strokeWidth="1.5" />
      {treads.map((pt) => {
        const [x, y] = pt.split(",").map(Number);
        return <line key={pt} x1={x} y1={y} x2={x + stepW} y2={y} stroke="#e2e1d9" strokeWidth="2" />;
      })}
      {/* Handrail */}
      <line x1={STAIR_X0 - 10} y1={FLOOR_Y - 60} x2={STAIR_X1 + 10} y2={STAIR_TOP - 50} stroke="#4b5563" strokeWidth="4" strokeLinecap="round" />
      {/* Ceiling lights */}
      {[90, 300, 520].map((x) => (
        <rect key={x} x={x} y="34" width="70" height="8" fill="#fffdf0" opacity="0.9" />
      ))}
    </g>
  );
}
