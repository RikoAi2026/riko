/* ═══════════════════════════════════════════════════════════════
   The agent registry store — DB-backed content the admin console edits without a redeploy.

   THE DESIGN CONSTRAINT, stated first because it is the whole point:

     tool-catalog-source.ts (the legacy equivalent) says it "ALWAYS falls back to the
     committed baseline … so behaviour is identical to today when the gateway is
     unconfigured/unreachable". That is how prod silently served a MONTHS-OLD catalog for
     weeks after a token-less fetch started 401-ing. The fallback was designed for safety and
     produced a silent, invisible wrong answer.

   So this store does the opposite:
     • it SEEDS from the code defaults on first boot, so a fresh DB behaves exactly like the
       committed code and there is no chicken-and-egg;
     • after that the DB is authoritative;
     • a read failure at boot is FATAL — the service refuses to start rather than serve stale
       or default content while looking healthy;
     • a refresh failure mid-life keeps the last good snapshot but records the staleness, and
       `snapshot().stale` is surfaced (health endpoint + dev trace) so it is visible.

   Code defaults are therefore a SEED, never a fallback.
   ═══════════════════════════════════════════════════════════════ */

import type pg from "pg";
import type { MetricRecipe } from "./recipes/types";
import { createHash } from "node:crypto";
import { validateRecipe } from "./recipes/validate";
import type { ReportSpec } from "./reports/types";
import { validateReportSpec } from "./reports/validate";

export type RegistryKind = "prompt" | "tool" | "pricing" | "config" | "recipe" | "report";

export interface RegistryRow {
  kind: RegistryKind;
  key: string;
  value: Record<string, unknown>;
  is_active: boolean;
  version: number;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
}

export interface RegistrySnapshot {
  /** kind → key → value, active rows only. */
  by: Record<RegistryKind, Record<string, Record<string, unknown>>>;
  /** kind → key → the seed hash the row was written from (null = seeded before the column existed).
   *  This is what lets a loader tell an EDITED row from one the code has simply moved past. */
  seedHash: Record<RegistryKind, Record<string, string | null>>;
  /** max(updated_at) across the table — the cheap change signal. */
  generatedAt: string;
  loadedAtMs: number;
  /** set when a refresh failed and this snapshot is older than the TTL. Surfaced, never hidden. */
  stale: string | null;
}

const KINDS: RegistryKind[] = ["prompt", "tool", "pricing", "config", "recipe", "report"];
const empty = (): RegistrySnapshot["by"] =>
  ({ prompt: {}, tool: {}, pricing: {}, config: {}, recipe: {}, report: {} });
const emptyHashes = (): RegistrySnapshot["seedHash"] =>
  ({ prompt: {}, tool: {}, pricing: {}, config: {}, recipe: {}, report: {} });

/** What init() did to each row. Returned and logged: a silent refresh is how a deploy changes
 *  behaviour without anyone noticing. */
export interface SeedOutcome {
  /** row did not exist */
  inserted: string[];
  /** unedited row whose shipped seed changed → updated to the new seed */
  refreshed: string[];
  /** row already equalled the seed; recorded its hash (pre-009 rows) */
  adopted: string[];
  /** a human had edited it → left alone */
  keptEdited: string[];
  /* A row in a CODE-OWNED kind with no counterpart in the shipped seed — a tool that no longer
     exists, or a tunable nothing reads. The seeder only inserts and refreshes, never deletes, so
     these linger in agent.registry and the admin console renders them as if they still steer the
     agent. Editing one does nothing, silently. Reported, never auto-deleted: dropping rows on boot
     is exactly the kind of thing that should require a human and a migration.
     Only config/tool/prompt are checked — recipe, report and pricing are deliberately
     admin-EXTENSIBLE, so a row without a code counterpart is a feature there, not drift. */
  orphaned: string[];
  /** pre-009 row that differs from the seed — edit or old seed, indistinguishable. Left alone. */
  unknown: string[];
}

export interface SeedItem {
  kind: RegistryKind;
  key: string;
  value: Record<string, unknown>;
  notes?: string;
}

export class RegistryStore {
  private snap: RegistrySnapshot | null = null;
  private refreshing: Promise<void> | null = null;

