-- ============================================================
-- Finance attachments: invoices, receipts and slips on finance entries
--
-- Storage: private bucket "finance-documents" (PDF, JPEG, PNG, WebP; 10 MB).
--   Path convention: {user_id}/{finance_record_id}/{file}
--   Each farmer can only upload, read and delete files in their own folder.
--   (The existing "Admins manage all photos" storage policy also gives
--   full 'admin' accounts access to every bucket, including this one.)
-- Table: public.finance_attachments links files to finance_records.
--   Deleting a finance record deletes its attachment rows (cascade); the
--   app removes the stored files first.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'finance-documents', 'finance-documents', false, 10485760,
  ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Users upload own finance documents" ON storage.objects;
CREATE POLICY "Users upload own finance documents" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'finance-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users view own finance documents" ON storage.objects;
CREATE POLICY "Users view own finance documents" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'finance-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users delete own finance documents" ON storage.objects;
CREATE POLICY "Users delete own finance documents" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'finance-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- ── Attachment metadata ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.finance_attachments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  finance_record_id uuid NOT NULL REFERENCES public.finance_records(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  file_size integer NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT finance_attachments_pkey PRIMARY KEY (id),
  CONSTRAINT finance_attachments_path_key UNIQUE (storage_path)
);

COMMENT ON TABLE public.finance_attachments IS 'Invoices / receipts attached to finance records. Files live in the private finance-documents bucket.';

CREATE INDEX IF NOT EXISTS idx_finance_attachments_user ON public.finance_attachments USING btree (user_id);
CREATE INDEX IF NOT EXISTS idx_finance_attachments_record ON public.finance_attachments USING btree (finance_record_id);

ALTER TABLE public.finance_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own finance attachments" ON public.finance_attachments;
CREATE POLICY "Users can view own finance attachments"
  ON public.finance_attachments FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- The finance record must belong to the caller, and the file must be in
-- the caller's own storage folder.
DROP POLICY IF EXISTS "Users can insert own finance attachments" ON public.finance_attachments;
CREATE POLICY "Users can insert own finance attachments"
  ON public.finance_attachments FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND split_part(storage_path, '/', 1) = auth.uid()::text
    AND EXISTS (SELECT 1 FROM public.finance_records r WHERE r.id = finance_record_id AND r.user_id = auth.uid())
  );

DROP POLICY IF EXISTS "Users can delete own finance attachments" ON public.finance_attachments;
CREATE POLICY "Users can delete own finance attachments"
  ON public.finance_attachments FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
