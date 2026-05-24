"use client";

/* ═══════════════════════════════════════════════════════════════
   RikoMark — the animated brand mascot.

   The canonical identity is the production logo at rikoai.in
   (/public/riko-logo.png). For idle/static contexts we render that
   PNG directly so the brand identity matches production exactly.

   For dynamic states (thinking / celebrating / worried) we render
   an SVG approximation of the mark and animate it — the dot
   orbits along the arc, particle blooms fire on celebration,
   color shifts on worried. The visual transition between PNG and
   SVG is invisible because both representations match.

   Per Brand Manual section 02: "a circle crossed by an orbital arc
   terminating in a dot — a globe with a satellite. It evokes the
   operating layer that sits above the books."

   Modes:
   - idle (default): PNG of the production mark. Static, faithful.
   - thinking: SVG with dot orbiting at 1.2s + pulsing halo.
   - celebrating: SVG with one fast sweep + green particle bloom
     + outer glow. Duolingo's "small win" pattern.
   - worried: SVG with slow tight orbit + orange shift. Reserved
     for low-runway / urgent alerts.

   Sizes match the manual: 16 / 28 / 56 / 96.
   ═══════════════════════════════════════════════════════════════ */

import { useEffect, useState, useId } from "react";
import { motion, AnimatePresence } from "framer-motion";
import Image from "next/image";

export type RikoMarkMode = "idle" | "thinking" | "celebrating" | "worried";

interface RikoMarkProps {
  /** Render size in px. Per manual: 16 (favicon), 28 (chrome),
   *  56-96 (featured). */
  size?: number;
  mode?: RikoMarkMode;
  /** Override the brand color (e.g., for inverted-on-dark surfaces).
   *  Defaults to var(--riko-green) #16A34A. */
  color?: string;
  /** Background tint for the circle interior. Default transparent. */
  fill?: string;
  /** Label for screen readers. */
  ariaLabel?: string;
}

/** Per-mode orbit duration (seconds). */
const orbitDuration: Record<RikoMarkMode, number> = {
  idle: 8,
  thinking: 1.2,
  celebrating: 0.9,
  worried: 12,
};

/** Per-mode color override. */
const modeColor: Record<RikoMarkMode, string | undefined> = {
  idle: undefined,
  thinking: undefined,
  celebrating: undefined,
  worried: "var(--orange)",
};

