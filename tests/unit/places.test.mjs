// Bathrooms are separated by gender everywhere they are listed.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { BATHROOM_IDS, DESTINATIONS, FACILITIES, bathroomGroups, placeGroups } from "@/lib/school";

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
