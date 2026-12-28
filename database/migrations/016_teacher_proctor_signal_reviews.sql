-- Teacher decisions are stored separately from the automated signal.
ALTER TABLE public.exam_integrity_signals
  ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','confirmed','dismissed')),
  ADD COLUMN IF NOT EXISTS review_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS exam_integrity_signals_review_queue_idx
  ON public.exam_integrity_signals(institution_id, review_status, created_at DESC);

GRANT UPDATE (review_status, review_note, reviewed_by, reviewed_at)
  ON TABLE public.exam_integrity_signals TO examguard_app;
