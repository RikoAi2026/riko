/* Seeding: refresh an unedited row, never clobber an edited one.
 *
 * THE BUG THIS PINS (dev, 2026-07-30). Seeding was `ON CONFLICT DO NOTHING`, which is right about
 * the thing that matters — an admin edit must survive a redeploy — but it also meant a change to a
 * SHIPPED seed never reached an environment that already held the row. `defaultPeriod` was added to
 * a report spec, deployed, and did nothing at all. The deploy looked clean.
 *
 * It failed twice over: the row was also badged `edited`, because provenance was computed as
 * "does the row differ from the CURRENT code?" — true both when a human edits a row and when the
 * code moves on. Those two need OPPOSITE treatment, so conflating them guarantees one is wrong.
 *
 * A fake pool is the right level: the bug was in which statement got issued for which row state.
 */

import { describe, it, expect } from "vitest";
import { RegistryStore, canonicalHash, type SeedItem } from "../registry-store";

interface Row { value: Record<string, unknown>; seed_hash: string | null }

/** Minimal pg.Pool stand-in holding ONE registry row (or none), recording every write. */
function fakePool(existing: Row | null) {
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      const q = sql.trim().toLowerCase();
      if (q.startsWith("select value, seed_hash")) {
        return { rows: existing ? [existing] : [], rowCount: existing ? 1 : 0 };
      }
      if (q.startsWith("select kind, key, value")) return { rows: [], rowCount: 0 };   // reload()
      writes.push({ sql: q, params });
      return { rows: [], rowCount: 0 };
    },
  };
  return { pool: pool as unknown as import("pg").Pool, writes };
}

const SEED_V2: SeedItem[] = [{
  kind: "report", key: "ledger_account",
  value: { name: "ledger_account", defaultPeriod: "all" },     // the CHANGED shipped seed
  notes: "seeded from code",
}];
const V1 = { name: "ledger_account" };                          // what was seeded previously
const V1_HASH = canonicalHash(V1);
const EDITED = { name: "ledger_account", label: "Party statement" };

const didWrite = (writes: Array<{ sql: string }>, kind: "insert" | "update"): boolean =>
  writes.some((w) => w.sql.startsWith(`${kind} into agent.registry (`) || w.sql.startsWith(`${kind} agent.registry set`));

describe("init — a row that does not exist", () => {
  it("inserts it, recording the seed hash so future refreshes work", async () => {
    const { pool, writes } = fakePool(null);
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.inserted).toEqual(["report/ledger_account"]);
    const ins = writes.find((w) => w.sql.startsWith("insert into agent.registry ("));
    expect(ins).toBeTruthy();
    expect(ins!.params).toContain(canonicalHash(SEED_V2[0].value));
  });
});

describe("init — an UNEDITED row whose shipped seed changed", () => {
  it("REFRESHES it: the code owns a row no human has claimed", async () => {
    // value still exactly what it was seeded from → nobody edited it.
    const { pool, writes } = fakePool({ value: V1, seed_hash: V1_HASH });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.refreshed).toEqual(["report/ledger_account"]);
    expect(seeding.keptEdited).toEqual([]);
    const upd = writes.find((w) => w.sql.startsWith("update agent.registry set value"));
    expect(upd).toBeTruthy();
    // the new value, and the NEW hash, so the next deploy compares against the right baseline
    expect(String(upd!.params[2])).toContain("defaultPeriod");
    expect(upd!.params[4]).toBe(canonicalHash(SEED_V2[0].value));
  });

  it("audits the refresh — a deploy that changes behaviour must be traceable", async () => {
    const { pool, writes } = fakePool({ value: V1, seed_hash: V1_HASH });
    await new RegistryStore(pool).init(SEED_V2);
    const audit = writes.find((w) => w.sql.includes("agent.registry_audit"));
    expect(audit).toBeTruthy();
    // the action is inline in the SQL; the params carry before/after so the change is reconstructable
    expect(audit!.sql).toContain("'seed_refresh'");
    expect(String(audit!.params[2])).toContain('"name":"ledger_account"');   // before
    expect(String(audit!.params[3])).toContain("defaultPeriod");             // after
  });
});

describe("init — an EDITED row", () => {
  it("leaves it alone, whatever the shipped seed now says", async () => {
    // seeded from V1, then a human changed it → value no longer matches its seed hash.
    const { pool, writes } = fakePool({ value: EDITED, seed_hash: V1_HASH });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.keptEdited).toEqual(["report/ledger_account"]);
    expect(seeding.refreshed).toEqual([]);
    expect(didWrite(writes, "update")).toBe(false);
    expect(didWrite(writes, "insert")).toBe(false);
  });
});

describe("init — a row that already equals the shipped seed", () => {
  it("does nothing when its hash is already recorded", async () => {
    const h = canonicalHash(SEED_V2[0].value);
    const { pool, writes } = fakePool({ value: SEED_V2[0].value, seed_hash: h });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding).toMatchObject({ refreshed: [], keptEdited: [], adopted: [], inserted: [] });
    expect(didWrite(writes, "update")).toBe(false);
  });

  it("ADOPTS a pre-009 row that matches, so it can be refreshed next time", async () => {
    // Provably unedited (it equals the current seed), just missing the hash column.
    const { pool, writes } = fakePool({ value: SEED_V2[0].value, seed_hash: null });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.adopted).toEqual(["report/ledger_account"]);
    const upd = writes.find((w) => w.sql.startsWith("update agent.registry set seed_hash"));
    expect(upd).toBeTruthy();
    expect(upd!.params[2]).toBe(canonicalHash(SEED_V2[0].value));
  });

  it("ignores key ORDER — jsonb reorders keys and that is not an edit", async () => {
    const reordered = { defaultPeriod: "all", name: "ledger_account" };  // same content, other order
    const { pool, writes } = fakePool({ value: reordered, seed_hash: null });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.adopted).toEqual(["report/ledger_account"]);
    expect(seeding.unknown).toEqual([]);
    expect(didWrite(writes, "insert")).toBe(false);
  });
});

describe("init — a pre-009 row that DIFFERS from the seed", () => {
  it("changes nothing and reports it: edit or old seed is indistinguishable", async () => {
    /* Guessing here is the one unacceptable option — refresh and you may clobber an admin's edit;
       trust it and you may bless a stale row. So: leave it, surface it, let a human resolve it. */
    const { pool, writes } = fakePool({ value: EDITED, seed_hash: null });
    const { seeding } = await new RegistryStore(pool).init(SEED_V2);
    expect(seeding.unknown).toEqual(["report/ledger_account"]);
    expect(seeding.refreshed).toEqual([]);
    expect(seeding.keptEdited).toEqual([]);
    expect(didWrite(writes, "update")).toBe(false);
  });
});

describe("canonicalHash", () => {
  it("is stable across key order, so a jsonb round-trip is not a change", () => {
    expect(canonicalHash({ a: 1, b: { c: 2, d: 3 } })).toBe(canonicalHash({ b: { d: 3, c: 2 }, a: 1 }));
  });

  it("changes when a field is ADDED — the case that started all this", () => {
    expect(canonicalHash(V1)).not.toBe(canonicalHash({ ...V1, defaultPeriod: "all" }));
  });

  it("distinguishes a value change from a no-op", () => {
    expect(canonicalHash({ a: 1 })).not.toBe(canonicalHash({ a: 2 }));
    expect(canonicalHash([1, 2])).not.toBe(canonicalHash([2, 1]));  // array order IS meaningful
  });
});
