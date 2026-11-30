CREATE TABLE IF NOT EXISTS piece_inspections (
  record_id text PRIMARY KEY,
  user_id text NOT NULL,
  reporter_name text NOT NULL,
  inspection_type text NOT NULL CHECK (inspection_type IN ('First Piece','Last Piece')),
  machine_no text NOT NULL,
  part_code text NOT NULL,
  mold_no text,
  checked_at timestamptz NOT NULL,
  leader_name text NOT NULL,
  shift text NOT NULL,
  inspection_status text NOT NULL CHECK (inspection_status IN ('OK','NG')),
  image_file_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','uploading','complete')),
  upload_started_at timestamptz,
  upload_token text,
  notification_status text NOT NULL DEFAULT 'pending' CHECK (notification_status IN ('pending','sending','sent','failed')),
  notification_attempts integer NOT NULL DEFAULT 0,
  notification_sent_at timestamptz,
  notification_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS piece_inspections_checked_at_idx ON piece_inspections (checked_at DESC);
ALTER TABLE piece_inspections ADD COLUMN IF NOT EXISTS upload_started_at timestamptz;
ALTER TABLE piece_inspections ADD COLUMN IF NOT EXISTS upload_token text;
ALTER TABLE piece_inspections ADD COLUMN IF NOT EXISTS mold_no text;
