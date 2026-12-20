"use client";

/**
 * A simulated fixed hallway security-camera view, drawn as a perspective SVG.
 * The camera looks down a school hallway at the bathroom ENTRANCES. Bathroom
 * interiors are never shown and are labeled "not monitored". The moving dots
 * are anonymous crossing markers generated from simulated entry/exit events;
 * no people, faces or images exist anywhere in this component.
 */
import { useId } from "react";
import { formatClock } from "@/lib/format";
import { GENDER_LABEL, getDestination } from "@/lib/school";
import type { CameraEvent, FacilityId } from "@/lib/types";

const W = 640;
const H = 360;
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

const DOOR_W = 0.55;
const DOOR_H = 0.92;
const DOOR_Z: Record<number, number[]> = { 1: [2.2], 2: [1.85, 3.1], 3: [1.7, 2.65, 3.75] };

export interface CameraDoor {
  id: FacilityId;
  events: CameraEvent[];
}

export function CameraView({ cameraId, location, doors, now, running }: { cameraId: string; location: string; doors: CameraDoor[]; now: number; running: boolean }) {
  const uid = useId().replace(/:/g, "");
  const zs = DOOR_Z[doors.length] ?? DOOR_Z[3];

  // Recent anonymous crossings (last ~5 s) become animated markers.
  const markers = running
    ? doors.flatMap((d, i) =>
        d.events
          .filter((e) => e.direction !== "correction" && now - e.at < 5200 && e.at <= now + 500)
          .slice(0, 4)
          .map((e) => {
            const zMid = zs[i] + DOOR_W / 2;
            const hall = P(0.15, 0.42, zMid + 0.55);
            const door = P(0.97, 0.42, zMid);
            const [from, to] = e.direction === "entry" ? [hall, door] : [door, hall];
            const r = (0.075 * F) / zMid;
            return { id: e.id, from, to, r, dir: e.direction };
          }),
      )
    : [];

  const lockers: number[] = [];
  for (let z = 1.1; z < 6.4; z += 0.32) lockers.push(z);
  const floorLines: number[] = [];
  for (let z = 1; z < Z_FAR; z *= 1.22) floorLines.push(z);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Simulated hallway camera ${cameraId} at ${location}, showing ${doors.length} bathroom entrances. Interiors not monitored.`}>
      <defs>
        <linearGradient id={`lw${uid}`} x1="0" x2="1">
          <stop offset="0" stopColor="#d9d8cf" />
          <stop offset="1" stopColor="#a9a99f" />
        </linearGradient>
        <linearGradient id={`rw${uid}`} x1="1" x2="0">
          <stop offset="0" stopColor="#dcdbd2" />
          <stop offset="1" stopColor="#a7a79d" />
        </linearGradient>
        <linearGradient id={`fl${uid}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#b9bab2" />
          <stop offset="1" stopColor="#8e8f88" />
        </linearGradient>
        <linearGradient id={`cl${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e9e8e1" />
          <stop offset="1" stopColor="#b8b7af" />
        </linearGradient>
        <pattern id={`hatch${uid}`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="#39414b" />
          <line x1="0" y1="0" x2="0" y2="6" stroke="#4b5563" strokeWidth="2.5" />
        </pattern>
        <pattern id={`scan${uid}`} width="4" height="3" patternUnits="userSpaceOnUse">
          <rect width="4" height="1" fill="#000" opacity="0.07" />
        </pattern>
        <radialGradient id={`vig${uid}`} cx="0.5" cy="0.45" r="0.75">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.55" />
        </radialGradient>
        <filter id={`cctv${uid}`}>
          <feColorMatrix type="saturate" values={running ? "0.45" : "0"} />
        </filter>
        <filter id={`noise${uid}`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <filter id={`glow${uid}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <g filter={`url(#cctv${uid})`}>
        {/* Ceiling, floor and walls */}
        <polygon points={poly([P(-1, CEIL, Z_NEAR), P(1, CEIL, Z_NEAR), P(1, CEIL, Z_FAR), P(-1, CEIL, Z_FAR)])} fill={`url(#cl${uid})`} />
        <polygon points={poly([P(-1, 0, Z_NEAR), P(1, 0, Z_NEAR), P(1, 0, Z_FAR), P(-1, 0, Z_FAR)])} fill={`url(#fl${uid})`} />
        <polygon points={poly([P(-1, 0, Z_NEAR), P(-1, CEIL, Z_NEAR), P(-1, CEIL, Z_FAR), P(-1, 0, Z_FAR)])} fill={`url(#lw${uid})`} />
        <polygon points={poly([P(1, 0, Z_NEAR), P(1, CEIL, Z_NEAR), P(1, CEIL, Z_FAR), P(1, 0, Z_FAR)])} fill={`url(#rw${uid})`} />
        {/* Far wall with a doorway and exit sign */}
        <polygon points={poly([P(-1, 0, Z_FAR), P(1, 0, Z_FAR), P(1, CEIL, Z_FAR), P(-1, CEIL, Z_FAR)])} fill="#9c9c93" />
        <polygon points={poly([P(-0.28, 0, Z_FAR), P(0.28, 0, Z_FAR), P(0.28, 0.95, Z_FAR), P(-0.28, 0.95, Z_FAR)])} fill="#6f757b" />
        <rect x={P(-0.12, 1.12, Z_FAR)[0]} y={P(0, 1.12, Z_FAR)[1]} width={(0.24 * F) / Z_FAR} height={(0.07 * F) / Z_FAR} fill="#3fae5a" />

        {/* Floor tiles */}
        {floorLines.map((z) => (
          <line key={z} x1={P(-1, 0, z)[0]} y1={P(-1, 0, z)[1]} x2={P(1, 0, z)[0]} y2={P(1, 0, z)[1]} stroke="#7d7e78" strokeOpacity="0.45" strokeWidth={Math.max(0.5, 1.6 / z)} />
        ))}
        {[-0.5, 0, 0.5].map((x) => (
          <line key={x} x1={P(x, 0, Z_NEAR)[0]} y1={P(x, 0, Z_NEAR)[1]} x2={P(x, 0, Z_FAR)[0]} y2={P(x, 0, Z_FAR)[1]} stroke="#7d7e78" strokeOpacity="0.35" strokeWidth="1" />
        ))}
        {/* Floor shine under the lights */}
        <polygon points={poly([P(-0.35, 0, 1.2), P(0.35, 0, 1.2), P(0.2, 0, 6), P(-0.2, 0, 6)])} fill="#fff" opacity="0.08" />

        {/* Ceiling light panels */}
        {[1.4, 2.7, 4.0, 5.3, 6.6].map((z) => (
          <polygon key={z} points={poly([P(-0.22, CEIL, z), P(0.22, CEIL, z), P(0.22, CEIL, z + 0.5), P(-0.22, CEIL, z + 0.5)])} fill="#fffdf0" filter={`url(#glow${uid})`} />
        ))}

        {/* Lockers along the left wall */}
        <polygon points={poly([P(-1, 0.05, 1.1), P(-1, 0.86, 1.1), P(-1, 0.86, 6.4), P(-1, 0.05, 6.4)])} fill="#6e8196" />
        {lockers.map((z) => (
          <g key={z}>
            <line x1={P(-1, 0.05, z)[0]} y1={P(-1, 0.05, z)[1]} x2={P(-1, 0.86, z)[0]} y2={P(-1, 0.86, z)[1]} stroke="#4f5f71" strokeWidth={Math.max(0.6, 2 / z)} />
            <line x1={P(-1, 0.7, z + 0.08)[0]} y1={P(-1, 0.7, z + 0.08)[1]} x2={P(-1, 0.7, z + 0.22)[0]} y2={P(-1, 0.7, z + 0.22)[1]} stroke="#3f4b58" strokeWidth={Math.max(0.6, 2.4 / z)} />
          </g>
        ))}
        {/* Classroom door on the left, far down the hall */}
        <polygon points={poly([P(-1, 0, 6.9), P(-1, 0.95, 6.9), P(-1, 0.95, 7.4), P(-1, 0, 7.4)])} fill="#8a6a4a" />
        {/* Baseboards */}
        <line x1={P(1, 0.03, Z_NEAR)[0]} y1={P(1, 0.03, Z_NEAR)[1]} x2={P(1, 0.03, Z_FAR)[0]} y2={P(1, 0.03, Z_FAR)[1]} stroke="#5b5d58" strokeWidth="2" />

        {/* Bathroom entrances on the right wall */}
        {doors.map((d, i) => {
          const z1 = zs[i];
          const z2 = z1 + DOOR_W;
          const dest = getDestination(d.id);
          const zm = z1 + DOOR_W / 2;
          const doorPts = [P(1, 0, z1), P(1, DOOR_H, z1), P(1, DOOR_H, z2), P(1, 0, z2)];
          const [lx, ly] = P(1, DOOR_H / 2, zm);
          const fs = Math.max(6, 24 / zm);
          const sign = [P(1, DOOR_H + 0.06, z1 + 0.04), P(1, DOOR_H + 0.2, z1 + 0.04), P(1, DOOR_H + 0.2, z2 - 0.04), P(1, DOOR_H + 0.06, z2 - 0.04)];
          const [sx, sy] = P(1, DOOR_H + 0.13, zm);
          const recent = running && d.events.some((e) => e.direction !== "correction" && now - e.at < 1500 && e.at <= now + 500);
          return (
            <g key={d.id}>
              {/* Doorway frame and the unmonitored interior */}
              <polygon points={poly(doorPts)} fill={`url(#hatch${uid})`} stroke="#2b3138" strokeWidth={Math.max(1, 3 / zm)} />
              <text x={lx - fs * 0.6} y={ly - fs * 0.2} fontSize={fs * 0.62} fill="#f3f4f6" fontWeight="700" textAnchor="middle" fontFamily="ui-monospace, monospace" opacity="0.9">
                NOT
              </text>
              <text x={lx - fs * 0.6} y={ly + fs * 0.55} fontSize={fs * 0.62} fill="#f3f4f6" fontWeight="700" textAnchor="middle" fontFamily="ui-monospace, monospace" opacity="0.9">
                MONITORED
              </text>
              {/* Restroom sign */}
              <polygon points={poly(sign)} fill="#1f4e8c" />
              <text x={sx - 3} y={sy + fs * 0.22} fontSize={fs * 0.55} fill="#fff" fontWeight="700" textAnchor="middle" fontFamily="Arial, sans-serif">
                {dest.gender === "neutral" ? "ALL GENDER" : dest.gender === "girls" ? "GIRLS" : "BOYS"}
              </text>
              {/* Entrance detection zone and the virtual counting line */}
              <polygon points={poly([P(0.55, 0, z1 - 0.05), P(0.98, 0, z1 - 0.05), P(0.98, 0, z2 + 0.05), P(0.55, 0, z2 + 0.05)])} fill="#38bdf8" fillOpacity={recent ? 0.28 : 0.13} stroke="#38bdf8" strokeOpacity="0.55" strokeDasharray="4 3" strokeWidth="1" />
              <line x1={P(0.8, 0, z1 - 0.05)[0]} y1={P(0.8, 0, z1 - 0.05)[1]} x2={P(0.8, 0, z2 + 0.05)[0]} y2={P(0.8, 0, z2 + 0.05)[1]} stroke={recent ? "#a5f3fc" : "#22d3ee"} strokeWidth={recent ? 3.5 : 2.5} strokeLinecap="round" filter={`url(#glow${uid})`} />
            </g>
          );
        })}
      </g>

      {/* Anonymous crossing markers (no people are drawn) */}
      {markers.map((m) => (
        <g key={m.id} className="cam-marker" style={{ ["--dx" as string]: `${m.to[0] - m.from[0]}px`, ["--dy" as string]: `${m.to[1] - m.from[1]}px` }}>
          <circle cx={m.from[0]} cy={m.from[1]} r={m.r + 3} fill="none" stroke={m.dir === "entry" ? "#22d3ee" : "#facc15"} strokeWidth="1.5" opacity="0.8" />
          <circle cx={m.from[0]} cy={m.from[1]} r={m.r} fill={m.dir === "entry" ? "#22d3ee" : "#facc15"} opacity="0.9" />
        </g>
      ))}

      {/* CCTV texture */}
      <rect width={W} height={H} filter={`url(#noise${uid})`} opacity="0.07" />
      <rect width={W} height={H} fill={`url(#scan${uid})`} />
      <rect width={W} height={H} fill={`url(#vig${uid})`} />

      {/* On-screen overlay */}
      <g fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fill="#fff">
        <rect x="10" y="10" width="262" height="38" rx="4" fill="#000" opacity="0.45" />
        <text x="18" y="26" fontSize="13" fontWeight="700">
          {cameraId}
        </text>
        <text x="18" y="41" fontSize="10" opacity="0.85">
          {location.length > 42 ? `${location.slice(0, 41)}…` : location}
        </text>
        <rect x={W - 170} y="10" width="160" height="22" rx="4" fill="#000" opacity="0.45" />
        <text x={W - 18} y="25" fontSize="12" textAnchor="end">
          {new Date(now).toLocaleDateString("en-US", { timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric" })} {formatClock(now, true)}
        </text>
        <rect x="10" y={H - 30} width="118" height="20" rx="4" fill="#000" opacity="0.5" />
        <circle cx="21" cy={H - 20} r="4" fill={running ? "#f59e0b" : "#9ca3af"} className={running ? "motion-safe:animate-pulse" : undefined} />
        <text x="30" y={H - 16} fontSize="11" fontWeight="700">
          {running ? "SIMULATED" : "SIM PAUSED"}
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

export const doorLabel = (id: FacilityId) => {
  const d = getDestination(id);
  return d.gender ? GENDER_LABEL[d.gender] : d.shortName;
};
