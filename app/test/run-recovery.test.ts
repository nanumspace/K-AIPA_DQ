// 실행 기록 DB: 닫힌 뒤에도 다시 열어 쓸 수 있어야 하고, DB 에 들어가지 못한 완성된 실행 폴더는 복구되어야 한다.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as db from "../src/main/db";
import { recoverRuns, runIdTime } from "../src/main/recover";

let dir: string;
let runs: string;

const RULE = { rule_id: "ST-0001", name: "PERSON 테이블 존재", category: "Completeness", subcategory: "table", severity: "error", table: "PERSON", fields: "", check: "table_present", origin: "standard", status: "fail", violations: 2, rows_checked: 3, note: "" };

/** 실행이 끝까지 쓴 것과 같은 모양의 폴더. submission 을 빼면 중간에 끊긴 실행이다. */
function runFolder(runId: string, opt: { submission?: boolean; disabled?: string[] } = {}) {
  const d = path.join(runs, runId);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "summary.json"), JSON.stringify({
    cohort: "LUNG_CANCER", run_date: "2026-09-07", tables: { PERSON: 3 }, rules_total: 1, rules_failed: 1, rules_skipped: 0, rules_error: 0, rules_disabled: 0,
    violations_total: 2, violations_error: 2, violations_warning: 0, by_category: {}, rules: [RULE], sufficiency: [], mapping_rates: [],
  }));
  fs.writeFileSync(path.join(d, "findings.csv"), "\uFEFFrule_id,rule_name,category,severity,table,field,row_key,person_id,detail\nST-0001,x,Completeness,error,PERSON,,1,1,a\nST-0001,x,Completeness,error,PERSON,,2,2,b\n");
  if (opt.submission !== false) fs.writeFileSync(path.join(d, "submission.json"), JSON.stringify({
    run_id: runId, cohort: "LUNG_CANCER", cohort_kor: "폐암", label: "병원 내보내기", generated_at: "2026-12-01T11:21:36.243Z",
    rule_set: { standard_hash: "a", effective_hash: "a", admin_mode: false, admin_modified: false, disabled: opt.disabled ?? [], modified: [], custom: [], admin: [] },
  }));
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "kai-recover-"));
  runs = path.join(dir, "runs");
  await db.openDb(path.join(dir, "history.duckdb"));
});
afterAll(() => { db.closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("실행 기록 DB", () => {
  it("닫힌 DB 는 ensureOpen 으로 같은 파일을 다시 연다", async () => {
    runFolder("LUNG_CANCER_20261201_073310938");
    expect(await recoverRuns(runs)).toEqual(["LUNG_CANCER_20261201_073310938"]);
    db.closeDb();
    await expect(db.listRuns()).rejects.toThrow(/열려 있지 않습니다/);
    await db.ensureOpen();
    expect((await db.listRuns()).map((r) => r.run_id)).toEqual(["LUNG_CANCER_20261201_073310938"]);
  });

  it("DB 에 없는 완성된 실행만 복구하고, 끊긴 폴더와 이미 있는 실행은 건드리지 않는다", async () => {
    runFolder("LUNG_CANCER_20261201_112135356", { disabled: ["ST-0006"] });
    runFolder("BREAST_CANCER_20261201_073153780", { submission: false });
    expect(await recoverRuns(runs)).toEqual(["LUNG_CANCER_20261201_112135356"]);
    expect(await recoverRuns(runs)).toEqual([]);
    const r = (await db.getRun("LUNG_CANCER_20261201_112135356"))!;
    expect([r.label, r.cohort_kor, r.created_at, r.violations_error, r.rule_set_modified]).toEqual(["병원 내보내기", "폐암", "2026-12-01T11:21:35.356Z", 2, true]);
    expect((await db.getFindings({ runId: r.run_id, offset: 0, limit: 10 })).total).toBe(2);
    expect(await db.getRun("BREAST_CANCER_20261201_073153780")).toBeNull();
  });

  it("실행 ID 의 시각은 UTC 로 읽고, 같은 시각 실행의 꼬리 번호는 무시한다", () => {
    expect(runIdTime("LUNG_CANCER_20261201_112135356_2")).toBe("2026-12-01T11:21:35.356Z");
    expect(runIdTime("not-a-run")).toBeNull();
  });
});
