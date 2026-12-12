import { useId, type CSSProperties } from "react";
import { mulberry32 } from "@/data/skyLayout";

const blue = "#abe0f5";
const rose = "#f4bbdb";
const dusk = "#9487bf";
const glass = "var(--project-glass)";

function Spark({ x, y, r, color = blue }: { x: number; y: number; r: number; color?: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${r / 10})`} stroke="none" color={color}>
      <circle r="26" fill="var(--project-light)" />
      <path d="M0-11Q1-1 9 0Q1 1 0 11Q-1 1-9 0Q-1-1 0-11" fill="currentColor" />
    </g>
  );
}

// Guest slots stay fixed even when the two groups change places. The small
// marks are drawn on a separate 24px grid so fine lines don't blur together.
const plates = [
  { // PwNo — completion menu
    mark: "M3 6h18v12H3zM6 10l3 2-3 2m6 0h5",
    art: <>
      <rect x="-91" y="-60" width="151" height="106" rx="9" fill={glass} />
      <path d="M-91-39H60M-69-30V37" stroke={dusk} />
      <path d="M-79-49h.1m7 0h.1m7 0h.1" stroke={rose} strokeWidth="3" />
      <path d="M-57-21h20m8 0h37M-43-7h31M-43 7h12M-57 27h18" stroke={blue} strokeWidth="2.5" />
      <path d="M-80-21h2m-2 14h2m-2 14h2m-2 20h2M16-21h16M-4-7h19" stroke={dusk} strokeWidth="2" />
      <path d="M23-14V0" stroke={rose} strokeWidth="2" />
      <rect x="-15" y="2" width="105" height="61" rx="6" fill={glass} stroke={blue} />
      <rect x="-10" y="7" width="95" height="17" rx="3" fill={blue} fillOpacity=".16" stroke="none" />
      <path d="M16 16h35m6 0h9" stroke={blue} strokeWidth="2.4" />
      <path d="M1 30l4 4-4 4-4-4zM-2 48h6v6h-6zM16 34h23m6 0h9M16 51h44" stroke={dusk} />
      <path d="M70 19l7 22 4-9 10-3Z" fill="#211b3a" />
      <Spark x={1} y={16} r={7} />
      <Spark x={80} y={-36} r={10} color={rose} />
      <Spark x={94} y={-50} r={4} />
    </>,
  },
  { // NoPwnDocker — three containers sharing a corner
    mark: "M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M3 12l9 5 9-5",
    art: <>
      {[[42, 3], [-42, 3], [0, -58]].map(([x, y]) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path d="M0-10 42 10V51L0 71-42 51V10Z" fill={glass} />
          <path d="M-42 10 0 30 42 10 0-10Z" fill={blue} fillOpacity=".1" />
          <path d="M0 30V71M-21 0 21 20M-32 23v18m9-14v18m9-14v18" stroke={dusk} />
          <path d="M11 35l20-10M11 43l12-6" stroke={blue} />
        </g>
      ))}
      <Spark x={0} y={-48} r={11} color={rose} />
      <Spark x={72} y={-26} r={7} />
      <Spark x={-79} y={-11} r={4} />
    </>,
  },
  { // Dojo — notes and a constellation in the margin
    mark: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M5 9h4m-4 4h3",
    art: <>
      <path d="M-96-26-85 53Q-37 42 0 64Q37 42 85 53L96-26 0 0Z" fill={glass} stroke={dusk} />
      <path d="M0-21Q-36-49-89-36L-79 43Q-34 33 0 58Q34 33 79 43L89-36Q36-49 0-21Z" fill={glass} />
      <path d="M0-21V58M-83-30l9 66M83-30 74 36" stroke={dusk} />
      <path d="M-68-16q23-3 43 7M-66-3q25-2 50 11M-64 10q25-2 48 11M-63 23q17-2 30 4M17 27q18-9 45-10" stroke={dusk} />
      <path d="M16 7 34-16 53-9 62-47 44-64" stroke={blue} strokeDasharray="2 4" />
      <Spark x={16} y={7} r={4} />
      <Spark x={34} y={-16} r={8} />
      <Spark x={53} y={-9} r={4} />
      <Spark x={62} y={-47} r={12} color={rose} />
      <Spark x={44} y={-64} r={4} />
    </>,
  },
  { // glibc — a lens resolving a star map
    mark: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0zM15 15l6 6M10 7v6m-3-3h6",
    art: <>
      <path d="M-118 3-83-17-15 1 50-40 104-21M-83-17-70 39-30 59" stroke={dusk} strokeDasharray="2 5" />
      <path d="M12 28 57 70Q64 76 71 69T70 55L25 14Z" fill={glass} />
      <path d="M23 37 36 24M28 42 41 29M55 53l10 9" stroke={rose} />
      <circle cx="-18" cy="-13" r="55" fill={glass} />
      <circle cx="-18" cy="-13" r="47" stroke={dusk} />
      <path d="M-57-22Q-50-48-27-52M-56-11v2" stroke={blue} strokeWidth="2.5" />
      <path d="M-51-8-25 7 9-22M-25 7-19-27" stroke={blue} opacity=".65" />
      <Spark x={-25} y={7} r={16} color={rose} />
      <Spark x={-51} y={-8} r={5} />
      <Spark x={-19} y={-27} r={6} />
      <Spark x={9} y={-22} r={8} />
      <Spark x={104} y={-21} r={5} />
    </>,
  },
  { // NoKrnDocker — a package seated in a chip
    mark: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
    art: <>
      <path d="M-114-22h27l22 22M-99 34h32l19-19M114 1H77L60 18M88 52H61L44 35" stroke={dusk} strokeDasharray="2 4" />
      <path d="M-77 0v14L0 62 77 14V0" fill={glass} />
      <path d="M-77 0 0-47 77 0 0 47Z" fill={glass} />
      {[-1, 1].map(side => (
        <g key={side} transform={`scale(${side} 1)`}>
          <path d="M17 46l8 6v9m5-23 8 6v9m5-23 8 6v9m5-23 8 6v9" stroke={blue} strokeWidth="2.4" />
        </g>
      ))}
      <path d="M0-69 39-46V-4L0 19-39-4V-46Z" fill={glass} stroke={blue} />
      <path d="M-39-46 0-23 39-46 0-69Z" fill={blue} fillOpacity=".15" stroke={blue} />
      <path d="M0-23V19M-18-58 21-35M-28-27v14m8-9v14" stroke={dusk} />
      <Spark x={20} y={-16} r={11} color={rose} />
      <Spark x={-114} y={-22} r={6} />
      <Spark x={88} y={52} r={5} />
    </>,
  },
  { // pastebin-worker — a note leaving the clipboard
    mark: "M4 4h4m8 0h3v6M4 4v17h9M8 2h8v4H8zM10 15l12-4-4 11-2-5zM16 17l6-6",
    art: <>
      <rect x="-74" y="-55" width="97" height="120" rx="9" fill={glass} />
      <path d="M-64-44H13V54H-64Z" stroke={dusk} />
      <path d="M-48-38V-59H-35a10 10 0 0 1 20 0H-2v21Z" fill={glass} />
      <path d="M-49-18l10 8-10 8M-32-2h11" stroke={blue} strokeWidth="2.5" />
      <path d="M-49 15h31M-49 27h45M-49 39h19" stroke={dusk} />
      <path d="M4 39Q87 94 67 9" stroke={rose} strokeDasharray="2 5" />
      <path d="M-4-4 97-54 66 28 40-5Z" fill={glass} stroke={blue} />
      <path d="M40-5 97-54 49 6 38 18Z" fill={blue} fillOpacity=".24" stroke={blue} />
      <Spark x={97} y={-54} r={11} color={rose} />
      <Spark x={52} y={54} r={5} />
    </>,
  },
  { // sts2_typing — the second player is still typing
    mark: "M3 4h13v10H8l-5 4zM10 14v4h6l5 3V10h-5M7 9h.2m4 0h.2",
    art: <>
      <path d="M-64-57H8a26 26 0 0 1 26 26v16A26 26 0 0 1 8 11H-42L-70 30-65 11Q-90 9-90-15v-16A26 26 0 0 1-64-57Z" fill={glass} />
      <path d="M-66-32h29m10 0H8M-66-16h32" stroke={blue} strokeWidth="3" />
      <path d="M7-6h57a26 26 0 0 1 26 26v5q0 23-23 26l5 18-27-18H7a26 26 0 0 1-26-26v-5A26 26 0 0 1 7-6Z" fill={glass} stroke={rose} />
      <Spark x={12} y={23} r={5} />
      <Spark x={35} y={23} r={8} />
      <Spark x={58} y={23} r={11} color={rose} />
      <Spark x={55} y={-42} r={7} color={rose} />
    </>,
  },
  { // FRU-Sim — eight party positions
    mark: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0zM12 5l2 5 5 2-5 2-2 5-2-5-5-2 5-2z",
    art: <>
      <circle r="77" stroke={dusk} strokeDasharray="1 6" />
      <circle r="64" fill={glass} />
      <path d="M0-64 64 0 0 64-64 0ZM-45-45H45V45H-45Z" stroke={dusk} opacity=".7" />
      <circle r="31" stroke={dusk} strokeDasharray="3 5" />
      {Array.from({length: 8}, (_, i) => (
        <g key={i} transform={`rotate(${45 * i})`} stroke={i % 2 ? rose : blue}>
          <circle cy="-64" r="7" fill="#201933" />
          <path d="M0-53V-38M-3-41l3 3 3-3" />
        </g>
      ))}
      <path d="M-7-80 0-89 7-80" stroke={rose} />
      <Spark x={0} y={0} r={19} color={rose} />
    </>,
  },
  { // rhinebar — a floating bar over a mountain wallpaper
    mark: "M2 4h20v16H2zM2 9h20M5 6.5h2m9 0h3M5 17l5-5 3 3 2-1 4 3",
    art: <>
      <rect x="-87" y="-41" width="174" height="104" rx="8" fill={glass} />
      <path d="M-87 23-41-9 12 31 55 2 87 23V54Q87 63 79 63H-79Q-87 63-87 54Z" fill="#393159" stroke={dusk} />
      <path d="M-87 40-53 23-26 35 19 8 87 43V55Q87 63 79 63H-79Q-87 63-87 55Z" fill={glass} />
      <path d="M32-31A15 15 0 1 0 50-13 15 15 0 0 1 32-31" fill={rose} stroke="none" />
      <rect x="-100" y="-72" width="200" height="22" rx="11" fill={glass} stroke={blue} />
      <path d="M-83-61h15m9 0h.1m8 0h.1m41 0h20m52 0h4m7 0h10" stroke={blue} strokeWidth="3" />
      <Spark x={-10} y={-21} r={7} />
      <Spark x={61} y={-26} r={3} />
      <Spark x={-53} y={-28} r={4} color={rose} />
    </>,
  },
  { // Obsidian — a clothbound bullet journal
    mark: "M5 19a2 2 0 0 1 2-2h12V3H7Q5 3 5 5v14q0 2 2 2h12M9 3v14m4-14v8l2-2 2 2V3",
    art: <>
      <g transform="rotate(10)">
        <path d="M-55 53V-54Q-55-66-42-66H49V65H-42Q-55 65-55 53Z" fill={glass} />
        <path d="M48 41H-42Q-55 41-55 53T-42 65H49M-38-66V41M-39 49H44M-39 56H44" stroke={dusk} />
        <path d="M15 51V78L23 70 31 78V51" fill="#543457" stroke={rose} />
        <path d="M4 21-23-16-8-39H18L32-16Z" stroke={blue} />
        <path d="M-23-16H32M-8-39-11-16 4 21 19-16 18-39" stroke={dusk} />
        <Spark x={4} y={-16} r={11} color={rose} />
      </g>
      <Spark x={-67} y={-37} r={7} />
      <Spark x={70} y={36} r={4} />
    </>,
  },
  { // beancount-gs — two sides of the ledger
    mark: "M12 3v18M7 21h10M3 6h18M5 6l-4 9h8zm14 0-4 9h8z",
    art: <>
      <path d="M-34 63Q0 53-4 18V-37H4V18Q0 53 34 63Z" fill={glass} />
      <path d="M-98 18-65-36-32 18M32 18 65-36 98 18" stroke={dusk} />
      <path d="M-76-34Q-57-34-42-41T0-38Q26-48 42-41T76-34" />
      <path d="M-98 18Q-65 62-32 18ZM32 18Q65 62 98 18Z" fill={glass} />
      <path d="M-86 24h42M44 24h42M-41 69H41" stroke={dusk} />
      <circle cy="-38" r="10" fill={glass} />
      <circle cx="65" cy="2" r="13" stroke={blue} />
      <path d="M65-6V10M57 2H73" stroke={blue} />
      <Spark x={-65} y={2} r={15} color={rose} />
      <Spark x={0} y={-62} r={10} />
    </>,
  },
  { // ani — timed comments drifting through a frame
    mark: "M4 6V4h16v16H4v-6M1 10h6m-5 3h3m5-5 6 4-6 4zM15 7h8",
    art: <>
      <rect x="-84" y="-58" width="168" height="117" rx="10" fill={glass} />
      <path d="M-84 33H84M-66 46H67" stroke={dusk} />
      <path d="M-66 46H-8" stroke={blue} strokeWidth="2" />
      <path d="M-14-30 22-8-14 14Z" fill={blue} fillOpacity=".13" stroke={blue} />
      <path d="M-110-36h37m8 0h20M40-20h23m9 0h40M-60 1h23M33 17h13m8 0h39" stroke={rose} strokeWidth="3" />
      <path d="M-95-20h32m9 0h11M16-42h42m9 0h32M-114 16h27m10 0h18" stroke={blue} strokeWidth="2" />
      <Spark x={-8} y={46} r={8} />
      <Spark x={-96} y={1} r={7} color={rose} />
      <Spark x={112} y={-42} r={5} />
    </>,
  },
];

const rand = mulberry32(42);
const dust = Array.from({ length: 64 }, () =>
  `M${Math.round(rand() * 274 - 137)} ${Math.round(rand() * 178 - 89)}h.1`
).join("");

export function ProjectMark({ index }: { index: number }) {
  return (
    <svg className="project-mark" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor"
      strokeWidth="1.35" strokeLinejoin="round" strokeLinecap="round" fill="none">
      <path d={(plates[index] ?? plates[0]).mark} />
    </svg>
  );
}

export function ProjectPrint({ index }: { index: number }) {
  const id = useId();
  return (
    <svg className="project-print" viewBox="-160 -108 320 216" fill="none" aria-hidden="true"
      style={{ "--project-glass": `url(#${id}-glass)`, "--project-light": `url(#${id}-light)` } as CSSProperties}>
      <defs>
        <linearGradient id={`${id}-glass`} x1="0" y1="0" x2=".5" y2="1">
          <stop stopColor="#363355" />
          <stop offset=".64" stopColor="#19142d" />
          <stop offset="1" stopColor="#30203d" />
        </linearGradient>
        <radialGradient id={`${id}-light`}>
          <stop stopColor="currentColor" stopOpacity=".46" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d={dust} stroke="#ded5ff" strokeLinecap="round" opacity=".56" strokeWidth="1.5" />
      <g key={index} className="project-stamp" stroke="#ddd2f9" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round">
        {(plates[index] ?? plates[0]).art}
      </g>
    </svg>
  );
}
