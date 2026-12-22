# What a gateway or sensor may send, version 1.0

Four messages, each a JSON schema: [events](events.schema.json), [heartbeat](heartbeat.schema.json), [inventory](inventory.schema.json) and the server's answer [config](config.schema.json). The addresses are in [docs/api.md](../../docs/api.md#doorway-sensors-and-gateways-a-device-key-not-a-person).

Every field that isn't listed is refused. That is on purpose: there is no field that could carry a picture, a face, a name, a track number, a camera's address or a password. The school isn't in a message either. The device's key decides it.

`examples/valid` and `examples/refused` are used by the tests of both sides: `tests/unit/contract.test.mjs` (server) and `edge/tests/test_contract.py` (gateway). To change the contract, change the schema, the examples, `src/lib/edge-contract.ts` and the gateway together, and raise the version if an older gateway would break.

The schema can't say everything. The server also checks:

- the time: at most 24 hours old, at most 2 minutes ahead
- the device: a doorway sensor can only send crossings for its own doorways; a gateway can only send for its own cameras and what an administrator switched on, and never for a bathroom
- the event id: the same one again changes nothing
- safety signals: only as a test
