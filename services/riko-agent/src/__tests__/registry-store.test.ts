/* RegistryStore write path, over a fake pool.

   These pin two bugs that were found by actually driving the admin flow against dev, not by
   reading the code — both of which the admin console hits on an ordinary sequence of clicks.

   1. UPSERT MUST REACTIVATE. `update()` needed an existing row and `insert()` needed none, and
      the caller chose between them by looking at the registry SNAPSHOT — which holds ACTIVE rows
      only. So a recipe reverted to code (row deactivated, not deleted) looked absent, the insert
      path ran, and Postgres raised a bare unique violation: revert a recipe, edit it, HTTP 500.

   2. THE AUDIT ACTION MUST BE TRUTHFUL. Reactivating an existing row is an `update`, not a
      `create`; a `create` row for a key that already had history would make the audit log lie
      about the one thing it exists to record.

   A fake pool is the right level here: the bug was in which statement got issued, and asserting
   on the issued SQL catches it without a database. */

import { describe, it, expect } from "vitest";
import { RegistryStore, canonicalHash } from "../registry-store";

interface Call { sql: string; params: unknown[] }

/** Minimal pg.Pool stand-in: records every statement, answers selects from `rows`. */
function fakePool(existing: { value: unknown; is_active: boolean } | null) {
  const calls: Call[] = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      const s = sql.trim().toLowerCase();
      // the pre-read inside upsert()
      if (s.startsWith("select value, is_active")) {
        return { rows: existing ? [existing] : [], rowCount: existing ? 1 : 0 };
      }
      // reload()
      if (s.startsWith("select kind, key, value")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    },
  };
  return { pool: pool as unknown as import("pg").Pool, calls };
}

const RECIPE = { name: "current_ratio", label: "Current Ratio" };

describe("RegistryStore.upsert", () => {
  it("reactivates a deactivated row instead of colliding on the unique key", async () => {
    // The exact state after "revert to code": the row still exists, but inactive.
    const { pool, calls } = fakePool({ value: { name: "current_ratio" }, is_active: false });
    const store = new RegistryStore(pool);

    const action = await store.upsert("recipe", "current_ratio", RECIPE, "admin@riko");

    const write = calls.find((c) => c.sql.trim().toLowerCase().startsWith("insert into agent.registry ("));
    expect(write, "an insert into agent.registry must be issued").toBeTruthy();
    // Both halves matter: ON CONFLICT prevents the 500, is_active=true makes the save take effect.
    expect(write!.sql).toContain("on conflict (kind, key) do update");
    expect(write!.sql).toContain("is_active = true");
    // ...and the row must be ACTIVE on the insert path too, not just on conflict.
    expect(write!.sql).toMatch(/values\s*\(\$1,\$2,\$3,\$4,\$5,true\)/);
    expect(action).toBe("update");
  });

  it("records `update` for a row that already existed — the audit log must not claim a create", async () => {
    const { pool, calls } = fakePool({ value: { name: "current_ratio" }, is_active: false });
    const store = new RegistryStore(pool);
    await store.upsert("recipe", "current_ratio", RECIPE, "admin@riko");

    const audit = calls.find((c) => c.sql.includes("agent.registry_audit"));
    expect(audit).toBeTruthy();
    expect(audit!.params[2]).toBe("update");
    // `before` must carry the prior value, or a revert cannot be reconstructed from the log.
    expect(audit!.params[3]).toEqual({ name: "current_ratio" });
    expect(audit!.params[5]).toBe("admin@riko");
  });

  it("records `create` — with no `before` — for a genuinely new row", async () => {
    const { pool, calls } = fakePool(null);
    const store = new RegistryStore(pool);

    const action = await store.upsert("recipe", "brand_new", RECIPE, "admin@riko");

    expect(action).toBe("create");
    const audit = calls.find((c) => c.sql.includes("agent.registry_audit"));
    expect(audit!.params[2]).toBe("create");
    expect(audit!.params[3]).toBeNull();
  });

  it("reloads the snapshot after writing, so the next read is not stale", async () => {
    const { pool, calls } = fakePool(null);
    const store = new RegistryStore(pool);
    await store.upsert("recipe", "brand_new", RECIPE, "admin@riko");

    const reloadIdx = calls.findIndex((c) => c.sql.trim().toLowerCase().startsWith("select kind, key, value"));
    const writeIdx = calls.findIndex((c) => c.sql.trim().toLowerCase().startsWith("insert into agent.registry ("));
    expect(reloadIdx).toBeGreaterThan(writeIdx);
  });
});

