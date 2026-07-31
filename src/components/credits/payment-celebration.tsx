"use client";

import { useEffect, useState, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check } from "lucide-react";

const CONFETTI_COLORS = [
  "var(--green)", "#FFD700", "#FF6B6B", "#4ECDC4",
  "#A78BFA", "#F59E0B", "#34D399", "#F472B6",
];

interface Particle {
  id: number;
  x: number;
  y: number;
  color: string;
  size: number;
  rotation: number;
  shape: "circle" | "rect" | "star";
}

function makeParticles(count: number): Particle[] {
  const out: Particle[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      id: i,
      x: 50 + (Math.random() - 0.5) * 60,
      y: 40 + (Math.random() - 0.5) * 30,
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      size: 6 + Math.random() * 8,
      rotation: Math.random() * 360,
      shape: (["circle", "rect", "star"] as const)[i % 3],
    });
  }
  return out;
}

function ConfettiPiece({ p }: { p: Particle }) {
  const dx = (Math.random() - 0.5) * 300;
  const dy = -200 - Math.random() * 300;

  return (
    <motion.div
      initial={{ x: 0, y: 0, opacity: 1, scale: 0, rotate: 0 }}
      animate={{
        x: dx,
        y: [dy, dy + 600],
        opacity: [1, 1, 0],
        scale: [0, 1.2, 1],
        rotate: p.rotation + Math.random() * 720,
      }}
      transition={{ duration: 1.6 + Math.random() * 0.8, ease: "easeOut" }}
      style={{
        position: "absolute",
        left: `${p.x}%`,
        top: `${p.y}%`,
        width: p.size,
        height: p.shape === "circle" ? p.size : p.size * 0.6,
        background: p.color,
        borderRadius: p.shape === "circle" ? "50%" : p.shape === "star" ? "2px" : "1px",
        pointerEvents: "none",
      }}
    />
  );
}

export function PaymentCelebration() {
  const [show, setShow] = useState(false);
  const [message, setMessage] = useState("");
  const [particles, setParticles] = useState<Particle[]>([]);

  const fire = useCallback((e: Event) => {
    const detail = (e as CustomEvent).detail;
    setMessage(typeof detail?.message === "string" ? detail.message : "Payment successful!");
    setParticles(makeParticles(40));
    setShow(true);
  }, []);

  useEffect(() => {
    window.addEventListener("riko:payment-success", fire);
    return () => window.removeEventListener("riko:payment-success", fire);
  }, [fire]);

  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(false), 3200);
    return () => clearTimeout(t);
  }, [show]);

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
            background: "rgba(0,0,0,0.25)",
          }}
        >
          {particles.map((p) => (
            <ConfettiPiece key={p.id} p={p} />
          ))}

          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.8, opacity: 0 }}
            transition={{ type: "spring", stiffness: 300, damping: 20, delay: 0.15 }}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 12,
              padding: "32px 40px",
              borderRadius: 20,
              background: "var(--bg-surface)",
              border: "1px solid var(--border)",
              boxShadow: "0 20px 60px rgba(0,0,0,0.3)",
              pointerEvents: "auto",
            }}
          >
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: [0, 1.3, 1] }}
              transition={{ duration: 0.5, delay: 0.3 }}
              style={{
                width: 56,
                height: 56,
                borderRadius: "50%",
                background: "color-mix(in srgb, var(--green) 15%, transparent)",
                border: "2px solid var(--green)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Check size={28} style={{ color: "var(--green)" }} strokeWidth={3} />
            </motion.div>

            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.45 }}
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: "var(--text-1)",
                textAlign: "center",
                margin: 0,
              }}
            >
              {message}
            </motion.p>

            <motion.p
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6 }}
              style={{
                fontSize: 13,
                color: "var(--text-4)",
                margin: 0,
              }}
            >
              Your credits are ready to use
            </motion.p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
