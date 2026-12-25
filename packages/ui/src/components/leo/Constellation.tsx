/**
 * The constellation Leo, from the real star positions, in a 200 × 100 box.
 * Regulus, "the heart of the lion", is LEO itself, in gold.
 */
export const REGULUS = { x: 148, y: 72 };

export const LEO_STARS = {
  denebola: { x: 35.6, y: 59.8 },
  zosma: { x: 74.6, y: 31.9 },
  chertan: { x: 74.5, y: 55.8 },
  algieba: { x: 135, y: 35.1 },
  adhafera: { x: 138.7, y: 18.3 },
  rasalas: { x: 165.4, y: 6.2 },
  algenubi: { x: 173.1, y: 16.7 },
  eta: { x: 149.1, y: 49.5 },
} as const;

export type LeoStar = keyof typeof LEO_STARS;

const path = (...points: Array<{ x: number; y: number }>) =>
  points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

const S = LEO_STARS;
/** Both start at Regulus, so activity flows outward from LEO. */
const LINES = [
  path(REGULUS, S.eta, S.algieba, S.adhafera, S.rasalas, S.algenubi),
  path(REGULUS, S.chertan, S.denebola, S.zosma, S.algieba),
];

interface ConstellationProps {
  /** Gold light runs along the lines while LEO is working or speaking. */
  active?: boolean;
  /** Draw the figure in once, on first paint. */
  drawIn?: boolean;
  /** Draw the stars too; off when the caller renders its own on top. */
  stars?: boolean;
  className?: string;
}

export function Constellation({ active, drawIn, stars, className }: ConstellationProps) {
  return (
    <svg aria-hidden viewBox="0 0 200 100" className={className} fill="none">
      {LINES.map((d) => (
        <g key={d} strokeLinecap="round" strokeLinejoin="round">
          <path
            d={d}
            pathLength={100}
            stroke="var(--color-text-muted)"
            strokeOpacity={0.6}
            strokeWidth={0.3}
            strokeDasharray={drawIn ? 100 : undefined}
            className={drawIn ? 'animate-[star-draw_1.6s_ease-in-out_both]' : undefined}
          />
          {active && (
            <path
              d={d}
              pathLength={100}
              stroke="var(--color-heart)"
              strokeWidth={0.55}
              strokeDasharray="9 91"
              className="animate-[star-flow_2.4s_linear_infinite] motion-reduce:hidden"
            />
          )}
        </g>
      ))}
      {stars &&
        Object.values(LEO_STARS).map((s, i) => (
          <circle
            key={i}
            cx={s.x}
            cy={s.y}
            r={i % 3 === 0 ? 1.1 : 0.8}
            fill="var(--color-text-primary)"
            className={
              drawIn
                ? 'origin-center animate-[star-lit_0.5s_ease-out_both] [transform-box:fill-box]'
                : undefined
            }
            style={drawIn ? { animationDelay: `${0.25 + i * 0.13}s` } : undefined}
          />
        ))}
      {stars && (
        <circle
          cx={REGULUS.x}
          cy={REGULUS.y}
          r={3}
          fill="var(--color-heart)"
          className={
            drawIn
              ? 'origin-center animate-[star-lit_0.7s_cubic-bezier(.2,1.6,.4,1)_1.4s_both] [transform-box:fill-box]'
              : undefined
          }
          style={{ filter: 'drop-shadow(0 0 3px var(--color-heart))' }}
        />
      )}
    </svg>
  );
}
