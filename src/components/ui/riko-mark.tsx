"use client";

/* ═══════════════════════════════════════════════════════════════
   RikoMark — the brand mark, animated where it matters.

   Geometry is the canonical SVG from rikoai.in:

     <circle cx="50" cy="50" r="41" stroke-width="4" />
     <path d="M 18 74 Q 50 68 72 38" stroke-width="4" />
     <circle cx="72" cy="38" r="4.5" fill />

   Three elements, no approximation. The orbit reads bottom-left
   to top-right, terminating in the satellite dot.

   The mark is monochrome (ink #101010 in production source) so we
   render with `currentColor` and let context decide — light theme
   gets ink-on-white, dark theme gets white-on-ink, celebrations
   shift to Riko Green.

   Modes:
   - idle (default): static mark, no motion. The 99% case.
   - thinking: dot orbits along the path at 1.2s + soft halo pulse.
     For async / sync / loading states.
   - celebrating: one fast sweep along the path + green particle
     bloom + outer glow. For executed-state moments.
   - worried: tight slow orbit + color shifts to var(--orange).
     For runway < 3mo / urgent alerts. Used sparingly.

   Per the Emotional Design Roadmap, motion is restraint — celebrate
   state transitions, not renders. 1.4s mode max.
   ═══════════════════════════════════════════════════════════════ */

import { useId, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

export type RikoMarkMode = "idle" | "thinking" | "celebrating" | "worried";

interface RikoMarkProps {
  /** Render size in px. Brand-manual scale: 16 / 28 / 56 / 96. */
  size?: number;
  mode?: RikoMarkMode;
  /** Override the brand color. Defaults to currentColor — so the
   *  mark inherits from its container (text-1, white, ink, etc.). */
  color?: string;
  /** Aria label. */
  ariaLabel?: string;
}

/** The exact path from the production SVG. Drives both the visible
 *  arc and the orbital animation path for the satellite dot. */
const ORBIT_PATH = "M 18 74 Q 50 68 72 38";

/** Per-mode orbit duration (seconds). */
const orbitDuration: Record<Exclude<RikoMarkMode, "idle">, number> = {
  thinking: 1.6,
  celebrating: 0.9,
  worried: 14,
};

export function RikoMark({
  size = 28,
  mode = "idle",
  color,
  ariaLabel = "Riko",
}: RikoMarkProps) {
  const uid = useId();
  // Mode-specific tints. Worried shifts to orange; celebrating keeps
  // ink but layers green on the bloom. Idle/thinking inherit context.
  const strokeColor =
    color ?? (mode === "worried" ? "var(--orange)" : "currentColor");
  const accentColor = "var(--riko-green)";

  // For idle mode, the satellite dot sits at the natural end of the
  // path (72, 38) — the canonical resting position. For thinking and
  // celebrating it animates along the same path. For worried it
  // orbits slowly to convey unease without looking broken.
  const animateDot = mode !== "idle";

  return (
    <span
      role="img"
      aria-label={ariaLabel}
      style={{
        display: "inline-block",
        width: size,
        height: size,
        position: "relative",
        flexShrink: 0,
        lineHeight: 0,
        // Inherits color from parent — light theme renders ink-on-white,
        // dark theme renders white-on-ink. Use the `color` prop to
        // override (e.g., accent on celebration, orange on worried).
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 100 100"
        fill="none"
        style={{ display: "block", overflow: "visible" }}
      >
        <defs>
          {mode === "celebrating" && (
            <radialGradient id={`glow-${uid}`}>
              <stop offset="0%" stopColor={accentColor} stopOpacity="0.55" />
              <stop offset="60%" stopColor={accentColor} stopOpacity="0.12" />
              <stop offset="100%" stopColor={accentColor} stopOpacity="0" />
            </radialGradient>
          )}
        </defs>

        {/* Outer glow during celebration — green halo */}
        {mode === "celebrating" && (
          <motion.circle
            cx="50"
            cy="50"
            r="56"
            fill={`url(#glow-${uid})`}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1.6, opacity: [0, 1, 0] }}
            transition={{ duration: 1.1, ease: "easeOut" }}
            style={{ transformOrigin: "50px 50px" }}
          />
        )}

        {/* Soft pulsing halo for thinking */}
        {mode === "thinking" && (
          <motion.circle
            cx="50"
            cy="50"
            r="41"
            stroke={strokeColor}
            strokeWidth="2.5"
            strokeOpacity={0.35}
            fill="none"
            animate={{
              r: [41, 47, 41],
              strokeOpacity: [0.35, 0, 0.35],
            }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              ease: "easeOut",
            }}
          />
        )}

        {/* The sphere — exact production geometry */}
        <circle
          cx="50"
          cy="50"
          r="41"
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          opacity={mode === "worried" ? 0.7 : 1}
        />

        {/* The orbital arc — exact production path */}
        <path
          d={ORBIT_PATH}
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
          opacity={mode === "worried" ? 0.6 : 1}
        />

        {/* The satellite dot. In idle it sits at the natural end
            position (72, 38). In animated modes it travels along the
            same path so the motion matches the geometry. */}
        {!animateDot && (
          <circle cx="72" cy="38" r="4.5" fill={strokeColor} />
        )}

        {animateDot && (
          <motion.circle
            r="4.5"
            fill={strokeColor}
            animate={{ offsetDistance: ["0%", "100%"] }}
            transition={{
              duration: orbitDuration[mode as Exclude<RikoMarkMode, "idle">],
              repeat: mode === "celebrating" ? 0 : Infinity,
              ease: mode === "thinking" ? "linear" : "easeInOut",
            }}
            style={{
              offsetPath: `path('${ORBIT_PATH}')`,
              offsetRotate: "0deg",
              cx: 0,
              cy: 0,
            }}
          />
        )}

        {/* Celebration particle bloom — six green dots radiating out */}
        <AnimatePresence>
          {mode === "celebrating" &&
            [0, 60, 120, 180, 240, 300].map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const distance = 56;
              return (
                <motion.circle
                  key={deg}
                  r="2.5"
                  fill={accentColor}
                  initial={{ cx: 50, cy: 50, opacity: 0, scale: 0.4 }}
                  animate={{
                    cx: 50 + Math.cos(rad) * distance,
                    cy: 50 + Math.sin(rad) * distance,
                    opacity: [0, 1, 0],
                    scale: [0.4, 1, 0.2],
                  }}
                  transition={{ duration: 0.9, delay: 0.25, ease: "easeOut" }}
                />
              );
            })}
        </AnimatePresence>
      </svg>
    </span>
  );
}

