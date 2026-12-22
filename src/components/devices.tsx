"use client";

import { Cable, FlaskConical, KeyRound, ListTree } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FACILITIES, bathroomGroups, getFacility } from "@/lib/school";
import { formatClock, formatRelative } from "@/lib/format";
import type { FacilityId } from "@/lib/types";
import type { DeviceInfo } from "@/server/devices";
import { api, useDemo, useNow } from "@/state/demo";
import { FormError, OneTimeSecret, attempt } from "./account";
import { GroupHeading } from "./destination";
import { Field, Modal, TextInput, useConfirm, useToast } from "./overlay";
import { Badge, Button, Card, Toggle } from "./ui";

/** The server counts in real time, the screens in the school's own time. */
export function useSchoolTime() {
  const { state } = useDemo();
  const now = useNow();
  return { clock: (ms: number) => formatClock(ms + state.clockOffset), ago: (ms: number) => formatRelative(ms + state.clockOffset, now) };
}

export function DeviceStatus({ device: d }: { device: DeviceInfo }) {
  if (d.revoked) return <Badge tone="muted">Turned off</Badge>;
  return (
    <>
      {d.mode === "test" && (
        <Badge tone="warn" icon={FlaskConical}>
          Test mode
        </Badge>
      )}
      {d.waitingForCode && d.heartbeatAt === null ? (
        <Badge tone="muted">Waiting for its code</Badge>
      ) : d.online === null ? (
        <Badge tone="muted">{d.lastSeenAt ? "Doesn't say if it works" : "Not heard from yet"}</Badge>
      ) : d.online ? (
        <Badge tone={d.health && d.health.queue.oldestS > 60 ? "warn" : "good"}>{d.health && d.health.queue.oldestS > 60 ? "Catching up" : "Working"}</Badge>
      ) : (
        <Badge tone="crit">Not reporting</Badge>
      )}
    </>
  );
}

/** What can be done with any device: test or live, a new key, what it sent, turn it off. */
export function DeviceButtons({ device: d, onDone }: { device: DeviceInfo; onDone: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [secret, setSecret] = useState<{ label: string; value: string; note: string } | null>(null);
  const [log, setLog] = useState(false);
  const { clock } = useSchoolTime();
  const gateway = d.kind === "gateway";

  const run = async <T,>(path: string, body: unknown, done: string): Promise<T | null> => {
    const r = await attempt<T>(path, body);
    if (r.error !== undefined) toast(r.error, "warn");
    else if (done) toast(done, "good");
    onDone();
    return r.data ?? null;
  };
  const setMode = async () => {
    const live = d.mode === "test";
    const r = await confirm({
      title: live ? `Use ${d.name} for real?` : `Put ${d.name} in test mode?`,
      body: live ? "What it sends will count from now on: on screens, in alerts and in Emergency Secure Mode. Compare its test numbers with your own count first." : "What it sends is only kept as a test. Screens and alerts stop using it at once, and the places it covers show as not watched.",
      confirmLabel: live ? "Go live" : "Test mode",
    });
    if (r.ok) await run("/api/devices/mode", { id: d.id, mode: live ? "live" : "test" }, live ? `${d.name} is live.` : `${d.name} is in test mode.`);
  };
  const renew = async () => {
    const r = await confirm({
      title: gateway ? `New sign-up code for ${d.name}?` : `New key for ${d.name}?`,
      body: gateway ? "For a gateway that is being replaced or set up again. Once the code is used, the old gateway stops working." : "The old key keeps working for a day, or until a few minutes after the new one is first used.",
      confirmLabel: gateway ? "Make a code" : "Make a new key",
    });
    if (!r.ok) return;
    const made = await run<{ token?: string; code?: string; codeExpiresAt?: number }>("/api/devices/renew", { id: d.id }, "");
    if (made?.code) setSecret({ label: "Sign-up code (shown once)", value: made.code, note: `Type it in on the gateway. It works once, until ${clock(made.codeExpiresAt!)}.` });
    if (made?.token) setSecret({ label: "New device key (shown once)", value: made.token, note: "Enter this key in the sensor's settings. It can't be shown again." });
  };
  const off = async () => {
    const r = await confirm({ title: `Turn off ${d.name}?`, body: gateway ? "It can't send anything any more, and its cameras stop counting. This can't be undone: set up a new one instead." : "Its key stops working immediately. The bathrooms it covered go back to using pass records.", confirmLabel: "Turn off device", tone: "danger" });
    if (r.ok) await run("/api/devices/revoke", { id: d.id }, `${d.name} turned off.`);
  };

  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        <Button variant="secondary" size="sm" icon={FlaskConical} onClick={setMode}>
          {d.mode === "test" ? "Go live" : "Test mode"}
        </Button>
        {d.mode === "test" && (
          <Button variant="secondary" size="sm" icon={ListTree} onClick={() => setLog(true)}>
            What it sent
          </Button>
        )}
        <Button variant="secondary" size="sm" icon={KeyRound} onClick={renew}>
          {gateway ? "New code" : "New key"}
        </Button>
        <Button variant="ghost" size="sm" onClick={off}>
          Turn off
        </Button>
      </div>
      {secret && <OneTimeSecret {...secret} />}
      {log && <TestLog device={d} onClose={() => setLog(false)} />}
    </>
  );
}

interface TestEvent {
  id: number;
  at: number;
  type: string;
  zoneId: string;
  data: Record<string, unknown>;
}