/* ── orphan detection ─────────────────────────────────────────────
   The seeder inserts and refreshes but NEVER deletes, so a row for a tool or tunable that has
   since left the code lingers in agent.registry — and the admin console renders it as if it still
   steers the agent. Editing it does nothing, with no way to tell. `digest_max_rows` sat like that:
   shown with a 3–50 range while digest.ts hardcoded 12. */

/** Pool stand-in for init(): no rows pre-exist, but `existingRows` are already in the table. */
function seedPool(existingRows: { kind: string; key: string }[]) {
  const pool = {
    query: async (sql: string) => {
      const s = sql.trim().toLowerCase();
      if (s.startsWith("select value, seed_hash")) return { rows: [], rowCount: 0 };
      if (s.startsWith("select kind, key from agent.registry")) return { rows: existingRows, rowCount: existingRows.length };
      if (s.startsWith("select kind, key, value")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    },
  };
  return pool as unknown as import("pg").Pool;
}

const SEED = [{ kind: "config" as const, key: "max_iters", value: { value: 18 } }];

describe("RegistryStore.init orphan detection", () => {
  it("reports a code-owned row that the shipped seed no longer contains", async () => {
    const store = new RegistryStore(seedPool([
      { kind: "config", key: "max_iters" },              // still owned
      { kind: "config", key: "journal_max_detail_rows" }, // removed from code
      { kind: "tool", key: "get_ledger_v0" },             // tool that no longer exists
    ]));
    const { seeding } = await store.init(SEED);
    expect(seeding.orphaned).toEqual(["config/journal_max_detail_rows", "tool/get_ledger_v0"]);
  });

  it("does not flag admin-extensible kinds — a recipe or report may exist without code", async () => {
    const store = new RegistryStore(seedPool([{ kind: "config", key: "max_iters" }]));
    const { seeding } = await store.init(SEED);
    expect(seeding.orphaned).toEqual([]);
  });
});

/* ── `edited` must mean "differs from code", not "someone pressed save" ──
   The console rendered "last edited by <actor>" from updated_by alone, so tool/get_stock read as
   diverging from the repo when its description was byte-identical to the shipped default (368
   chars, verified against dev). What an admin needs is the hash comparison, because an edited row
   is KEPT by the seeder — meaning a deploy's change to that text never reaches the model. */

function listPool(rows: Record<string, unknown>[]) {
  return { query: async () => ({ rows, rowCount: rows.length }) } as unknown as import("pg").Pool;
}

describe("RegistryStore.list edited flag", () => {
  it("is false when the value still matches its recorded seed, whoever last saved it", async () => {
    const value = { description: "unchanged text" };
    const store = new RegistryStore(listPool([
      { kind: "tool", key: "get_stock", value, seed_hash: canonicalHash(value), updated_by: "deven@tekhne.nl" },
    ]));
    const [row] = await store.list("tool");
    expect(row.edited).toBe(false);
  });

  it("is true only when the value genuinely diverges from the shipped seed", async () => {
    const store = new RegistryStore(listPool([
      { kind: "tool", key: "get_ledger", value: { description: "hand-tuned" }, seed_hash: canonicalHash({ description: "shipped" }), updated_by: "someone" },
    ]));
    const [row] = await store.list("tool");
    expect(row.edited).toBe(true);
  });

  it("is null for a pre-009 row, rather than guessing", async () => {
    const store = new RegistryStore(listPool([
      { kind: "prompt", key: "system", value: { text: "x" }, seed_hash: null, updated_by: "seed" },
    ]));
    const [row] = await store.list("prompt");
    expect(row.edited).toBeNull();
  });
});