export function RikoMark({
  size = 28,
  mode = "idle",
  color,
  fill = "transparent",
  ariaLabel = "Riko",
}: RikoMarkProps) {
  const uid = useId();

  // For idle/static contexts use the canonical production logo PNG
  // from rikoai.in. This is the exact mark the user sees on the
  // marketing site — keeps brand identity continuous. We swap to
  // the SVG-animated version only for dynamic states.
  if (mode === "idle") {
    return (
      <span
        role="img"
        aria-label={ariaLabel}
        style={{
          display: "inline-block",
          width: size,
          height: size,
          flexShrink: 0,
          position: "relative",
        }}
      >
        <Image
          src="/riko-logo.png"
          alt={ariaLabel}
          width={size}
          height={size}
          priority={size >= 56}
          style={{ display: "block", objectFit: "contain" }}
        />
      </span>
    );
  }

  const actualColor = color ?? modeColor[mode] ?? "var(--riko-green)";
  const stroke = Math.max(1.5, size / 18);

  // Geometry — circle inset by stroke, orbital arc from top-right
  // (45°) sweeping to bottom-left, terminating in a dot.
  // The orbit reads top-right to bottom-left per the brand manual.
  const r = size / 2 - stroke;
  const cx = size / 2;
  const cy = size / 2;

  // Arc endpoints — small inset from circle edge so the dot sits
  // just inside the orbit boundary.
  const arcInset = stroke * 0.4;
  const ax1 = cx + (r - arcInset) * Math.cos((-45 * Math.PI) / 180);
  const ay1 = cy + (r - arcInset) * Math.sin((-45 * Math.PI) / 180);
  const ax2 = cx + (r - arcInset) * Math.cos((135 * Math.PI) / 180);
  const ay2 = cy + (r - arcInset) * Math.sin((135 * Math.PI) / 180);
  // Curve control — a flat ellipse so the arc reads as an orbit
  // crossing the sphere (not a straight chord).
  const arcRx = r * 1.4;
  const arcRy = r * 0.42;
  const arcRotation = -45;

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
      }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        fill="none"
        style={{ display: "block", overflow: "visible" }}
      >
        <defs>
          {mode === "celebrating" && (
            <radialGradient id={`glow-${uid}`}>
              <stop offset="0%" stopColor={actualColor} stopOpacity="0.55" />
              <stop offset="60%" stopColor={actualColor} stopOpacity="0.12" />
              <stop offset="100%" stopColor={actualColor} stopOpacity="0" />
            </radialGradient>
          )}
        </defs>

        {/* Outer glow during celebration */}
        {mode === "celebrating" && (
          <motion.circle
            cx={cx}
            cy={cy}
            r={r + stroke * 1.5}
            fill={`url(#glow-${uid})`}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1.6, opacity: [0, 1, 0] }}
            transition={{ duration: 1.1, ease: "easeOut" }}
            style={{ transformOrigin: `${cx}px ${cy}px` }}
          />
        )}

        {/* Soft pulsing halo for thinking state */}
        {mode === "thinking" && (
          <motion.circle
            cx={cx}
            cy={cy}
            r={r}
            stroke={actualColor}
            strokeWidth={stroke * 0.6}
            strokeOpacity={0.3}
            fill="none"
            animate={{
              r: [r, r + stroke * 1.4, r],
              strokeOpacity: [0.3, 0, 0.3],
            }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              ease: "easeOut",
            }}
          />
        )}

        {/* The sphere */}
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={fill}
          stroke={actualColor}
          strokeWidth={stroke}
          opacity={mode === "worried" ? 0.7 : 1}
        />

        {/* Orbital arc — an elliptical curve crossing the sphere
            top-right to bottom-left (locked per brand manual). */}
        <path
          d={`M ${ax1} ${ay1} A ${arcRx} ${arcRy} ${arcRotation} 0 1 ${ax2} ${ay2}`}
          stroke={actualColor}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          opacity={mode === "worried" ? 0.6 : 1}
        />

        {/* The dot — the satellite. This is what actually orbits. */}
        <motion.circle
          cx={ax1}
          cy={ay1}
          r={stroke * 1.4}
          fill={actualColor}
          animate={
            mode === "celebrating"
              ? {
                  // One fast sweep, then settle at the end of the arc
                  offsetDistance: ["0%", "100%"],
                }
              : {
                  // Continuous orbit on the arc path
                  offsetDistance: ["0%", "100%"],
                }
          }
          transition={{
            duration: orbitDuration[mode],
            repeat: mode === "celebrating" ? 0 : Infinity,
            ease: "linear",
          }}
          style={{
            offsetPath: `path('M ${ax1} ${ay1} A ${arcRx} ${arcRy} ${arcRotation} 0 1 ${ax2} ${ay2} A ${arcRx} ${arcRy} ${arcRotation} 0 1 ${ax1} ${ay1}')`,
            offsetRotate: "0deg",
          }}
        />

        {/* Celebration particle bloom */}
        <AnimatePresence>
          {mode === "celebrating" && (
            <>
              {[0, 60, 120, 180, 240, 300].map((deg) => {
                const rad = (deg * Math.PI) / 180;
                const distance = r * 1.6;
                return (
                  <motion.circle
                    key={deg}
                    cx={cx}
                    cy={cy}
                    r={stroke * 0.8}
                    fill={actualColor}
                    initial={{
                      cx,
                      cy,
                      opacity: 0,
                      scale: 0.4,
                    }}
                    animate={{
                      cx: cx + Math.cos(rad) * distance,
                      cy: cy + Math.sin(rad) * distance,
                      opacity: [0, 1, 0],
                      scale: [0.4, 1, 0.2],
                    }}
                    transition={{
                      duration: 0.9,
                      delay: 0.25,
                      ease: "easeOut",
                    }}
                  />
                );
              })}
            </>
          )}
        </AnimatePresence>
      </svg>
    </span>
  );
}

/* ──────────────────────────────────────────────────────────────────
   RikoMarkBadge — convenience wrapper that renders the mark inside
   a soft tint circle (the "ringed" presentation used in chat
   avatars, proposal cards, etc.). Keeps the visual rhythm
   consistent everywhere Riko shows up.
   ────────────────────────────────────────────────────────────────── */

export function RikoMarkBadge({
  size = 28,
  mode = "idle",
  tint = true,
}: {
  size?: number;
  mode?: RikoMarkMode;
  /** Render a soft Riko-green tint background behind the mark. */
  tint?: boolean;
}) {
  const inner = Math.round(size * 0.7);
  return (
    <span
      style={{
        width: size,
        height: size,
        display: "inline-grid",
        placeItems: "center",
        borderRadius: 999,
        background: tint
          ? "color-mix(in srgb, var(--riko-green) 12%, transparent)"
          : "transparent",
        border: tint
          ? "1px solid color-mix(in srgb, var(--riko-green) 28%, transparent)"
          : "none",
        flexShrink: 0,
      }}
    >
      <RikoMark size={inner} mode={mode} />
    </span>
  );
}

/* ──────────────────────────────────────────────────────────────────
   useRikoMode — small helper hook to cycle through states for demo.
   When a parent component wants to flash the celebrating state on
   an event, this gives back the right mode + a trigger function.
   ────────────────────────────────────────────────────────────────── */

export function useCelebratingPulse(durationMs = 1400): [RikoMarkMode, () => void] {
  const [mode, setMode] = useState<RikoMarkMode>("idle");
  const trigger = () => {
    setMode("celebrating");
    window.setTimeout(() => setMode("idle"), durationMs);
  };
  useEffect(() => {
    return () => {
      // no-op cleanup; timeout is fire-and-forget
    };
  }, []);
  return [mode, trigger];
}