const describe = (e: TestEvent): string => {
  const n = (k: string) => Number(e.data[k] ?? 0);
  switch (e.type) {
    case "doorway.crossing":
      return e.data.direction === "entry" ? "Someone went in" : "Someone came out";
    case "area.occupancy":
      return `About ${n("occupancy")} ${n("occupancy") === 1 ? "person" : "people"} there (${e.data.reliability} reliability)`;
    case "flow.totals":
      return `${n("in")} in, ${n("out")} out`;
    case "camera.status":
      return `Camera: ${e.data.status}`;
    case "safety.signal":
      return `${String(e.data.kind).replace(/-/g, " ")}, ${Math.round(n("confidence") * 100)}% sure. A test: nobody was told.`;
    default:
      return e.type;
  }
};

function TestLog({ device, onClose }: { device: DeviceInfo; onClose: () => void }) {
  const [events, setEvents] = useState<TestEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { clock } = useSchoolTime();
  useEffect(() => {
    let live = true;
    const load = () =>
      api<{ events: TestEvent[] }>(`/api/devices/test-events?id=${encodeURIComponent(device.id)}`)
        .then((r) => live && (r.ok ? (setEvents(r.data.events), setError(null)) : setError(r.data.error ?? "Couldn't load.")))
        .catch(() => live && setError("Couldn't reach the RealPass server."));
    void load();
    const id = window.setInterval(load, 4000);
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [device.id]);
  return (
    <Modal title={`What ${device.name} sent`} description="The last 50 test messages. None of them counted anywhere. They are deleted after 7 days." onClose={onClose}>
      <FormError>{error}</FormError>
      {events && !events.length && <p className="text-sm text-ink-3">Nothing yet.</p>}
      {events && events.length > 0 && (
        <ul className="scroll-thin max-h-[50vh] divide-y divide-line overflow-y-auto text-[13px]">
          {events.map((e) => (
            <li key={e.id} className="flex gap-3 py-1.5">
              <span className="tabular w-20 shrink-0 text-ink-3">{clock(e.at)}</span>
              <span className="min-w-0 flex-1 text-ink">{describe(e)}</span>
              <span className="shrink-0 text-ink-3">{FACILITIES.find((f) => f.id === e.zoneId)?.name ?? ""}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/** The school's devices, asked for again every few seconds. */
export function useDevices(on: boolean) {
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const load = useCallback(async () => {
    if (!on || document.visibilityState === "hidden") return;
    try {
      const r = await api<{ devices: DeviceInfo[] }>("/api/devices");
      if (r.ok) setDevices(r.data.devices);
    } catch {
      /* the screen says so itself when the connection is lost */
    }
  }, [on]);
  useEffect(() => {
    void Promise.resolve().then(load);
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, [load]);
  return { devices, load };
}

/** Sensors at bathroom doors: they count in and out, and have no camera. */
export function DoorwayCounters({ devices, onDone }: { devices: DeviceInfo[]; onDone: () => void }) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<FacilityId[]>([]);
  const [test, setTest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { clock, ago } = useSchoolTime();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setKey(null);
    const r = await attempt<{ token: string }>("/api/devices", { name, facilityIds: picked, ...(test && { test: true }) });
    if (r.error !== undefined) setError(r.error);
    else {
      setKey(r.data.token);
      setName("");
      setPicked([]);
      onDone();
    }
    setBusy(false);
  };

  const active = devices.filter((d) => !d.revoked && d.kind === "counter");
  return (
    <Card title="Doorway counters" icon={Cable} subtitle="Sensors without a camera at bathroom doors. They only send in or out, and a time.">
      {active.length ? (
        <ul className="mb-4 divide-y divide-line">
          {active.map((d) => (
            <li key={d.id} className="py-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 min-w-0 truncate text-sm font-semibold text-ink">{d.name}</span>
                <DeviceStatus device={d} />
              </div>
              <div className="mb-2 mt-0.5 text-xs text-ink-3">
                {d.facilityIds.map((f) => FACILITIES.find((x) => x.id === f)?.name ?? "a bathroom that was removed").join(", ")} · {d.lastSeenAt ? `last report ${ago(d.lastSeenAt)}` : "has not reported yet"}
                {d.oldKeyUntil && ` · its old key works until ${clock(d.oldKeyUntil)}`}
              </div>
              <DeviceButtons device={d} onDone={onDone} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-4 text-sm text-ink-3">No devices connected. Without one, bathroom availability comes from pass records.</p>
      )}
      <form onSubmit={submit} className="grid gap-3 border-t border-line pt-4">
        <Field label="Device name">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 2nd floor east counter" required minLength={2} className="h-11 w-full" />
        </Field>
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-semibold text-ink">Bathroom entrances it covers</legend>
          <div className="space-y-3">
            {bathroomGroups().map((g) => (
              <div key={g.key} role="group" aria-label={g.label}>
                <GroupHeading>{g.label}</GroupHeading>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {g.ids.map(getFacility).map((f) => (
                    <label key={f.id} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-ink ring-1 ring-line">
                      <input type="checkbox" className="size-4" checked={picked.includes(f.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.id] : p.filter((x) => x !== f.id)))} />
                      {f.name}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        <Toggle label="Start in test mode" description="See what it sends before any screen or alert uses it." checked={test} onChange={setTest} />
        <FormError>{error}</FormError>
        <Button type="submit" icon={KeyRound} className="h-11" disabled={busy || !picked.length}>
          {busy ? "Creating…" : "Create device key"}
        </Button>
      </form>
      {key && <OneTimeSecret label="Device key (shown once)" value={key} note="Enter this key in the sensor's settings. RealPass only stores a fingerprint of it, so it can't be shown again." />}
    </Card>
  );
}
