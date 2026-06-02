"use client";

/* ═══════════════════════════════════════════════════════════════
   TemplateCard — single template entry in the catalog browser.

   Shows tone × channel at-a-glance, body preview with {variables}
   highlighted, provider approval status, and lifetime use stats.
   Actions (Edit / Clone / Submit) are mocked — no backend wiring,
   matching the rest of the prototype's "review surface, not yet
   a control surface" framing.
   ═══════════════════════════════════════════════════════════════ */

import { motion } from "framer-motion";
import {
  Edit2,
  Copy as CopyIcon,
  Send,
  CheckCircle2,
  Clock,
  AlertCircle,
  FileWarning,
  BarChart3,
  Code2,
} from "lucide-react";
import {
  type ReminderTemplate,
  TONE_LABELS,
  TONE_COLORS,
  CHANNEL_LABELS,
  CHANNEL_ICONS,
  PROVIDER_LABELS,
  APPROVAL_LABELS,
  APPROVAL_COLORS,
  CATEGORY_LABELS,
  CATEGORY_COLORS,
  CATEGORY_ICONS,
} from "@/lib/templates";

interface TemplateCardProps {
  template: ReminderTemplate;
}

/* Highlight {variable} tokens inside body text. We split on the
   {x} pattern, then render highlighted chips inline. Cheap and
   readable; no markdown parser needed. */