  constructor(
    private pool: pg.Pool,
    private ttlMs = 60_000,
  ) {}

  /**
   * Seed missing rows, REFRESH unedited ones whose shipped seed has changed, and never touch a row
   * a human has edited. Call ONCE at boot, before the server listens. Throws on failure — the
   * caller must let that kill the process.
   *
   * WHY THIS IS NOT JUST `ON CONFLICT DO NOTHING` (see migration 009):
   *
   * Do-nothing is right about the thing that matters — an admin edit must survive a redeploy — but
   * it also means a change to a SHIPPED seed never reaches an environment that already holds the
   * row. `defaultPeriod` was added to the ledger_account report spec, deployed, and did nothing at
   * all on dev, because dev already had the row. The deploy looked clean.
   *
   * With seed_hash the two cases separate, and they want opposite treatment:
   *   value == seed_hash  → nobody has claimed this row; the code is its source of truth → REFRESH
   *   value != seed_hash  → a human edited it → LEAVE IT, and `edited` becomes a truthful badge
   *   seed_hash IS NULL   → seeded before 009. Adopt it (record the hash) only when it still
   *                         matches the current seed, i.e. when it is provably unedited. Otherwise
   *                         report it and change nothing — guessing here would either clobber an
   *                         edit or bless a stale row.
   *
   * Every outcome is returned and logged, because a silent refresh is how a deploy changes
   * behaviour without anyone noticing — the failure mode this whole store exists to avoid.
   */
  async init(seed: SeedItem[]): Promise<{ snapshot: RegistrySnapshot; seeding: SeedOutcome }> {
    const out: SeedOutcome = { inserted: [], refreshed: [], adopted: [], keptEdited: [], unknown: [], orphaned: [] };

    for (const s of seed) {
      const id = `${s.kind}/${s.key}`;
      const hash = canonicalHash(s.value);
      const prev = await this.pool.query<{ value: Record<string, unknown>; seed_hash: string | null }>(
        `select value, seed_hash from agent.registry where kind=$1 and key=$2`, [s.kind, s.key]);

      if (!prev.rowCount) {
        await this.pool.query(
          `insert into agent.registry (kind, key, value, notes, updated_by, seed_hash)
           values ($1,$2,$3,$4,'seed',$5)`,
          [s.kind, s.key, JSON.stringify(s.value), s.notes ?? null, hash],
        );
        out.inserted.push(id);
        continue;
      }

      const row = prev.rows[0];
      const valueHash = canonicalHash(row.value);
      if (valueHash === hash) {
        // Already exactly the shipped seed. Record the hash if 009 arrived after the row did, so
        // future refreshes work; otherwise nothing to do.
        if (row.seed_hash !== hash) {
          await this.pool.query(`update agent.registry set seed_hash=$3 where kind=$1 and key=$2`, [s.kind, s.key, hash]);
          out.adopted.push(id);
        }
        continue;
      }

      if (row.seed_hash === null) {
        /* Pre-009 row that differs from the current seed. It could be an admin edit or a row from
           an older seed, and there is no way to tell. Never guess: leave it, and say so. An admin
           can accept the shipped version from the console, which records the hash. */
        out.unknown.push(id);
        continue;
      }

      if (row.seed_hash === valueHash) {
        // Unedited since seeding, and the seed has moved → the code owns this row. Refresh it.
        await this.pool.query(
          `update agent.registry set value=$3, notes=$4, updated_by='seed:refresh', seed_hash=$5
            where kind=$1 and key=$2`,
          [s.kind, s.key, JSON.stringify(s.value), s.notes ?? null, hash],
        );
        await this.pool.query(
          `insert into agent.registry_audit (kind, key, action, before, after, actor)
           values ($1,$2,'seed_refresh',$3,$4,'seed')`,
          [s.kind, s.key, JSON.stringify(row.value), JSON.stringify(s.value)],
        );
        out.refreshed.push(id);
        continue;
      }

      out.keptEdited.push(id);
    }

    // Rows the code no longer owns. Compared against the seed we were just handed, so this stays
    // correct automatically as tools and tunables come and go.
    const owned = new Set(seed.map((s) => `${s.kind}/${s.key}`));
    const codeOwned = await this.pool.query<{ kind: string; key: string }>(
      `select kind, key from agent.registry
        where is_active and kind in ('config','tool','prompt')`,
    );
    for (const r of codeOwned.rows) {
      const id = `${r.kind}/${r.key}`;
      if (!owned.has(id)) out.orphaned.push(id);
    }

    await this.reload();
    return { snapshot: this.snap!, seeding: out };
  }