/* ──────────────────────────────────────────────────────────────────
   RikoMarkBadge — ringed-tint wrapper for chat avatars and proposal
   cards. Soft tint background + the mark inside. Keeps the visual
   rhythm consistent across surfaces.
   ────────────────────────────────────────────────────────────────── */

export function RikoMarkBadge({
  size = 28,
  mode = "idle",
  tint = true,
}: {
  size?: number;
  mode?: RikoMarkMode;
  tint?: boolean;
}) {
  const inner = Math.round(size * 0.72);
  return (
    <span
      style={{
        width: size,
        height: size,
        display: "inline-grid",
        placeItems: "center",
        borderRadius: 999,
        background: tint
          ? "color-mix(in srgb, currentColor 6%, transparent)"
          : "transparent",
        border: tint
          ? "1px solid color-mix(in srgb, currentColor 14%, transparent)"
          : "none",
        flexShrink: 0,
      }}
    >
      <RikoMark size={inner} mode={mode} />
    </span>
  );
}

/* ──────────────────────────────────────────────────────────────────
   useCelebratingPulse — helper that flashes celebrating then returns
   to idle. Use when a parent component wants to fire the celebration
   on an event (proposal executed, payment landed, GST filed).
   ────────────────────────────────────────────────────────────────── */

export function useCelebratingPulse(durationMs = 1400): [RikoMarkMode, () => void] {
  const [mode, setMode] = useState<RikoMarkMode>("idle");
  const trigger = () => {
    setMode("celebrating");
    window.setTimeout(() => setMode("idle"), durationMs);
  };
  return [mode, trigger];
}
