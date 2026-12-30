"use client";

import { ArrowRight, Check, CircleCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Card, cx } from "@/components/ui";
import { currentStudents, currentTeachers } from "@/lib/school";
import type { SetupMark, View } from "@/lib/types";
import { api, useDemo, useSession } from "@/state/demo";
import { openSection } from "@/state/prefill";

interface Person {
  isYou: boolean;
  joinedAt: number | null;
  twoStep: boolean;
}

/**
 * What a new school still has to do, in order, on the administrator's home.
 * Steps that can be worked out from the data tick themselves; the others are
 * ticked by the administrator. It goes away when everything is done.
 */
export function SetupList({ onNavigate }: { onNavigate: (v: View) => void }) {
  const session = useSession();
  const { state, actions } = useDemo();
  const real = session.mode === "server" && !session.demo;
  const marks = state.settings.setupDone ?? [];
  const show = real && !marks.includes("hidden");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [teachers, students] = [currentTeachers().length, currentStudents().length];

  useEffect(() => {
    if (!show) return;
    let live = true;
    api<{ members: Person[] }>("/api/members")
      .then((r) => live && r.ok && setPeople(r.data.members))
      .catch(() => {}); // the list just stays away; the rest of the page says when the connection is lost
    return () => {
      live = false;
    };
  }, [show, teachers, students]);

  if (!show || !people) return null;
  const mark = (m: SetupMark) => actions.updateSettings({ setupDone: [...marks, m] });
  const waiting = people.filter((p) => p.joinedAt === null).length;
  const steps: { title: string; text: string; done: boolean; go: () => void; mark?: SetupMark }[] = [
    { title: "Check your school's name and time zone", text: "Class periods and pass times use this time zone.", done: marks.includes("school"), mark: "school", go: () => (openSection("preferences", "school"), onNavigate("preferences")) },
    { title: "Check your bell schedule", text: "HallTempo starts with an example schedule. Change the times to yours.", done: marks.includes("schedule"), mark: "schedule", go: () => (openSection("preferences", "schedules"), onNavigate("preferences")) },
    { title: "Check the bathrooms and other places", text: "Rename them, say where they are, and switch off the ones your building doesn't have.", done: marks.includes("places"), mark: "places", go: () => (openSection("building", "destinations"), onNavigate("building")) },
    { title: "Check the pass rules", text: "Time limits for each place, and how many students may be out at once.", done: marks.includes("rules"), mark: "rules", go: () => (openSection("preferences", "rules"), onNavigate("preferences")) },
    { title: "Add your teachers", text: teachers ? `${teachers} added.` : "One at a time, or all at once from a spreadsheet.", done: teachers > 0, go: () => onNavigate("people") },
    { title: "Add your students", text: students ? `${students} added.` : "After the teachers, so each student can be linked to a homeroom.", done: students > 0, go: () => onNavigate("people") },
    { title: "Send sign-in links", text: waiting ? `${waiting} ${waiting === 1 ? "person has" : "people have"} been added but never signed in.` : "Everyone who was added has signed in.", done: teachers + students > 0 && waiting === 0, go: () => onNavigate("people") },
    ...(session.twoStepAvailable ? [{ title: "Protect your own account", text: "Turn on two-step sign-in. An administrator account can see every student.", done: people.some((p) => p.isYou && p.twoStep), go: () => (openSection("preferences", "account"), onNavigate("preferences")) }] : []),
  ];
  const left = steps.filter((s) => !s.done).length;
  if (!left) return null;

  return (
    <Card
      title="Set up your school"
      subtitle={`${steps.length - left} of ${steps.length} done`}
      icon={CircleCheck}
      className="mb-8"
      action={
        <Button variant="ghost" size="sm" onClick={() => mark("hidden")}>
          Hide this list
        </Button>
      }
    >
      <ol className="divide-y divide-line">
        {steps.map((s, i) => (
          <li key={s.title} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <span className={cx("grid size-7 shrink-0 place-items-center rounded-full text-[13px] font-semibold", s.done ? "bg-good-bg text-good-ink" : "bg-canvas text-ink-2")}>{s.done ? <Check className="size-4" aria-label="Done" /> : i + 1}</span>
            <div className="min-w-0 flex-1 basis-52">
              <p className={cx("text-sm font-semibold", s.done ? "text-ink-3" : "text-ink")}>{s.title}</p>
              <p className="text-[13px] text-ink-3">{s.text}</p>
            </div>
            {!s.done && s.mark && (
              <Button variant="ghost" size="sm" onClick={() => mark(s.mark!)} aria-label={`${s.title}: it's right`}>
                It&apos;s right
              </Button>
            )}
            <Button variant={s.done ? "ghost" : "secondary"} size="sm" icon={ArrowRight} onClick={s.go} aria-label={`Open: ${s.title}`}>
              Open
            </Button>
          </li>
        ))}
      </ol>
    </Card>
  );
}
