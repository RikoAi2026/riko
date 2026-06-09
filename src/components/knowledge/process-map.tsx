"use client";

/* ═══════════════════════════════════════════════════════════════
   ProcessMap — hand-rolled vertical flow for the GST skill playbooks.

   Renders a FlowNode[] (see skill-flows.ts) as a "spine + offshoots"
   diagram: the happy path runs top-to-bottom; gateways render their
   outcomes as indented branch cards; merges show as a muted
   "rejoins at <node>" line instead of a routed edge. No graph-layout
   engine, no dependency — pure vertical, mobile-first.

   Lives inside the playbook's "How Riko runs this" disclosure; only
   the GST skills carry a flow, every other skill keeps the linear
   Core-workflow list.
   ═══════════════════════════════════════════════════════════════ */

import {
  CircleDot,
  Sparkles,
  GitBranch,
  UserCheck,
  ExternalLink,
  Ban,
  CornerDownRight,
  type LucideIcon,
} from "lucide-react";
import type { FlowNode, FlowKind, FlowBranch } from "@/lib/skill-flows";

const KIND_META: Record<FlowKind, { color: string; Icon: LucideIcon; label: string }> = {
  event: { color: "#64748B", Icon: CircleDot, label: "Start / end" },
  riko: { color: "var(--green)", Icon: Sparkles, label: "Riko does it" },
  gate: { color: "#D97706", Icon: GitBranch, label: "Decision" },
  human: { color: "#4F46E5", Icon: UserCheck, label: "You (maker-checker)" },
  external: { color: "#2563EB", Icon: ExternalLink, label: "Portal / external" },
  stop: { color: "#DC2626", Icon: Ban, label: "Stop / hold" },
};

const GATE_AMBER = "#D97706";

function NodeCard({ node }: { node: FlowNode }) {
  const meta = KIND_META[node.kind];
  const Icon = meta.Icon;
  return (
    <div
      className="flex items-start gap-2.5 rounded-lg px-2.5 py-2"
      style={{ background: "var(--bg-surface)", border: "1px solid var(--border)" }}
    >
      <span
        className="flex items-center justify-center rounded-md flex-shrink-0"
        style={{
          width: 22,
          height: 22,
          background: `color-mix(in srgb, ${meta.color} 14%, transparent)`,
          color: meta.color,
        }}
      >
        <Icon size={13} />
      </span>
      <div className="min-w-0">
        <p className="text-[12px] font-medium leading-snug" style={{ color: "var(--text-1)" }}>
          {node.label}
        </p>
        {node.sub && (
          <p className="text-[10.5px] leading-snug mt-0.5" style={{ color: "var(--text-4)" }}>
            {node.sub}
          </p>
        )}
      </div>
    </div>
  );
}

function Connector({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-1.5 my-1" style={{ marginLeft: 10 }}>
      <span style={{ width: 2, height: 12, background: "var(--border)", flexShrink: 0 }} />
      {label && (
        <span className="text-[10px] italic" style={{ color: "var(--text-4)" }}>
          if {label}
        </span>
      )}
    </div>
  );
}

function RejoinLine({ to }: { to: string }) {
  return (
    <span
      className="inline-flex items-center gap-1 text-[10.5px] italic mt-0.5"
      style={{ color: "var(--text-4)" }}
    >
      <CornerDownRight size={11} style={{ flexShrink: 0 }} /> rejoins at {to}
    </span>
  );
}

function Offshoots({ branches }: { branches: FlowBranch[] }) {
  return (
    <div
      className="flex flex-col gap-2.5 mt-2 ml-3 pl-3"
      style={{ borderLeft: `2px dashed color-mix(in srgb, ${GATE_AMBER} 40%, transparent)` }}
    >
      {branches.map((b, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <span
            className="self-start text-[10px] font-semibold rounded-full px-2 py-0.5"
            style={{
              background: `color-mix(in srgb, ${GATE_AMBER} 12%, transparent)`,
              color: "#B45309",
            }}
          >
            {b.label}
          </span>
          {b.nodes?.length ? <FlowList nodes={b.nodes} /> : null}
          {b.rejoinsAt && <RejoinLine to={b.rejoinsAt} />}
        </div>
      ))}
    </div>
  );
}

function FlowList({ nodes }: { nodes: FlowNode[] }) {
  return (
    <div className="flex flex-col">
      {nodes.map((node, i) => {
        const prev = i > 0 ? nodes[i - 1] : null;
        return (
          <div key={node.id}>
            {i > 0 && <Connector label={prev?.pass} />}
            <NodeCard node={node} />
            {node.branches?.length ? <Offshoots branches={node.branches} /> : null}
          </div>
        );
      })}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1.5 mb-3">
      {(Object.keys(KIND_META) as FlowKind[]).map((k) => {
        const m = KIND_META[k];
        return (
          <span
            key={k}
            className="inline-flex items-center gap-1.5 text-[10px]"
            style={{ color: "var(--text-3)" }}
          >
            <span
              className="rounded-full"
              style={{ width: 8, height: 8, background: m.color, flexShrink: 0 }}
            />
            {m.label}
          </span>
        );
      })}
    </div>
  );
}

export function ProcessMap({ nodes }: { nodes: FlowNode[] }) {
  return (
    <div>
      <Legend />
      <FlowList nodes={nodes} />
    </div>
  );
}
