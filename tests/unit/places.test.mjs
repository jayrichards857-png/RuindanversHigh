// Bathrooms are separated by gender everywhere they are listed. And when the demo opens.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_SCHEDULE_SETTINGS, DEMO_START_MINUTE, REGULAR_PERIODS, blockAt, scheduleForDate } from "@/lib/schedule";
import { BATHROOM_IDS, DESTINATIONS, FACILITIES, bathroomGroups, placeGroups } from "@/lib/school";
import { createInitialState } from "@/lib/seed";

describe("bathrooms separated by gender", () => {
  test("every place is listed once, bathrooms by gender and then by floor", () => {
    const groups = placeGroups();
    assert.deepEqual(groups.map((g) => g.label), ["Boys' bathrooms", "Girls' bathrooms", "All-gender bathrooms", "Other places"]);
    assert.deepEqual(groups.flatMap((g) => g.places.map((d) => d.id)).sort(), DESTINATIONS.map((d) => d.id).sort());
    for (const g of groups) {
      assert.ok(g.places.every((d) => (g.key === "other" ? d.kind !== "bathroom" : d.kind === "bathroom" && d.gender === g.key)), g.label);
      if (g.key !== "other") assert.deepEqual(g.places.map((d) => d.floor), g.places.map((d) => d.floor).sort());
    }
    assert.deepEqual([...BATHROOM_IDS].sort(), FACILITIES.map((f) => f.id).sort(), "no bathroom is missing from the lists");
  });

  test("a group with nothing in it is left out", () => {
    assert.deepEqual(placeGroups(DESTINATIONS.filter((d) => d.gender === "girls")).map((g) => g.key), ["girls"]);
    assert.deepEqual(bathroomGroups().map((g) => g.key), ["boys", "girls", "neutral"]);
  });
});

test("the demo opens in the middle of Period 3 after the same morning, whatever day of the week it is", () => {
  const until = (periods, minute) => periods.filter((b) => b.start <= minute);
  for (let day = 21; day <= 27; day++) {
    const real = Date.UTC(2026, 11, day, 15);
    const now = real + createInitialState(real).clockOffset;
    const { periods } = scheduleForDate(DEFAULT_SCHEDULE_SETTINGS, now);
    const which = new Date(real).toUTCString();
    assert.equal(blockAt(now, periods).id, "p3", which);
    // The simulated morning is worked out from the bell times. Other times would show other alerts.
    assert.deepEqual(until(periods, DEMO_START_MINUTE), until(REGULAR_PERIODS, DEMO_START_MINUTE), which);
  }
});