function renderBodyWithVariables(body: string) {
  const parts = body.split(/(\{[a-z_]+\})/g);
  return parts.map((part, i) => {
    if (/^\{[a-z_]+\}$/.test(part)) {
      return (
        <span
          key={i}
          className="inline-block px-1 py-0.5 rounded text-[10px] font-medium mx-0.5"
          style={{
            background: "color-mix(in srgb, var(--purple) 12%, transparent)",
            color: "var(--purple)",
            border: "1px solid color-mix(in srgb, var(--purple) 28%, transparent)",
          }}
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function ApprovalBadge({
  template,
}: {
  template: ReminderTemplate;
}) {
  const status = template.approval.status;
  const color = APPROVAL_COLORS[status];
  const Icon =
    status === "approved"
      ? CheckCircle2
      : status === "submitted"
        ? Clock
        : status === "rejected"
          ? AlertCircle
          : FileWarning;
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
      style={{
        color,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
        border: `1px solid color-mix(in srgb, ${color} 28%, transparent)`,
      }}
      title={
        template.approval.approvedAt
          ? `Approved ${template.approval.approvedAt}`
          : template.approval.submittedAt
            ? `Submitted ${template.approval.submittedAt}`
            : "Not yet submitted to provider"
      }
    >
      <Icon size={10} />
      {APPROVAL_LABELS[status]}
    </span>
  );
}

export function TemplateCard({ template }: TemplateCardProps) {
  const toneColor = TONE_COLORS[template.tone];
  const ChannelIcon = CHANNEL_ICONS[template.channel];
  const CategoryIcon = template.category
    ? CATEGORY_ICONS[template.category]
    : null;
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: 0.2 }}
      className="rounded-lg overflow-hidden flex flex-col"
      style={{
        background: "var(--bg-surface)",
        border: "1px solid var(--border)",
      }}
    >
      {/* Header strip: category + channel + tone + approval */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 flex-wrap"
        style={{
          borderBottom: "1px solid var(--border)",
          background: `color-mix(in srgb, ${toneColor} 4%, transparent)`,
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          {template.category && (
            <>
              <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded"
                style={{
                  background: `color-mix(in srgb, ${CATEGORY_COLORS[template.category]} 12%, transparent)`,
                  color: CATEGORY_COLORS[template.category],
                  border: `1px solid color-mix(in srgb, ${CATEGORY_COLORS[template.category]} 28%, transparent)`,
                }}
              >
                {CategoryIcon && <CategoryIcon size={11} aria-hidden />}
                {CATEGORY_LABELS[template.category]}
              </span>
              <span style={{ color: "var(--text-4)" }}>·</span>
            </>
          )}
          <span className="inline-flex items-center" aria-hidden>
            <ChannelIcon size={13} style={{ color: "var(--text-3)" }} />
          </span>
          <span
            className="text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: "var(--text-3)" }}
          >
            {CHANNEL_LABELS[template.channel]}
          </span>
          <span style={{ color: "var(--text-4)" }}>·</span>
          <span
            className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded"
            style={{
              color: toneColor,
              background: `color-mix(in srgb, ${toneColor} 12%, transparent)`,
            }}
          >
            {TONE_LABELS[template.tone]}
          </span>
        </div>
        <ApprovalBadge template={template} />
      </div>

      {/* Body */}
      <div className="flex flex-col gap-2 p-3 flex-1">
        <div>
          <p
            className="text-[12.5px] font-bold leading-tight"
            style={{ color: "var(--text-1)" }}
          >
            {template.label}
          </p>
          {template.description && (
            <p
              className="text-[10.5px] mt-0.5"
              style={{ color: "var(--text-4)" }}
            >
              {template.description}
            </p>
          )}
        </div>

        {/* Subject (email only) */}
        {template.subject && (
          <div
            className="rounded-md px-2 py-1 text-[10.5px] flex items-start gap-1.5"
            style={{
              background: "color-mix(in srgb, var(--text-3) 6%, transparent)",
              border: "1px solid var(--border)",
              color: "var(--text-2)",
            }}
          >
            <span
              className="text-[9px] uppercase tracking-wider font-bold flex-shrink-0 pt-0.5"
              style={{ color: "var(--text-4)" }}
            >
              Sub
            </span>
            <span className="leading-snug">
              {renderBodyWithVariables(template.subject)}
            </span>
          </div>
        )}

        {/* Body preview */}
        <div
          className="text-[11px] leading-relaxed whitespace-pre-line"
          style={{ color: "var(--text-2)" }}
        >
          {renderBodyWithVariables(template.body)}
        </div>

        {/* RPC binding — function name + parameter count + trigger count.
           This is what the agent actually calls. If absent, the template
           is descriptive only and not yet hooked into the agent loop. */}
        {template.rpc && (
          <div
            className="rounded-md p-2 flex flex-col gap-1"
            style={{
              background: "color-mix(in srgb, var(--purple) 5%, transparent)",
              border: "1px solid color-mix(in srgb, var(--purple) 22%, transparent)",
            }}
          >
            <div className="flex items-center gap-1.5">
              <Code2 size={11} style={{ color: "var(--purple)" }} />
              <code
                className="text-[10.5px] font-bold"
                style={{ color: "var(--purple)" }}
              >
                {template.rpc.function}()
              </code>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap text-[9.5px]" style={{ color: "var(--text-4)" }}>
              <span>
                {template.rpc.parameters.length} param
                {template.rpc.parameters.length === 1 ? "" : "s"}
              </span>
              <span>·</span>
              <span>
                {template.rpc.triggers.length} trigger
                {template.rpc.triggers.length === 1 ? "" : "s"}
              </span>
              <span>·</span>
              <span>
                {template.rpc.preconditions.length} precondition
                {template.rpc.preconditions.length === 1 ? "" : "s"}
              </span>
            </div>
          </div>
        )}

        {/* Provider + cadence + stats */}
        <div
          className="flex flex-col gap-1 mt-1 pt-2"
          style={{ borderTop: "1px dashed var(--border)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px]" style={{ color: "var(--text-4)" }}>
              {PROVIDER_LABELS[template.approval.provider]}
              {template.approval.providerId && (
                <>
                  {" · "}
                  <code
                    className="text-[9.5px] px-1 py-0.5 rounded"
                    style={{
                      background: "color-mix(in srgb, var(--text-3) 6%, transparent)",
                      color: "var(--text-3)",
                    }}
                  >
                    {template.approval.providerId}
                  </code>
                </>
              )}
            </span>
          </div>
          {template.cadenceNote && (
            <p
              className="text-[10px] italic"
              style={{ color: "var(--text-4)" }}
            >
              {template.cadenceNote}
            </p>
          )}
          {template.stats && template.stats.sentLast30d > 0 && (
            <div
              className="flex items-center gap-1 text-[10px]"
              style={{ color: "var(--text-3)" }}
            >
              <BarChart3 size={10} />
              <span className="tabular-nums">
                {template.stats.sentLast30d}
              </span>{" "}
              sent · {template.stats.responseRate}% paid in 14d
            </div>
          )}
        </div>
      </div>

      {/* Actions */}
      <div
        className="flex items-center justify-end gap-1 px-3 py-2"
        style={{ borderTop: "1px solid var(--border)" }}
      >
        <button
          className="flex items-center gap-1 text-[10.5px] font-medium px-2 py-1 rounded cursor-pointer"
          style={{ color: "var(--text-3)" }}
          title="Edit template (mock)"
        >
          <Edit2 size={10} />
          Edit
        </button>
        <button
          className="flex items-center gap-1 text-[10.5px] font-medium px-2 py-1 rounded cursor-pointer"
          style={{ color: "var(--text-3)" }}
          title="Clone template (mock)"
        >
          <CopyIcon size={10} />
          Clone
        </button>
        {template.approval.status === "draft" && (
          <button
            className="flex items-center gap-1 text-[10.5px] font-semibold px-2 py-1 rounded cursor-pointer"
            style={{
              background: "color-mix(in srgb, var(--orange) 12%, transparent)",
              color: "var(--orange)",
              border: "1px solid color-mix(in srgb, var(--orange) 28%, transparent)",
            }}
            title="Submit to provider for approval (mock)"
          >
            <Send size={10} />
            Submit
          </button>
        )}
      </div>
    </motion.div>
  );
}
