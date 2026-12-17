-- Publish MJ Events content tables to Supabase Realtime.
-- This lets already-open public pages refresh immediately after Admin edits.
BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'mj_events'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mj_events;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'mj_event_media'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.mj_event_media;
  END IF;
END $$;

COMMIT;
