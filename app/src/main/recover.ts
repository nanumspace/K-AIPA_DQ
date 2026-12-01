// 실행 기록 복구: 결과 파일은 다 썼지만 실행 기록 DB 에 들어가지 못한 실행 폴더를 다시 등록한다.
// (예: v1.0.11 이하 macOS 에서 창을 닫았다 다시 연 뒤 실행해 'DB 가 열려 있지 않습니다' 로 끝난 실행)
import fs from "node:fs";
import path from "node:path";
import { readCsv } from "@engine/csv.js";
import type { Summary } from "@engine/types.js";
import * as db from "./db";

/** 실행 ID 의 시각 표기(UTC, YYYYMMDD_HHMMSSmmm)를 ISO 로. 읽지 못하면 null. */
export function runIdTime(runId: string): string | null {
  const m = /_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})(\d{3})(?:_\d+)?$/.exec(runId);
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * runsDir 아래에서 DB 에 없는 완성된 실행 폴더를 등록하고, 등록한 실행 ID 를 돌려준다.
 * 완성 기준은 submission.json(실행 마지막에 쓰는 파일)·summary.json·findings.csv 가 모두 있는 것이다.
 * 중간에 끊긴 폴더는 건드리지 않는다.
 */
export async function recoverRuns(runsDir: string): Promise<string[]> {
  if (!fs.existsSync(runsDir)) return [];
  const done: string[] = [];
  for (const runId of fs.readdirSync(runsDir).sort()) {
    const dir = path.join(runsDir, runId);
    const sub = path.join(dir, "submission.json"), sp = path.join(dir, "summary.json"), fp = path.join(dir, "findings.csv");
    if (!fs.statSync(dir).isDirectory() || !fs.existsSync(sub) || !fs.existsSync(sp) || !fs.existsSync(fp)) continue;
    if (await db.getRun(runId)) continue;
    try {
      const s = JSON.parse(fs.readFileSync(sub, "utf-8"));
      const summary = JSON.parse(fs.readFileSync(sp, "utf-8")) as Summary;
      if (s.run_id !== runId || summary.cohort !== s.cohort) continue;
      const rs = s.rule_set ?? {};
      const modified = [rs.disabled, rs.modified, rs.custom, rs.admin].some((x) => Array.isArray(x) && x.length > 0);
      await db.insertRun({
        runId, cohort: s.cohort, cohortKor: s.cohort_kor ?? s.cohort, label: s.label ?? runId,
        dataDir: path.join(dir, "input"), createdAt: runIdTime(runId) ?? s.generated_at,
        summary, findings: readCsv(fp), ruleSetModified: modified, adminModified: rs.admin_modified === true,
      });
      done.push(runId);
    } catch (e) {
      console.error(`실행 기록 복구 실패 (${runId}):`, e);
    }
  }
  return done;
}
