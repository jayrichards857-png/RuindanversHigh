// The server and the gateway follow the same written contract (edge/contract).
// The gateway's half of this test is edge/tests/test_contract.py.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";
import { CAMERA_STATUS, EVENT_TYPES, MAX_BATCH, SAFETY_KINDS, SCHEMA_VERSION, parseBatch, parseHeartbeat } from "@/lib/edge-contract";
import { MODULE_IDS } from "@/lib/cameras";

const ROOT = new URL("../../edge/contract/", import.meta.url);
const read = (path) => JSON.parse(readFileSync(new URL(path, ROOT), "utf8"));
const examples = (folder, kind) => readdirSync(new URL(`examples/${folder}/`, ROOT)).filter((f) => f.startsWith(`${kind}.`)).map((f) => [f, read(`examples/${folder}/${f}`)]);
const nowFor = (body) => Date.parse(body.sent_at);

/** Refused as a whole, or that one event refused. */
const refused = (body) => {
  try {
    return parseBatch(body, nowFor(body)).rejected.length > 0;
  } catch (e) {
    return e.name === "ValidationError" || e.constructor.name === "ValidationError";
  }
};

describe("the contract with gateways and sensors", () => {
  it("takes every valid example", () => {
    const events = examples("valid", "events");
    assert.ok(events.length >= 3);
    for (const [name, body] of events) {
      const r = parseBatch(body, nowFor(body));
      assert.deepEqual(r.rejected, [], name);
      assert.equal(r.events.length, body.events.length, name);
    }
    for (const [, body] of examples("valid", "heartbeat")) parseHeartbeat(body, nowFor(body));
  });

  it("refuses every bad example", () => {
    const events = examples("refused", "events");
    assert.ok(events.length >= 9);
    for (const [name, body] of events) assert.ok(refused(body), name);
    for (const [name, body] of examples("refused", "heartbeat")) assert.throws(() => parseHeartbeat(body, nowFor(body)), undefined, name);
  });

  it("has the same words in the schema and in the code", () => {
    const { properties: p } = read("events.schema.json");
    assert.equal(p.schema_version.const, SCHEMA_VERSION);
    assert.equal(p.events.maxItems, MAX_BATCH);
    const event = p.events.items;
    assert.deepEqual(event.properties.event_type.enum, [...EVENT_TYPES]);
    const data = Object.fromEntries(event.allOf.map((r) => [r.if.properties.event_type.const, r.then.properties.event_data.properties]));
    assert.deepEqual(data["camera.status"].status.enum, [...CAMERA_STATUS]);
    assert.deepEqual(data["safety.signal"].kind.enum, [...SAFETY_KINDS]);
    assert.deepEqual(read("config.schema.json").properties.cameras.items.properties.modules.items.enum, MODULE_IDS);
  });

  it("the gateway knows the same private places", () => {
    const ts = readFileSync(new URL("../../src/lib/building.ts", ROOT), "utf8").match(/const PRIVATE = \/(.+)\/i;/)[1];
    const py = readFileSync(new URL("../realpass_edge/places.py", ROOT), "utf8").match(/r"(.+)",\n/)[1];
    assert.equal(py, ts);
  });
});
