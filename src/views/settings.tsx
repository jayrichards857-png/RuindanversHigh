"use client";

import { Cctv, FlaskConical, GraduationCap, RotateCcw, ShieldCheck, SlidersHorizontal, Users } from "lucide-react";
import { useState } from "react";
import { PrivacySafeguards } from "@/components/facility";
import { DestinationIcon } from "@/components/passes";
import { Button, Card, FloorDot, NumberStepper, PageHeader, Segmented, Toggle } from "@/components/ui";
import { DEFAULT_CAPACITY, DESTINATIONS, FACILITIES, PERSONA, SCHOOL, getStudent, getTeacher } from "@/lib/school";
import { useDemo } from "@/state/demo";

function Row({ label, description, children }: { label: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-ink">{label}</div>
        {description && <div className="mt-0.5 text-[13px] text-ink-3">{description}</div>}
      </div>
      {children}
    </div>
  );
}

function DemoControls() {
  const { state, actions } = useDemo();
  const s = state.settings;
  const [confirming, setConfirming] = useState(false);
  return (
    <Card title="Demo controls" subtitle="These shape the simulation for every role." icon={FlaskConical}>
      <div className="divide-y divide-line">
        <Row label="Simulated teacher response" description="How long before a simulated teacher answers the student's request. Turn it off to approve manually.">
          <Segmented<string>
            label="Simulated teacher response"
            value={String(s.autoDecideSeconds)}
            onChange={(v) => actions.updateSettings({ autoDecideSeconds: Number(v) })}
            options={[
              { value: "0", label: "Off" },
              { value: "15", label: "15 s" },
              { value: "30", label: "30 s" },
              { value: "60", label: "60 s" },
            ]}
          />
        </Row>
        <Row label="Request expiry" description="Pending requests expire when nobody responds in time.">
          <NumberStepper
            label="Request expiry"
            value={s.pendingExpiryMinutes}
            min={1}
            max={15}
            suffix="min"
            onChange={(v) => actions.updateSettings({ pendingExpiryMinutes: v })}
          />
        </Row>
        <Toggle
          label="Background school activity"
          description="Other classes request, receive and return passes on their own."
          checked={s.backgroundActivity}
          onChange={(v) => actions.updateSettings({ backgroundActivity: v })}
        />
        <Toggle
          label="Simulated camera analytics feed"
          description="Generates anonymous entry and exit counts for the three bathrooms."
          checked={s.cameraFeedRunning}
          onChange={(v) => actions.updateSettings({ cameraFeedRunning: v })}
        />
        <Row label="Reset demo data" description="Restore all passes, activity and settings, and restart the school clock at 10:02 AM.">
          {confirming ? (
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                icon={RotateCcw}
                onClick={() => {
                  setConfirming(false);
                  actions.reset();
                }}
              >
                Confirm reset
              </Button>
            </div>
          ) : (
            <Button variant="secondary" icon={RotateCcw} onClick={() => setConfirming(true)}>
              Reset demo data
            </Button>
          )}
        </Row>
      </div>
    </Card>
  );
}

function ProfileCard() {
  const { state } = useDemo();
  let rows: [string, string][];
  let title = "Profile";
  if (state.role === "student") {
    const st = getStudent(PERSONA.studentId);
    const t = getTeacher(st.teacherId);
    title = "Student profile";
    rows = [
      ["Name", `${st.firstName} ${st.lastName}`],
      ["Grade", String(st.grade)],
      ["Current class", `${t.subject}, ${t.displayName}, ${t.room}`],
      ["School", SCHOOL.name],
    ];
  } else if (state.role === "teacher") {
    const t = getTeacher(PERSONA.teacherId);
    title = "Teacher profile";
    rows = [
      ["Name", `Mr. ${t.name}`],
      ["Subject", t.subject],
      ["Room", `${t.room} · floor ${t.floor}`],
      ["School", SCHOOL.name],
    ];
  } else {
    title = "Administrator profile";
    rows = [
      ["Name", PERSONA.admin.name],
      ["Title", PERSONA.admin.title],
      ["School", SCHOOL.name],
      ["Enrollment", SCHOOL.enrollment.toLocaleString()],
    ];
  }
  return (
    <Card title={title} icon={state.role === "admin" ? ShieldCheck : state.role === "teacher" ? Users : GraduationCap}>
      <dl className="divide-y divide-line text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 py-2.5">
            <dt className="text-ink-3">{k}</dt>
            <dd className="text-right font-medium text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-ink-3">Fictional demo persona. Switch roles from the top bar.</p>
    </Card>
  );
}