  private async reload(): Promise<void> {
    const res = await this.pool.query(
      `select kind, key, value, is_active, version, notes, updated_by, updated_at, seed_hash
         from agent.registry where is_active order by kind, key`,
    );
    const by = empty();
    const seedHash = emptyHashes();
    let newest = "";
    for (const r of res.rows as RegistryRow[]) {
      if (!KINDS.includes(r.kind)) continue; // unknown kind → ignore, never crash a run
      by[r.kind][r.key] = r.value;
      seedHash[r.kind][r.key] = (r as { seed_hash?: string | null }).seed_hash ?? null;
      const ts = String(r.updated_at);
      if (ts > newest) newest = ts;
    }
    this.snap = { by, seedHash, generatedAt: newest || "empty", loadedAtMs: Date.now(), stale: null };
  }

  /** The current snapshot. Never null after init(); throws if called before. */
  snapshot(): RegistrySnapshot {
    if (!this.snap) throw new Error("registry not initialised — init() must run before any run starts");
    return this.snap;
  }

  /**
   * Refresh if the TTL has expired. Fire-and-forget from the hot path: a failure marks the
   * snapshot stale (visible) but keeps serving the last good one — mid-life we prefer a
   * working agent over a dead one, and the staleness is reported rather than hidden.
   */
  async maybeRefresh(): Promise<void> {
    if (!this.snap || Date.now() - this.snap.loadedAtMs < this.ttlMs) return;
    if (this.refreshing) return this.refreshing;
    this.refreshing = (async () => {
      try {
        await this.reload();
      } catch (e) {
        if (this.snap) {
          const age = Math.round((Date.now() - this.snap.loadedAtMs) / 1000);
          this.snap.stale = `registry refresh failed ${age}s ago: ${(e as Error).message}`;
          console.error(`[registry] ${this.snap.stale}`);
        }
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** Force a reload now (admin "apply changes"). Throws so the admin sees the failure. */
  async refreshNow(): Promise<RegistrySnapshot> {
    await this.reload();
    return this.snap!;
  }

  // ── typed readers; each falls back to the passed default ONLY for a key that does not
  //    exist in the DB at all (a new tunable shipped in code before it is seeded).
  text(kind: RegistryKind, key: string, field: string, dflt: string): string {
    const v = this.snapshot().by[kind][key]?.[field];
    return typeof v === "string" && v.trim() ? v : dflt;
  }

  num(key: string, dflt: number): number {
    const v = this.snapshot().by.config[key]?.value;
    return typeof v === "number" && Number.isFinite(v) ? v : dflt;
  }

  rate(modelId: string): { input: number; output: number } | undefined {
    const v = this.snapshot().by.pricing[modelId];
    if (!v) return undefined;
    const input = typeof v.input === "number" ? v.input : undefined;
    const output = typeof v.output === "number" ? v.output : undefined;
    return input !== undefined && output !== undefined ? { input, output } : undefined;
  }

  // ── admin writes ────────────────────────────────────────────────────────────
  /* `edited` is computed from the SEED HASH, never from updated_by. The console labelled a row
     "last edited by <someone>" purely because that actor had pressed save — so get_stock read as
     diverging from the code when its text was byte-identical to the shipped default. updated_by
     records who touched it; only the hash says whether it still MATCHES the code. That is the bit
     that matters, because an edited row is KEPT by the seeder, so a code change never reaches the
     model. null = seeded before 009, provenance genuinely unknown — reported, never guessed. */
  async list(kind?: RegistryKind): Promise<(RegistryRow & { edited: boolean | null })[]> {
    const res = kind
      ? await this.pool.query(`select * from agent.registry where kind = $1 order by key`, [kind])
      : await this.pool.query(`select * from agent.registry order by kind, key`);
    return (res.rows as RegistryRow[]).map((r) => {
      const seedHash = (r as { seed_hash?: string | null }).seed_hash ?? null;
      return { ...r, edited: seedHash === null ? null : canonicalHash(r.value) !== seedHash };
    });
  }

  /** Update one item + write the audit row. Returns the new row. */
  async update(
    kind: RegistryKind,
    key: string,
    value: Record<string, unknown>,
    actor: string,
    notes?: string,
  ): Promise<RegistryRow> {
    const prev = await this.pool.query(`select value from agent.registry where kind=$1 and key=$2`, [kind, key]);
    if (!prev.rowCount) throw new Error(`registry: unknown item ${kind}/${key}`);
    const res = await this.pool.query(
      `update agent.registry set value=$3, notes=$4, updated_by=$5
        where kind=$1 and key=$2 returning *`,
      [kind, key, JSON.stringify(value), notes ?? null, actor],
    );
    await this.pool.query(
      `insert into agent.registry_audit (kind, key, action, before, after, actor)
       values ($1,$2,'update',$3,$4,$5)`,
      [kind, key, prev.rows[0].value, JSON.stringify(value), actor],
    );
    await this.reload();
    return res.rows[0] as RegistryRow;
  }

  /**
   * Write an item whether or not it already exists, and make it ACTIVE.
   *
   * This exists because the update/insert split could not express the real flow. `update()`
   * requires a row and `insert()` requires none, but the caller decides which by looking at the
   * SNAPSHOT — and the snapshot holds active rows only. So a DEACTIVATED row (a recipe reverted to
   * code) looked absent, the caller chose insert, and Postgres raised a bare unique violation:
   * revert a recipe, edit it, get an opaque 500.
   *
   * Reactivating is also the correct reading of intent — saving a recipe means "make this live".
   * Returns the action taken so the audit trail says `create` vs `update` truthfully.
   */
  async upsert(
    kind: RegistryKind,
    key: string,
    value: Record<string, unknown>,
    actor: string,
    notes?: string,
  ): Promise<"create" | "update"> {
    const prev = await this.pool.query(
      `select value, is_active from agent.registry where kind=$1 and key=$2`, [kind, key]);
    const existed = Boolean(prev.rowCount);
    await this.pool.query(
      `insert into agent.registry (kind, key, value, notes, updated_by, is_active)
       values ($1,$2,$3,$4,$5,true)
       on conflict (kind, key) do update
         set value = excluded.value, notes = excluded.notes,
             updated_by = excluded.updated_by, is_active = true`,
      [kind, key, JSON.stringify(value), notes ?? null, actor],
    );
    const action = existed ? "update" : "create";
    await this.pool.query(
      `insert into agent.registry_audit (kind, key, action, before, after, actor)
       values ($1,$2,$3,$4,$5,$6)`,
      [kind, key, action, existed ? prev.rows[0].value : null, JSON.stringify(value), actor],
    );
    await this.reload();
    return action;
  }

  async setActive(kind: RegistryKind, key: string, active: boolean, actor: string): Promise<void> {
    await this.pool.query(`update agent.registry set is_active=$3, updated_by=$4 where kind=$1 and key=$2`,
      [kind, key, active, actor]);
    await this.pool.query(
      `insert into agent.registry_audit (kind, key, action, actor) values ($1,$2,$3,$4)`,
      [kind, key, active ? "activate" : "deactivate", actor]);
    await this.reload();
  }

  /**
   * Change history for one item.
   *
   * `validate` rows are excluded by default. A single "validate all recipes" run writes 28 of
   * them, so including them here would push the actual EDITS — the thing this history exists to
   * answer — off the end of the list within one validation pass.
   */
  async auditFor(kind: RegistryKind, key: string, limit = 20, includeValidations = false): Promise<unknown[]> {
    const res = await this.pool.query(
      `select action, before, after, actor, created_at from agent.registry_audit
        where kind=$1 and key=$2 ${includeValidations ? "" : "and action <> 'validate'"}
        order by created_at desc limit $3`, [kind, key, limit]);
    return res.rows;
  }

  /* ── validation evidence ───────────────────────────────────────────────────
     A recipe decides what a figure MEANS, and no automated check can confirm it means the right
     thing — only a person comparing it to Tally for a real company can. So that act is RECORDED
     rather than remembered: which company, which period, what value they saw, who, and when.

     Without this, "has anyone checked this recipe against prod books?" is unanswerable, and the
     honest answer drifts from "yes, months ago, on a different company id" to "we assume so". */

  /** Record one validation pass. One row per recipe, so the evidence is per-recipe, not per-run. */
  async recordValidations(
    results: Array<{ name: string; value?: number; notComputable?: string; unit: string; invariantViolations: string[] }>,
    context: { companyId: number; from: string; to: string; env?: string },
    actor: string,
  ): Promise<number> {
    if (!results.length) return 0;
    // One multi-row INSERT rather than 28 round trips — and a partial write would leave some
    // recipes looking validated and others not, which is worse than not recording at all.
    const params: unknown[] = [];
    const tuples = results.map((r, i) => {
      const b = i * 3;
      params.push(
        r.name,
        JSON.stringify({
          companyId: context.companyId,
          period: { from: context.from, to: context.to },
          env: context.env ?? null,
          value: r.value ?? null,
          notComputable: r.notComputable ?? null,
          unit: r.unit,
          invariantViolations: r.invariantViolations,
          clean: r.invariantViolations.length === 0,
        }),
        actor,
      );
      return `('recipe', $${b + 1}, 'validate', $${b + 2}::jsonb, $${b + 3}, now())`;
    });
    await this.pool.query(
      `insert into agent.registry_audit (kind, key, action, after, actor, created_at)
       values ${tuples.join(", ")}`,
      params,
    );
    return results.length;
  }

  /** Latest validation per recipe — drives the "never validated here" badge. */
  async lastValidated(): Promise<Record<string, { actor: string | null; at: string; after: Record<string, unknown> }>> {
    const res = await this.pool.query(
      `select distinct on (key) key, actor, created_at, after
         from agent.registry_audit
        where kind = 'recipe' and action = 'validate'
        order by key, created_at desc`,
    );
    const out: Record<string, { actor: string | null; at: string; after: Record<string, unknown> }> = {};
    for (const r of res.rows as Array<{ key: string; actor: string | null; created_at: string; after: Record<string, unknown> }>) {
      out[r.key] = { actor: r.actor, at: String(r.created_at), after: r.after ?? {} };
    }
    return out;
  }
}

/* ── recipes ───────────────────────────────────────────────────────────────────
   Registry recipes are the ONE kind that is executable rather than descriptive, so they get
   stricter treatment: every row is validated on load, and a bad one is FATAL rather than
   skipped. Skipping would mean the model silently loses a metric — it would then improvise the
   arithmetic with `derive`, which is exactly the failure mode the recipe layer exists to
   prevent (a plausible wrong number, not an error).

   SHADOWING IS LOGGED LOUDLY. golden-synthetic.test.ts pins the CODE recipes, so when a registry row
   overrides one, CI keeps passing while production computes something else. That divergence must
   never be invisible: it is logged at boot and badged in the admin UI. */

export interface RecipeLoad {
  /** name → recipe, ready to evaluate. */
  byName: Map<string, MetricRecipe>;
  /** Registry rows that DIFFER from the code recipe of the same name. Only these are a real
   *  divergence — the golden snapshot no longer covers them. */
  shadowed: string[];
  /** Registry rows identical to code (the seed, untouched). Not a divergence. */
  seeded: string[];
  /** names that exist only in the registry. */
  added: string[];
}

/* jsonb reorders object keys on the way through Postgres, so a naive JSON.stringify comparison
   would report every seeded row as "changed". Canonicalise by sorting keys recursively — then a
   difference means someone actually edited the recipe. */
function canonical(v: unknown): string {
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") {
      return Object.fromEntries(Object.keys(x as object).sort().map((k) => [k, walk((x as Record<string, unknown>)[k])]));
    }
    return x;
  };
  return JSON.stringify(walk(v));
}

/* ── reports ───────────────────────────────────────────────────────────────────
   Same treatment as recipes, one notch softer. A bad report spec cannot inject a wrong figure into
   prose the way a bad recipe can, but it can render an empty column or a meaningless total — so
   every row is validated on load. A failure here is NOT fatal, unlike recipes: losing a report
   degrades an output format, whereas losing a recipe makes the model improvise arithmetic. An
   invalid report row is skipped and reported, and the admin UI badges it. */

export interface ReportLoad {
  /** name → spec, ready to build. */
  byName: Map<string, ReportSpec>;
  /** Registry rows that DIFFER from the code spec of the same name. */
  shadowed: string[];
  /** Registry rows identical to code (the seed, untouched). */
  seeded: string[];
  /** names that exist only in the registry. */
  added: string[];
  /** rows that failed validation, with why — surfaced, never silently dropped. */
  invalid: Array<{ name: string; errors: string[] }>;
}

export function loadReports(
  snap: RegistrySnapshot,
  codeSpecs: ReportSpec[],
): ReportLoad {
  const codeByName = new Map(codeSpecs.map((r) => [r.name, r]));
  const byName = new Map<string, ReportSpec>(codeByName);
  const shadowed: string[] = [];
  const seeded: string[] = [];
  const added: string[] = [];
  const invalid: Array<{ name: string; errors: string[] }> = [];

  for (const [name, value] of Object.entries(snap.by.report)) {
    const errs = validateReportSpec(value);
    if ((value as { name?: string }).name !== name) {
      errs.push(`value.name is '${String((value as { name?: string }).name)}' — the key and the spec name must match`);
    }
    if (errs.length) { invalid.push({ name, errors: errs }); continue; }
    byName.set(name, value as unknown as ReportSpec);
    const code = codeByName.get(name);
    if (!code) { added.push(name); continue; }
    // Same reasoning as recipes: `edited` must mean a human changed it, not that the code moved on.
    const seedOf = snap.seedHash.report[name] ?? null;
    const unedited = seedOf !== null
      ? canonicalHash(value) === seedOf
      : canonical(code) === canonical(value);   // pre-009 fallback: best available signal
    if (unedited) seeded.push(name);
    else shadowed.push(name);
  }
  return { byName, shadowed, seeded, added, invalid };
}

/** sha256 of the canonical form — key order cannot make two identical values look different. */
export function canonicalHash(v: unknown): string {
  return createHash("sha256").update(canonical(v), "utf8").digest("hex");
}

export function loadRecipes(
  snap: RegistrySnapshot,
  codeRecipes: MetricRecipe[],
): RecipeLoad {
  const codeNames = new Set(codeRecipes.map((r) => r.name));
  const rows = Object.entries(snap.by.recipe);
  // Validate against the union of names so a registry recipe may `ref` another registry recipe.
  const allNames = new Set<string>([...codeNames, ...rows.map(([k]) => k)]);

  const codeByName = new Map(codeRecipes.map((r) => [r.name, r]));
  const byName = new Map<string, MetricRecipe>(codeByName);
  const shadowed: string[] = [];
  const seeded: string[] = [];
  const added: string[] = [];
  const failures: string[] = [];

  for (const [name, value] of rows) {
    const errs = validateRecipe(value, allNames);
    if (errs.length) {
      failures.push(`  recipe '${name}': ${errs.join("; ")}`);
      continue;
    }
    if ((value as { name?: string }).name !== name) {
      failures.push(`  recipe '${name}': value.name is '${String((value as { name?: string }).name)}' — the key and the recipe name must match`);
      continue;
    }
    byName.set(name, value as unknown as MetricRecipe);
    const code = codeByName.get(name);
    if (!code) added.push(name);
    else if (canonical(code) === canonical(value)) seeded.push(name);
    else shadowed.push(name);   // genuinely edited — the golden snapshot no longer covers it
  }

  if (failures.length) {
    throw new Error(
      `agent.registry holds ${failures.length} invalid recipe(s); refusing to start rather than ` +
        `run without them (the model would improvise the arithmetic instead):\n${failures.join("\n")}`,
    );
  }
  return { byName, shadowed, seeded, added };
}
