// Two containers share the database during a deploy. A transaction that reads
// and then writes must not lose its write because the other process wrote.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createNodeSqliteAdapter } from "../../src/lib/db/adapters/nodeSqliteAdapter.js";

let dir;
let a;
let b;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "db-lock-"));
  const file = path.join(dir, "data.sqlite");
  a = await createNodeSqliteAdapter(file);
  b = await createNodeSqliteAdapter(file);
  a.exec("CREATE TABLE t (v TEXT)");
  b.exec("PRAGMA busy_timeout = 0");
});

afterEach(() => {
  a.close();
  b.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
});

const values = () => a.all("SELECT v FROM t ORDER BY v").map((r) => r.v);

describe("adapter transactions", () => {
  it("hold the write lock from the start, so read-then-write cannot fail", () => {
    a.transaction(() => {
      a.get("SELECT COUNT(*) AS n FROM t");
      expect(() => b.run("INSERT INTO t VALUES('other')")).toThrow(/locked/);
      a.run("INSERT INTO t VALUES('mine')");
    });
    b.run("INSERT INTO t VALUES('other')");
    expect(values()).toEqual(["mine", "other"]);
  });

  it("roll back as a whole and release the lock", () => {
    expect(() => a.transaction(() => {
      a.run("INSERT INTO t VALUES('x')");
      throw new Error("boom");
    })).toThrow("boom");
    b.run("INSERT INTO t VALUES('y')");
    expect(values()).toEqual(["y"]);
  });

  it("keep nested transactions independent", () => {
    a.transaction(() => {
      a.run("INSERT INTO t VALUES('outer')");
      expect(() => a.transaction(() => {
        a.run("INSERT INTO t VALUES('inner')");
        throw new Error("inner failed");
      })).toThrow("inner failed");
    });
    expect(values()).toEqual(["outer"]);
  });
});