function StudentPrivacy() {
  return (
    <Card title="Your data in PassSmart" icon={ShieldCheck}>
      <ul className="space-y-3 text-[13px] text-ink-2">
        <li>
          <span className="font-semibold text-ink">Pass records</span> — destination, reason, request time, approval and return time.
          Your teacher and school administrators can see them.
        </li>
        <li>
          <span className="font-semibold text-ink">Facility analytics</span> — the bathroom availability you see comes from anonymous
          counts. They never identify you and are never linked to your passes.
        </li>
      </ul>
    </Card>
  );
}

function TeacherPolicy() {
  const { state, actions } = useDemo();
  return (
    <Card title="Classroom policy" subtitle="Applies to your class only" icon={SlidersHorizontal}>
      <div className="divide-y divide-line">
        <Row
          label="Students out at once"
          description="When this many students are out, the simulated teacher denies new requests and your dashboard flags the limit."
        >
          <NumberStepper
            label="Students out at once"
            value={state.settings.classPassLimit}
            min={1}
            max={6}
            onChange={(v) => actions.updateSettings({ classPassLimit: v })}
          />
        </Row>
      </div>
    </Card>
  );
}

function AdminPolicies() {
  const { state, actions } = useDemo();
  const s = state.settings;
  return (
    <>
      <Card title="Pass policies" subtitle="School-wide limits for each destination. Changes apply immediately to every role." icon={SlidersHorizontal}>
        <div className="overflow-x-auto scroll-thin">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-left text-xs text-ink-2">
              <tr>
                <th scope="col" className="pb-2 font-semibold">Destination</th>
                <th scope="col" className="pb-2 font-semibold">Time limit</th>
                <th scope="col" className="pb-2 font-semibold">Max passes at once</th>
              </tr>
            </thead>
            <tbody>
              {DESTINATIONS.map((d) => {
                const p = s.policies[d.id];
                return (
                  <tr key={d.id} className="border-t border-line">
                    <td className="py-2.5 pr-3">
                      <span className="flex items-center gap-2 font-medium text-ink">
                        <DestinationIcon id={d.id} className="size-4 text-ink-3" />
                        {d.name}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3">
                      <NumberStepper
                        label={`${d.name} time limit`}
                        value={p.timeLimitMin}
                        min={2}
                        max={45}
                        suffix="min"
                        onChange={(v) => actions.updatePolicy(d.id, { timeLimitMin: v })}
                      />
                    </td>
                    <td className="py-2.5">
                      <NumberStepper
                        label={`${d.name} max passes`}
                        value={p.maxConcurrent}
                        min={1}
                        max={20}
                        onChange={(v) => actions.updatePolicy(d.id, { maxConcurrent: v })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Facility analytics" subtitle="Capacity and congestion thresholds for the simulated bathroom monitors" icon={Cctv}>
        <div className="divide-y divide-line">
          {FACILITIES.map((f) => (
            <Row key={f.id} label={f.name} description={`Estimated safe occupancy · default ${DEFAULT_CAPACITY[f.id]}`}>
              <span className="flex items-center gap-3">
                <FloorDot floor={f.floor} />
                <NumberStepper
                  label={`${f.name} capacity`}
                  value={s.facilityCapacity[f.id]}
                  min={2}
                  max={16}
                  suffix="people"
                  onChange={(v) => actions.updateSettings({ facilityCapacity: { ...s.facilityCapacity, [f.id]: v } })}
                />
              </span>
            </Row>
          ))}
          <Row label="Busy threshold" description="Utilization at which a facility is marked busy.">
            <NumberStepper
              label="Busy threshold"
              value={s.busyThresholdPct}
              min={20}
              max={s.congestedThresholdPct - 5}
              step={5}
              suffix="%"
              onChange={(v) => actions.updateSettings({ busyThresholdPct: v })}
            />
          </Row>
          <Row label="Congested threshold" description="Utilization at which a facility is marked congested and an alert is raised.">
            <NumberStepper
              label="Congested threshold"
              value={s.congestedThresholdPct}
              min={s.busyThresholdPct + 5}
              max={100}
              step={5}
              suffix="%"
              onChange={(v) => actions.updateSettings({ congestedThresholdPct: v })}
            />
          </Row>
        </div>
      </Card>

      <Card title="Camera analytics privacy" subtitle="Built-in safeguards. These are part of the product design and cannot be turned off." icon={ShieldCheck}>
        <PrivacySafeguards columns={2} />
      </Card>
    </>
  );
}

export function SettingsView() {
  const { state } = useDemo();
  return (
    <>
      <PageHeader title="Settings" description="Profile, policies and demo controls. Every change updates the shared demo state immediately." />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          {state.role === "admin" && <AdminPolicies />}
          {state.role === "teacher" && <TeacherPolicy />}
          <DemoControls />
        </div>
        <div className="min-w-0 space-y-6">
          <ProfileCard />
          {state.role === "student" && <StudentPrivacy />}
        </div>
      </div>
    </>
  );
}
