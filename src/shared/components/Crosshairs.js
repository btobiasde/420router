import { cn } from "@/shared/utils/cn";

const CORNERS = [
  { key: "tl", style: { top: -4, left: -4 } },
  { key: "tr", style: { top: -4, right: -4 } },
  { key: "bl", style: { bottom: -4, left: -4 } },
  { key: "br", style: { bottom: -4, right: -4 } },
];

export default function Crosshairs({ corners = ["tl", "tr", "bl", "br"], className }) {
  return (
    <span aria-hidden="true" className={cn("pointer-events-none absolute inset-0", className)}>
      {CORNERS.filter((corner) => corners.includes(corner.key)).map((corner) => (
        <span key={corner.key} className="crosshair" style={corner.style} />
      ))}
    </span>
  );
}
