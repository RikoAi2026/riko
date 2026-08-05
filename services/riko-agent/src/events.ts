/* The typed run-journal event vocabulary (docs/architecture/agent-loop.md).
   Every step of a run is one append-only event; the SSE stream is a cursor over them. */

export type EventType =
  | "run_started"
  | "step_intent"     // model-narrated one-liner before a tool batch
  | "tool_call"       // {tool, label, args}
  | "tool_result"     // {summary, rows_ref}
  | "figure"          // {label, value, unit, display} — a figure materialized (live numbers)
  | "kb_retrieval"    // {query, doc_titles}
  | "llm_call"        // DEV-ONLY {iter, model, ms, request, response} — the raw model exchange
  | "clarification"   // {question, options?} — run paused
  | "verification"    // {checks, pass}
  | "report"          // {doc} — a built statement (ReportDoc); rendered in the side panel
  | "answer_delta"    // {markdown}
  | "run_completed"   // {figures, charts, uncovered, cost}
  | "run_failed";     // {reason}

export interface AgentEvent {
  seq: number;
  ts: string;
  type: EventType;
  payload: Record<string, unknown>;
}

export type RunStatus = "running" | "awaiting_user" | "completed" | "failed";
