-- Upkeep: remembering when jobs last ran, and removing what is no longer needed.

-- No school data. One row per job, so several servers don't all do the same
-- work, and so /api/health can tell when a job has stopped running.
CREATE TABLE job_runs (
  job         TEXT PRIMARY KEY,
  started_at  BIGINT NOT NULL,
  finished_at BIGINT,
  ok          BOOLEAN,
  note        TEXT
);
GRANT SELECT, INSERT, UPDATE ON job_runs TO realpass_app;

-- Invitations nobody used hold a name and an email. They go after 30 days.
GRANT DELETE ON invitations TO realpass_app;

-- Finding everything about one student (export and erase).
CREATE INDEX alerts_student ON alerts (school_id, (data_json ->> 'studentId'));
CREATE INDEX activity_student ON activity_events (school_id, (data_json ->> 'studentId'));
