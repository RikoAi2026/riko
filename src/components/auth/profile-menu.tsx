"use client";

/* Top-right profile menu — view/edit name + phone (email is read-only, it's the
   login id), plus sign out. Writes to Cognito via auth-context.updateProfile. */

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useAuth } from "@/lib/auth-context";
import { LogOut } from "lucide-react";

const GREEN = "#16A34A";

const inputStyle: CSSProperties = {
  width: "100%",
  marginTop: 4,
  padding: "7px 10px",
  borderRadius: 8,
  background: "var(--bg-primary)",
  border: "1px solid var(--border)",
  color: "var(--text-1)",
  fontSize: 13,
  outline: "none",
};
const labelStyle: CSSProperties = { fontSize: 11, color: "var(--text-3)", marginTop: 10, display: "block" };

export function ProfileMenu() {
  const { user, signOut, updateProfile } = useAuth();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // Load current values whenever the menu opens.
  useEffect(() => {
    if (open && user) {
      setName(user.fullName && user.fullName !== user.email ? user.fullName : "");
      setPhone(user.phone ?? "");
      setMsg(null);
    }
  }, [open, user]);

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!user) return null;

  const initials =
    (user.fullName && user.fullName !== user.email ? user.fullName : user.email)
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?";

  const save = async () => {
    setBusy(true);
    setMsg(null);
    const r = await updateProfile(name, phone);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: "Saved ✓" } : { ok: false, text: r.error ?? "Couldn't save" });
  };

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Profile"
        title="Profile"
        className="flex items-center justify-center rounded-full cursor-pointer transition-transform hover:scale-105"
        style={{ width: 30, height: 30, background: GREEN, color: "#fff", fontSize: 11, fontWeight: 700, border: "none" }}
      >
        {initials}
      </button>

      {open && (
        <div
          className="absolute right-0 mt-2 z-50"
          style={{
            width: 286,
            background: "var(--bg-surface)",
            border: "1px solid var(--border)",
            borderRadius: 12,
            boxShadow: "0 12px 32px rgba(0,0,0,.28)",
            padding: 14,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)" }}>
            {user.fullName && user.fullName !== user.email ? user.fullName : "Your profile"}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text-3)" }}>{user.email}</div>

          <label style={labelStyle}>Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" style={inputStyle} />

          <label style={labelStyle}>Phone</label>
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+91 98765 43210"
            inputMode="tel"
            style={inputStyle}
          />

          <label style={labelStyle}>Email · can&apos;t be changed</label>
          <input value={user.email} readOnly disabled style={{ ...inputStyle, opacity: 0.55, cursor: "not-allowed" }} />

          {msg && (
            <div style={{ fontSize: 11.5, marginTop: 8, color: msg.ok ? GREEN : "#ef4444" }}>{msg.text}</div>
          )}

          <button
            onClick={save}
            disabled={busy}
            style={{
              width: "100%",
              marginTop: 12,
              padding: "8px 0",
              borderRadius: 8,
              background: GREEN,
              color: "#fff",
              fontWeight: 600,
              fontSize: 13,
              border: "none",
              cursor: busy ? "default" : "pointer",
              opacity: busy ? 0.7 : 1,
            }}
          >
            {busy ? "Saving…" : "Save changes"}
          </button>

          <button
            onClick={() => {
              setOpen(false);
              signOut();
            }}
            style={{
              width: "100%",
              marginTop: 8,
              padding: "7px 0",
              borderRadius: 8,
              background: "transparent",
              color: "var(--text-2)",
              fontSize: 12.5,
              border: "1px solid var(--border)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
            }}
          >
            <LogOut size={13} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
