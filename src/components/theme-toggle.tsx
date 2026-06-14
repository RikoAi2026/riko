"use client";

import { useEffect, useState } from "react";
import { Sun, Moon } from "lucide-react";

/* The CSS theming (globals.css): `:root` is the LIGHT palette (brand default);
   the DARK palette lives under `[data-theme="dark"]`. So dark mode = SET
   data-theme="dark"; light mode = REMOVE the attribute (fall back to :root).

   The previous version set data-theme="light" (which matches no CSS rule, so
   it fell through to :root = light) and removed the attribute for "dark" (also
   :root = light) — so the theme never actually changed. This realigns the
   toggle with the CSS and defaults to light. */
export function ThemeToggle() {
  const [isDark, setIsDark] = useState(false);

  const apply = (dark: boolean) => {
    if (dark) document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
  };

  useEffect(() => {
    const dark = localStorage.getItem("riko-theme") === "dark";
    apply(dark);
    setIsDark(dark);
  }, []);

  const toggle = () => {
    const next = !isDark;
    apply(next);
    localStorage.setItem("riko-theme", next ? "dark" : "light");
    setIsDark(next);
  };

  return (
    <button
      onClick={toggle}
      className="flex items-center justify-center w-8 h-8 rounded-lg transition-colors cursor-pointer"
      style={{ color: "var(--text-3)", background: "var(--bg-hover)" }}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light mode" : "Dark mode"}
    >
      {isDark ? <Sun size={16} /> : <Moon size={16} />}
    </button>
  );
}
