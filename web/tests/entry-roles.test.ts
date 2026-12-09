import "./helpers.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { db } from "@/lib/db";
import { saveResults } from "@/lib/entry";
import { addStaff, canEnterResults } from "@/lib/staff";

const ADMIN = { id: "STF-900", role: "admin" };

test("technicians and interns may enter results; assistants and undergraduates may not", () => {
  assert.ok(canEnterResults({ role: "technician" }) && canEnterResults({ role: "intern" }) && canEnterResults({ role: "scientist" }));
  assert.ok(!canEnterResults({ role: "assistant" }) && !canEnterResults({ role: "undergraduate" }));
  const o = (db().prepare("SELECT id FROM orders WHERE status = 'awaiting_approval' LIMIT 1").get() as { id: string }).id;
  for (const [role, user] of [["assistant", "assist.two"], ["undergraduate", "student.two"]] as const) {
    const a = addStaff({ display_name: `Test ${role}`, username: user, role }, ADMIN);
    assert.ok(a.ok);
    assert.match((saveResults(o, {}, null, null, a.id) as { reason: string }).reason, /can't enter or correct results/);
  }
});
