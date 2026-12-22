"use client";

import { Cctv, CircleCheck, EyeOff, History, Plus, Router as GatewayIcon, ShieldCheck, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { FormError, OneTimeSecret, attempt } from "@/components/account";
import { DeviceButtons, DeviceStatus, DoorwayCounters, useDevices, useSchoolTime } from "@/components/devices";
import { Field, Modal, Select, TextInput, useConfirm, useToast } from "@/components/overlay";
import { Badge, Button, Card, PageHeader, cx, type Tone } from "@/components/ui";
import { MODULES, MODULE_IDS, planProblems, type CameraPlan, type CameraRecord, type CameraZone, type GatewayPlan, type ModuleId, type ZonePlan } from "@/lib/cameras";
import type { CameraStatus, ModuleHealth } from "@/lib/edge-contract";
import { AREAS, FLOOR_LABEL } from "@/lib/school";
import type { CameraScreen, GatewayInfo } from "@/server/cameras";
import type { DeviceInfo } from "@/server/devices";
import { api, useSession } from "@/state/demo";

const CAMERA_STATUS: Record<CameraStatus, { label: string; tone: Tone }> = {
  online: { label: "Working", tone: "good" },
  offline: { label: "Not sending", tone: "crit" },
  degraded: { label: "Poor picture", tone: "warn" },
  obstructed: { label: "Blocked", tone: "warn" },
  moved: { label: "Turned away", tone: "warn" },
  dark: { label: "Too dark", tone: "warn" },
  frozen: { label: "Frozen picture", tone: "warn" },
};
const MODULE_STATUS: Record<ModuleHealth["status"], string> = { running: "running", stopped: "stopped", failed: "failed", "no-model": "no model that works", "too-slow": "too slow" };
const SOURCE: Record<CameraRecord["source"], string> = { onvif: "IP camera (ONVIF)", rtsp: "IP camera (RTSP)", dvr: "Analog camera on a recorder", encoder: "Analog camera on an encoder", synthetic: "Test picture, no camera" };

/**
 * Cameras in shared areas, and the sensors at bathroom doors. An administrator
 * decides here what each camera may be used for. There is no video here, and
 * there never is: the pictures stay on the gateway at the school.
 */
export function CamerasView() {
  const session = useSession();
  const real = session.mode === "server" && !session.demo;
  return (
    <>
      <PageHeader title="Cameras and sensors" description="Which cameras and doorway sensors RealPass uses, what for, and whether they work." />
      <Rules />
      {real ? (
        <Connected />
      ) : (
        <>
          <p role="note" className="mb-6 rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-ink">
            <strong>Demo school.</strong> Its hallway cameras and doorway sensors are simulated, so there is nothing to connect here. In a real school, this page is where cameras are set up.
          </p>
          <Uses />
        </>
      )}
    </>
  );
}

function Rules() {
  const items = [
    { icon: EyeOff, title: "No cameras at bathrooms", text: "Not inside, and not at the entrance. Bathrooms can only have a doorway sensor without a camera." },
    { icon: Cctv, title: "No video in RealPass", text: "A gateway at your school looks at the pictures and forgets them. RealPass only gets numbers. To watch video, use your own camera system." },
    { icon: ShieldCheck, title: "Nobody is recognized", text: "No faces, no names, nobody followed from camera to camera. Nothing is switched on until an administrator does it." },
  ];
  return (
    <ul className="mb-6 grid gap-3 md:grid-cols-3">
      {items.map((i) => (
        <li key={i.title} className="flex gap-3 rounded-2xl border border-line bg-white p-4">
          <i.icon className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
          <div>
            <div className="text-sm font-semibold text-ink">{i.title}</div>
            <p className="text-[13px] text-ink-2">{i.text}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Uses() {
  return (
    <Card title="What a camera can be used for" icon={Cctv}>
      <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
        {MODULE_IDS.map((m) => (
          <div key={m}>
            <dt className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-ink">
              {MODULES[m].name}
              {MODULES[m].testOnly && <Badge tone="warn">Test mode only</Badge>}
            </dt>
            <dd className="text-[13px] text-ink-2">
              {MODULES[m].what} {MODULES[m].testOnly}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Connected() {
  const { devices, load } = useDevices(true);
  const [screen, setScreen] = useState<CameraScreen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    if (document.visibilityState === "hidden") return;
    try {
      const r = await api<CameraScreen>("/api/cameras");
      if (r.ok) {
        setScreen(r.data);
        setError(null);
      } else setError(r.data.error ?? "Couldn't load the cameras.");
    } catch {
      setError("Couldn't reach the RealPass server.");
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(refresh);
    const id = window.setInterval(refresh, 5000);
    return () => window.clearInterval(id);
  }, [refresh]);
  const both = () => {
    void load();
    void refresh();
  };
  const gateways = devices.filter((d) => !d.revoked && d.kind === "gateway");

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-xl border border-crit/25 bg-crit-bg px-4 py-3 text-sm text-crit-ink">
          {error}
        </p>
      )}
      {gateways.map((d) => {
        const info = screen?.gateways.find((g) => g.id === d.id);
        return <Gateway key={d.id} device={d} info={info} onDone={both} />;
      })}
      <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
        <NewGateway first={!gateways.length} onDone={both} />
        <DoorwayCounters devices={devices} onDone={both} />
      </div>
      {screen && screen.flow.length > 0 && <Flow screen={screen} />}
      <Uses />
    </div>
  );
}

function NewGateway({ first, onDone }: { first: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ code: string; codeExpiresAt: number } | null>(null);
  const { clock } = useSchoolTime();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMade(null);
    const r = await attempt<{ code: string; codeExpiresAt: number }>("/api/devices", { kind: "gateway", name });
    if (r.error !== undefined) setError(r.error);
    else {
      setMade(r.data);
      setName("");
      onDone();
    }
    setBusy(false);
  };
  return (
    <Card title={first ? "Connect cameras" : "Add another gateway"} icon={GatewayIcon} subtitle="A gateway is a small computer at your school that looks at the camera pictures.">
      <ol className="mb-4 list-decimal space-y-1 pl-5 text-[13px] text-ink-2">
        <li>Get your school&apos;s approval, and a privacy review, for every camera you want to use.</li>
        <li>Install the RealPass gateway software on a computer in the camera network.</li>
        <li>Make a sign-up code here and type it in on the gateway.</li>
        <li>Add the cameras and draw the areas on the gateway&apos;s own setup page. Then choose here what each one is for.</li>
      </ol>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Field label="Name of the gateway" className="min-w-52 flex-1">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main building gateway" required minLength={2} maxLength={80} className="h-11" />
        </Field>
        <Button type="submit" icon={Plus} className="h-11" disabled={busy}>
          {busy ? "Making…" : "Make a sign-up code"}
        </Button>
      </form>
      <FormError>{error}</FormError>
      {made && <OneTimeSecret label="Sign-up code (shown once)" value={made.code} note={`Type it in on the gateway. It works once, until ${clock(made.codeExpiresAt)}. The gateway starts in test mode.`} />}
    </Card>
  );
}

const gb = (mb: number) => `${(mb / 1024).toFixed(mb > 10_240 ? 0 : 1)} GB`;

function Gateway({ device: d, info, onDone }: { device: DeviceInfo; info?: GatewayInfo; onDone: () => void }) {
  const { ago } = useSchoolTime();
  const h = d.health;
  const facts = [
    d.lastSeenAt ? `last heard ${ago(d.lastSeenAt)}` : null,
    h?.software,
    h?.hardware,
    h?.runtime && `runs on ${h.runtime}`,
    h?.throughputFps !== undefined && `${h.throughputFps.toFixed(1)} pictures a second`,
    h?.load?.cpuPct !== undefined && `processor ${Math.round(h.load.cpuPct)}%`,
    h?.load?.gpuPct !== undefined && `graphics ${Math.round(h.load.gpuPct)}%`,
    h?.load?.tempC !== undefined && `${Math.round(h.load.tempC)} °C`,
    h?.load?.diskFreeMb !== undefined && `${gb(h.load.diskFreeMb)} free`,
    h && h.queue.depth > 0 && `${h.queue.depth} messages waiting`,
  ].filter(Boolean);
  const models = info?.ability?.models ?? [];
  return (
    <section aria-label={d.name} className="rounded-2xl border border-line bg-white">
      <div className="border-b border-line p-4 sm:p-5">
        <div className="mb-1 flex flex-wrap items-center gap-1.5">
          <GatewayIcon className="size-5 text-ink-3" aria-hidden />
          <h2 className="mr-1 font-display text-lg font-semibold text-ink">{d.name}</h2>
          <DeviceStatus device={d} />
        </div>
        <p className="mb-3 text-[13px] text-ink-3">{facts.join(" · ") || "Hasn't connected yet."}</p>
        {h?.clockSkewMs !== undefined && Math.abs(h.clockSkewMs) > 30_000 && (
          <p className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-[13px] text-warn-ink">Its clock is {Math.round(Math.abs(h.clockSkewMs) / 1000)} seconds {h.clockSkewMs > 0 ? "ahead" : "behind"}. Set the time on the gateway automatically (NTP), or what it sends will be refused.</p>
        )}
        {info?.ability && !models.some((m) => m.ready) && (
          <p className="mb-3 rounded-lg bg-warn-bg px-3 py-2 text-[13px] text-warn-ink">
            It has no model that finds people{models[0]?.problem ? ` (${models[0].problem})` : ""}. Only camera health and blocked or moved cameras can be used until one is installed.
          </p>
        )}
        <DeviceButtons device={d} onDone={onDone} />
      </div>
      {!info ? null : info.cameras.length ? <Setup key={info.version} device={d} info={info} onDone={onDone} /> : <p className="p-5 text-sm text-ink-3">No cameras yet. Add them on the gateway&apos;s setup page.</p>}
    </section>
  );
}

const emptyCamera = (id: string): CameraPlan => ({ cameraId: id, modules: [], zones: [] });

/** Uses that need nobody to look at the picture first are few: health only. Everything else waits for the view to be confirmed. */
function Setup({ device: d, info, onDone }: { device: DeviceInfo; info: GatewayInfo; onDone: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { ago } = useSchoolTime();
  const [draft, setDraft] = useState<GatewayPlan>(info.plan);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [versions, setVersions] = useState(false);
  // An empty line for a camera is not a use.
  const plan = useMemo<GatewayPlan>(() => ({ cameras: draft.cameras.map((c) => ({ ...c, zones: c.zones.filter((z) => z.modules.length) })).filter((c) => c.modules.length || c.zones.length) }), [draft]);
  const changed = JSON.stringify(plan) !== JSON.stringify(info.plan);
  const problems = planProblems(plan, info.cameras, info.ability, AREAS, d.mode === "test" ? "test" : "live");
  const applied = info.applied === info.version;

  const change = (id: string, fn: (c: CameraPlan) => CameraPlan) => setDraft((p) => ({ cameras: p.cameras.some((c) => c.cameraId === id) ? p.cameras.map((c) => (c.cameraId === id ? fn(c) : c)) : [...p.cameras, fn(emptyCamera(id))] }));

  const save = async () => {
    setBusy(true);
    setError(null);
    const r = await attempt<{ version: number }>("/api/cameras", { op: "save", deviceId: d.id, plan, ...(note.trim() && { note: note.trim() }) });
    setBusy(false);
    if (r.error !== undefined) return setError(r.error);
    toast(`Saved as version ${r.data.version}. The gateway picks it up within a minute.`, "good");
    onDone();
  };

  return (
    <div className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-ink-3">
          {info.version ? (
            <>
              Version {info.version}
              {applied ? " · in use on the gateway" : " · not yet picked up by the gateway"}
            </>
          ) : (
            "Nothing is switched on yet."
          )}
        </p>
        {info.versions.length > 0 && (
          <Button variant="ghost" size="sm" icon={History} onClick={() => setVersions(true)}>
            Earlier versions
          </Button>
        )}
      </div>
      <ul className="space-y-3">
        {info.cameras.map((c) => (
          <Camera key={c.id} camera={c} health={d.health} mode={d.mode === "test" ? "test" : "live"} plan={draft.cameras.find((x) => x.cameraId === c.id) ?? emptyCamera(c.id)} onChange={(fn) => change(c.id, fn)} onDone={onDone} />
        ))}
      </ul>
      {changed && (
        <div className="sticky bottom-16 mt-4 rounded-2xl border border-brand-300 bg-brand-50 p-4 md:bottom-3">
          {problems.length > 0 && (
            <ul className="mb-3 space-y-1 text-[13px] text-crit-ink" aria-label="What still has to change">
              {problems.map((p) => (
                <li key={p} className="flex gap-1.5">
                  <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  {p}
                </li>
              ))}
            </ul>
          )}
          <FormError>{error}</FormError>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="What did you change? (optional)" className="min-w-52 flex-1">
              <TextInput value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <Button variant="secondary" onClick={() => (setDraft(info.plan), setError(null))}>
              Undo
            </Button>
            <Button disabled={busy || problems.length > 0} onClick={save}>
              {busy ? "Saving…" : "Save and switch on"}
            </Button>
          </div>
        </div>
      )}
      {versions && (
        <Modal title={`${d.name}: earlier versions`} description="Going back saves the old setup as a new version, after the same checks." onClose={() => setVersions(false)}>
          <ul className="scroll-thin max-h-[50vh] divide-y divide-line overflow-y-auto">
            {info.versions.map((v) => (
              <li key={v.version} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink">
                    Version {v.version} {v.version === info.version && <Badge tone="brand">Now</Badge>}
                  </div>
                  <div className="text-xs text-ink-3">
                    {v.by}, {ago(v.at)} · {v.cameras} {v.cameras === 1 ? "camera" : "cameras"}
                    {v.note && ` · ${v.note}`}
                  </div>
                </div>
                {v.version !== info.version && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      if (!(await confirm({ title: `Go back to version ${v.version}?`, body: "The gateway switches within a minute.", confirmLabel: "Go back" })).ok) return;
                      const r = await attempt<{ version: number }>("/api/cameras", { op: "go-back", deviceId: d.id, version: v.version });
                      if (r.error !== undefined) return toast(r.error, "warn");
                      toast(`Back to version ${v.version}, saved as version ${r.data.version}.`, "good");
                      setVersions(false);
                      onDone();
                    }}
                  >
                    Go back to this
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}

/** What was drawn on the gateway, without the picture it was drawn on. */
function Shape({ zone }: { zone: CameraZone }) {
  const at = zone.points.map(([x, y]) => `${(x * 96).toFixed(1)},${(y * 54).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 96 54" className="h-[54px] w-24 shrink-0 rounded-md bg-canvas ring-1 ring-line" role="img" aria-label={`${zone.name}: ${zone.shape === "line" ? "a line" : "an area"} drawn on the camera's picture. The picture itself is not here.`}>
      {zone.shape === "line" ? <polyline points={at} fill="none" stroke="var(--color-brand-600)" strokeWidth="2.5" strokeLinecap="round" /> : <polygon points={at} fill="var(--color-brand-100)" stroke="var(--color-brand-600)" strokeWidth="1.5" />}
      {zone.runOn === "camera" && (
        <text x="48" y="30" textAnchor="middle" fontSize="8" fill="var(--color-ink-3)">
          in the camera
        </text>
      )}
    </svg>
  );
}

function Camera({ camera: c, plan, health, mode, onChange, onDone }: { camera: CameraRecord; plan: CameraPlan; health: DeviceInfo["health"]; mode: "live" | "test"; onChange: (fn: (c: CameraPlan) => CameraPlan) => void; onDone: () => void }) {
  const { ago } = useSchoolTime();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const h = health?.cameras.find((x) => x.id === c.id);
  const d = c.details;
  const facts = [SOURCE[c.source], [d.manufacturer, d.model].filter(Boolean).join(" "), d.firmware && `firmware ${d.firmware}`, d.width && d.height && `${d.width} × ${d.height}`, d.codec, h?.fps !== undefined && `${h.fps.toFixed(0)} pictures a second`, h?.latencyMs !== undefined && `${(h.latencyMs / 1000).toFixed(1)} s behind`].filter(Boolean);
  const toggle = (m: ModuleId) => onChange((p) => ({ ...p, modules: p.modules.includes(m) ? p.modules.filter((x) => x !== m) : [...p.modules, m] }));
  const setZone = (id: string, fn: (z: ZonePlan) => ZonePlan) => onChange((p) => ({ ...p, zones: p.zones.some((z) => z.zoneId === id) ? p.zones.map((z) => (z.zoneId === id ? fn(z) : z)) : [...p.zones, fn({ zoneId: id, areaId: "", modules: [] })] }));
  const answer = async (ok: boolean) => {
    const r = await attempt("/api/cameras", { op: "confirm-view", cameraId: c.id, nothingPrivateInView: ok });
    if (r.error !== undefined) toast(r.error, "warn");
    setAsking(false);
    onDone();
  };

  return (
    <li className="rounded-xl border border-line p-3 sm:p-4" aria-label={c.name}>
      <div className="flex flex-wrap items-center gap-1.5">
        <h3 className="mr-1 text-[15px] font-semibold text-ink">{c.name}</h3>
        {c.statusAt || h ? <Badge tone={CAMERA_STATUS[c.status].tone}>{CAMERA_STATUS[c.status].label}</Badge> : <Badge tone="muted">Not used yet</Badge>}
      </div>
      <p className="mt-0.5 text-xs text-ink-3">{facts.join(" · ")}</p>
      {d.analytics && d.analytics.length > 0 && <p className="mt-0.5 text-xs text-ink-3">The camera says it can do by itself: {d.analytics.join(", ")}. RealPass doesn&apos;t switch that on.</p>}

      <div className={cx("mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-[13px]", c.viewOk ? "bg-canvas text-ink-2" : "bg-warn-bg text-ink")}>
        {c.viewOk ? (
          <span className="flex items-start gap-1.5">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-good-ink" aria-hidden />
            {c.viewOk.by} looked {ago(c.viewOk.at)}: no bathroom, bathroom entrance or changing area is in view.
          </span>
        ) : (
          <span>Before it can be used, someone has to look at what this camera shows.</span>
        )}
        {c.viewOk ? (
          <Button size="sm" variant="ghost" onClick={() => void answer(false)}>
            Take back and stop
          </Button>
        ) : (
          <Button size="sm" onClick={() => setAsking(true)}>
            Confirm the view
          </Button>
        )}
      </div>

      <fieldset disabled={!c.viewOk} className={cx("mt-3", !c.viewOk && "opacity-60")}>
        <legend className="sr-only">Uses of {c.name}</legend>
        <div className="flex flex-wrap gap-2">
          {MODULE_IDS.filter((m) => MODULES[m].needs === "camera").map((m) => (
            <Use key={m} module={m} on={plan.modules.includes(m)} onToggle={() => toggle(m)} />
          ))}
        </div>
        {c.zones.length ? (
          <ul className="mt-3 space-y-2">
            {c.zones.map((z) => {
              const zp = plan.zones.find((x) => x.zoneId === z.id) ?? { zoneId: z.id, areaId: "", modules: [] };
              const running = health?.modules.filter((m) => m.zoneId === z.id && zp.modules.includes(m.module as ModuleId)) ?? [];
              return (
                <li key={z.id} className="flex flex-wrap gap-3 rounded-lg bg-canvas/60 p-3">
                  <Shape zone={z} />
                  <div className="min-w-0 flex-1 basis-64">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{z.name}</span>
                      <Select aria-label={`Area shown by ${z.name}`} value={zp.areaId} onChange={(e) => setZone(z.id, (x) => ({ ...x, areaId: e.target.value }))} className="h-9 w-auto max-w-full">
                        <option value="">Which area is this?</option>
                        {AREAS.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name} ({FLOOR_LABEL[a.floor]})
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {MODULE_IDS.filter((m) => MODULES[m].needs === z.shape && (mode === "test" || !MODULES[m].testOnly || zp.modules.includes(m))).map((m) => (
                        <Use key={m} module={m} on={zp.modules.includes(m)} onToggle={() => setZone(z.id, (x) => ({ ...x, modules: x.modules.includes(m) ? x.modules.filter((y) => y !== m) : [...x.modules, m] }))} />
                      ))}
                    </div>
                    {zp.modules.length > 0 && z.runOn === "gateway" && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-ink-2">
                        <label className="flex items-center gap-2">
                          Pictures looked at
                          <select className="h-8 rounded-md border border-line bg-white px-1.5" value={zp.fps ?? ""} onChange={(e) => setZone(z.id, (x) => ({ ...x, fps: e.target.value ? Number(e.target.value) : undefined }))}>
                            <option value="">Usual</option>
                            {[1, 2, 5, 10, 15].map((n) => (
                              <option key={n} value={n}>
                                {n} a second
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="flex items-center gap-2">
                          Count someone when
                          <select className="h-8 rounded-md border border-line bg-white px-1.5" value={zp.minConfidence ?? ""} onChange={(e) => setZone(z.id, (x) => ({ ...x, minConfidence: e.target.value ? Number(e.target.value) : undefined }))}>
                            <option value="">Usual</option>
                            {[0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((n) => (
                              <option key={n} value={n}>
                                {n * 100}% sure
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                    {running.length > 0 && (
                      <p className="mt-1.5 text-xs text-ink-3">
                        {running.map((m) => `${MODULES[m.module as ModuleId]?.name ?? m.module}: ${MODULE_STATUS[m.status]}${m.inferenceMs !== undefined ? ` (${Math.round(m.inferenceMs)} ms${m.model ? `, ${m.model} ${m.modelVersion ?? ""}` : ""})` : ""}`).join(" · ")}
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-[13px] text-ink-3">To count people, draw an area or a line on the gateway&apos;s setup page first.</p>
        )}
      </fieldset>
      {asking && (
        <Modal title={`What does ${c.name} show?`} onClose={() => setAsking(false)} size="sm" role="alertdialog">
          <p className="text-sm text-ink-2">Look at this camera&apos;s picture now, in your school&apos;s own camera system or on the gateway&apos;s setup page. RealPass can&apos;t show it.</p>
          <p className="mt-2 text-sm text-ink-2">
            <strong className="text-ink">If any part of a bathroom, a bathroom entrance or a changing area is in view, it can&apos;t be used.</strong> Turn the camera first. Your name is saved with your answer.
          </p>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button onClick={() => void answer(true)}>I looked. None of these is in view.</Button>
          </div>
        </Modal>
      )}
    </li>
  );
}

function Use({ module: m, on, onToggle }: { module: ModuleId; on: boolean; onToggle: () => void }) {
  return (
    <label title={MODULES[m].what} className={cx("inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-2.5 text-[13px] font-medium", on ? "border-brand-600 bg-brand-50 text-brand-700" : "border-line bg-white text-ink-2")}>
      <input type="checkbox" className="size-4" checked={on} onChange={onToggle} />
      {MODULES[m].name}
      {MODULES[m].testOnly && <span className="text-[11px] text-warn-ink">test only</span>}
    </label>
  );
}

/** People crossing each line, in and out. Numbers only, per 15 minutes. */
function Flow({ screen }: { screen: CameraScreen }) {
  const [now] = useState(() => Date.now());
  const zones = screen.gateways.flatMap((g) => g.cameras.flatMap((c) => c.zones.map((z) => ({ id: z.id, name: z.name, camera: c.name, area: AREAS.find((a) => a.id === g.plan.cameras.flatMap((x) => x.zones).find((x) => x.zoneId === z.id)?.areaId)?.name }))));
  const rows = zones
    .map((z) => {
      const mine = screen.flow.filter((f) => f.zoneId === z.id);
      const sum = (from: number, k: "in" | "out") => mine.filter((f) => f.at >= from).reduce((a, f) => a + f[k], 0);
      return { ...z, any: mine.length > 0, hourIn: sum(now - 3_600_000, "in"), hourOut: sum(now - 3_600_000, "out"), dayIn: sum(0, "in"), dayOut: sum(0, "out") };
    })
    .filter((r) => r.any);
  if (!rows.length) return null;
  return (
    <Card title="Movement" subtitle="How many people crossed each line. Nobody is followed or recognized.">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-[13px]">
          <thead className="text-left text-xs text-ink-3">
            <tr>
              <th scope="col" className="py-2 font-medium">Line</th>
              <th scope="col" className="py-2 text-right font-medium">In, last hour</th>
              <th scope="col" className="py-2 text-right font-medium">Out, last hour</th>
              <th scope="col" className="py-2 text-right font-medium">In, 24 hours</th>
              <th scope="col" className="py-2 text-right font-medium">Out, 24 hours</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <th scope="row" className="py-2 text-left font-medium text-ink">
                  {r.area ?? r.name}
                  <span className="block text-xs font-normal text-ink-3">
                    {r.camera}, {r.name}
                  </span>
                </th>
                {[r.hourIn, r.hourOut, r.dayIn, r.dayOut].map((n, i) => (
                  <td key={i} className="tabular py-2 text-right text-ink">
                    {n}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
