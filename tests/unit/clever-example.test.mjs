// The Clever page of a demo school: made-up people, and never a request to anybody.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { cleverExample } from "@/lib/clever-example";
import { DEMO_CODES, demoDirectory } from "@/lib/demo-schools";

describe("the example of the Clever page", () => {
  test("goes through the same steps as the real one", () => {
    const x = cleverExample("Ridgeline High School", "Dr. Marsh");
    assert.equal(x.status().connected, null);
    assert.throws(() => x.answer({ action: "preview" }), /isn't connected/);
    x.answer({ action: "connect" });
    assert.equal(x.status().connected.school, null);
    const first = x.answer({ action: "preview" });
    assert.equal(first.school, null, "it asks which school");
    assert.deepEqual(first.schools.map((s) => s.name), ["Ridgeline High School", "Example Middle School"]);
    const look = x.answer({ action: "preview", school: first.schools[0].id });
    assert.deepEqual([look.plan.add.length, look.plan.problems.length, look.applied], [12, 1, false]);
    assert.equal(x.status().runs.length, 0, "looking changes nothing");
    x.answer({ action: "apply", school: look.school, nightly: true });
    const c = x.status().connected;
    assert.deepEqual([c.schoolName, c.people, c.nightly, x.status().runs[0].added], ["Ridgeline High School", true, true, 12]);
    const again = x.answer({ action: "preview" });
    assert.deepEqual([again.plan.add.length, again.plan.same], [0, 12]);
    x.answer({ action: "sign-in", on: false });
    assert.equal(x.status().connected.signIn, false);
    x.answer({ action: "disconnect" });
    assert.deepEqual([x.status().connected, x.status().runs], [null, []]);
  });

  test("a middle school's students are left out, as in the real one", () => {
    const x = cleverExample("A", "B");
    x.answer({ action: "connect" });
    const { plan } = x.answer({ action: "preview", school: "example-middle" });
    assert.equal(plan.add.length, 0);
    assert.ok(plan.problems.every((p) => p.text === "HallTempo works with grades 9 to 12."));
  });

  test("its people are nobody in the demo schools, and it never talks to a server", () => {
    const x = cleverExample("A", "B");
    x.answer({ action: "connect" });
    const names = x.answer({ action: "preview", school: "example-high" }).plan.add.map((p) => p.name);
    for (const code of DEMO_CODES) {
      const d = demoDirectory(code);
      const taken = new Set([...d.teachers.map((t) => t.name), ...d.students.map((s) => `${s.firstName} ${s.lastName}`)]);
      assert.deepEqual(names.filter((n) => taken.has(n)), [], code);
    }
    assert.doesNotMatch(readFileSync(new URL("../../src/lib/clever-example.ts", import.meta.url), "utf8"), /fetch\(|\bapi\(|https?:/);
  });
});
