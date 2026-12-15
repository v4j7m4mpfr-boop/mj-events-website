-- MJ Events Media Library
-- Additive only: preserves existing events, ticketing tables, bookings and payment workflows.
BEGIN;

ALTER TABLE public.mj_events
  ADD COLUMN IF NOT EXISTS event_type text,
  ADD COLUMN IF NOT EXISTS date_label text;

CREATE TABLE IF NOT EXISTS public.mj_event_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.mj_events(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('image', 'video')),
  storage_path text,
  external_url text,
  alt_text text NOT NULL DEFAULT '',
  caption text,
  is_published boolean NOT NULL DEFAULT false,
  is_cover boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mj_event_media_one_source CHECK (
    (storage_path IS NOT NULL AND external_url IS NULL) OR
    (storage_path IS NULL AND external_url IS NOT NULL)
  ),
  CONSTRAINT mj_event_media_cover_is_image CHECK (NOT is_cover OR media_type = 'image')
);

CREATE UNIQUE INDEX IF NOT EXISTS mj_event_media_one_cover_per_event
  ON public.mj_event_media(event_id) WHERE is_cover;

CREATE UNIQUE INDEX IF NOT EXISTS mj_event_media_external_asset_unique
  ON public.mj_event_media(event_id, external_url) WHERE external_url IS NOT NULL;

CREATE INDEX IF NOT EXISTS mj_event_media_event_sort_idx
  ON public.mj_event_media(event_id, sort_order, created_at);

ALTER TABLE public.mj_event_media ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mj public read published event media" ON public.mj_event_media;
CREATE POLICY "mj public read published event media"
  ON public.mj_event_media FOR SELECT TO anon, authenticated
  USING (
    is_published = true
    AND EXISTS (
      SELECT 1 FROM public.mj_events e
      WHERE e.id = mj_event_media.event_id
        AND e.status IN ('published', 'completed')
    )
  );

DROP POLICY IF EXISTS "mj admins manage event media" ON public.mj_event_media;
CREATE POLICY "mj admins manage event media"
  ON public.mj_event_media FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

GRANT SELECT ON public.mj_event_media TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.mj_event_media TO authenticated;
GRANT ALL ON public.mj_event_media TO service_role;

-- Event archive pages are public for both upcoming (published) and completed work.
DROP POLICY IF EXISTS "mj public read published events" ON public.mj_events;
CREATE POLICY "mj public read published events"
  ON public.mj_events FOR SELECT TO anon, authenticated
  USING (status IN ('published', 'completed'));

-- New public bucket for event photos and short videos. Existing 'media' and
-- 'mj-payment-proofs' buckets are intentionally left untouched.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'mj-event-media',
  'mj-event-media',
  true,
  52428800,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif',
    'video/mp4', 'video/webm'
  ]
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  public = true,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "mj admins read event media objects" ON storage.objects;
CREATE POLICY "mj admins read event media objects"
  ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'mj-event-media' AND public.is_admin());

DROP POLICY IF EXISTS "mj admins upload event media objects" ON storage.objects;
CREATE POLICY "mj admins upload event media objects"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'mj-event-media' AND public.is_admin());

DROP POLICY IF EXISTS "mj admins update event media objects" ON storage.objects;
CREATE POLICY "mj admins update event media objects"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'mj-event-media' AND public.is_admin())
  WITH CHECK (bucket_id = 'mj-event-media' AND public.is_admin());

DROP POLICY IF EXISTS "mj admins delete event media objects" ON storage.objects;
CREATE POLICY "mj admins delete event media objects"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'mj-event-media' AND public.is_admin());

-- Import the seven event stories that are currently hard-coded in index.html/app.js.
-- The year is preserved as date_label. The stored January 1 timestamp is a
-- sorting/required-field placeholder only; replace it with the exact event date
-- in Admin whenever that date is known.
INSERT INTO public.mj_events
  (slug, title, artist_name, description, venue_name, city, starts_at, timezone, status, event_type, date_label)
VALUES
  ('hamaki-2021', 'Mohamed Hamaki', 'Mohamed Hamaki',
   'A large-scale live concert bringing thousands together for a night of music, production and shared energy.',
   'Golden Jewel Beach & Hotel', 'Alexandria, Egypt', '2021-01-01 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE CONCERT', '2021'),
  ('tamer-ashour-2022', 'Tamer Ashour', 'Tamer Ashour',
   'A live experience shaped by a powerful performance, an engaged audience and a full concert atmosphere.',
   'Golden Jewel Beach & Hotel', 'Alexandria, Egypt', '2022-01-01 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE CONCERT', '2022'),
  ('ramy-reda-2023', 'Ramy Gamal & Reda El Bahrawy', 'Ramy Gamal & Reda El Bahrawy',
   'A major concert experience featuring two artists and a crowd of thousands.',
   'Golden Jewel Beach & Hotel', 'Alexandria, Egypt', '2023-01-01 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE CONCERT', '2023'),
  ('zaza-shehab-2024', 'Ziad Zaza × Shehab × LEG-CY', 'Ziad Zaza × Shehab El Sayed × LEG-CY',
   'A high-energy live show bringing a new generation of artists to one stage in Alexandria.',
   'Antoniadis Gardens', 'Alexandria, Egypt', '2024-01-01 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE SHOW', '2024'),
  ('tamer-ashour-2024', 'Tamer Ashour — Alexandria', 'Tamer Ashour',
   'A large outdoor concert experience at one of Alexandria''s landmark venues.',
   'Antoniadis Gardens', 'Alexandria, Egypt', '2024-01-02 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE CONCERT', '2024'),
  ('ramy-gamal-2025', 'Ramy Gamal', 'Ramy Gamal',
   'A 2025 live concert produced for thousands of music fans in Alexandria.',
   'Antoniadis Gardens', 'Alexandria, Egypt', '2025-01-01 12:00:00+02', 'Africa/Cairo', 'completed', 'LIVE CONCERT', '2025'),
  ('first-mass-iftar-2025', 'First Mass Iftar', 'First Mass Iftar',
   'A landmark mass gathering in Alexandria, bringing thousands together for an unforgettable Ramadan experience, in the presence of the Governor of Alexandria.',
   'Antoniadis Gardens', 'Alexandria, Egypt', '2025-01-02 12:00:00+02', 'Africa/Cairo', 'completed', 'MASS GATHERING', '2025')
ON CONFLICT (slug) DO UPDATE SET
  artist_name = COALESCE(public.mj_events.artist_name, EXCLUDED.artist_name),
  description = COALESCE(public.mj_events.description, EXCLUDED.description),
  venue_name = COALESCE(public.mj_events.venue_name, EXCLUDED.venue_name),
  city = COALESCE(public.mj_events.city, EXCLUDED.city),
  event_type = COALESCE(public.mj_events.event_type, EXCLUDED.event_type),
  date_label = COALESCE(public.mj_events.date_label, EXCLUDED.date_label);

-- Preserve the current homepage galleries as managed media records. These
-- point to the existing deployed site assets until replaced with uploaded files.
WITH legacy(slug, file_name, sort_order, is_cover) AS (
  VALUES
    ('hamaki-2021', 'hamaki-21 -2.jpg', 0, true),
    ('hamaki-2021', 'hamaki-21 3.jpg', 1, false),
    ('hamaki-2021', 'hamaki-21 4.jpg', 2, false),
    ('hamaki-2021', 'hamaki-21..jpg', 3, false),
    ('hamaki-2021', 'hamaki-21.jpg', 4, false),
    ('tamer-ashour-2022', 'tamerashour-22 1.jpg', 0, true),
    ('tamer-ashour-2022', 'tamerashour-22 2.jpg', 1, false),
    ('tamer-ashour-2022', 'tamerashour-22 3.jpg', 2, false),
    ('tamer-ashour-2022', 'tamerashour-22 4.jpg', 3, false),
    ('tamer-ashour-2022', 'tamerashour-22 5.jpg', 4, false),
    ('tamer-ashour-2022', 'tamerashour-22 7.jpg', 5, false),
    ('ramy-reda-2023', 'redaxramygamal-23 2.jpg', 0, true),
    ('ramy-reda-2023', 'reda-23 1.jpg', 1, false),
    ('ramy-reda-2023', 'reda-23  3.jpg', 2, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy.jpg', 0, true),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 2.jpg', 1, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 3.jpg', 2, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 4.jpg', 3, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 5.jpg', 4, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 6.jpg', 5, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 7.jpg', 6, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 8.jpg', 7, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 9.jpg', 8, false),
    ('zaza-shehab-2024', 'zaza x shehab x legecy 10.jpg', 9, false),
    ('tamer-ashour-2024', 'tamerashour-24 1.jpg', 0, true),
    ('tamer-ashour-2024', 'tamerashour-24 2.jpg', 1, false),
    ('tamer-ashour-2024', 'tamerashour-24 3.jpg', 2, false),
    ('tamer-ashour-2024', 'tamerashour-24 4.jpg', 3, false),
    ('tamer-ashour-2024', 'tamerashour-24 5.jpg', 4, false),
    ('ramy-gamal-2025', 'ramygamal x felo -25.jpg', 0, true),
    ('first-mass-iftar-2025', 'iftar-2025-01.jpg', 0, true),
    ('first-mass-iftar-2025', 'iftar-2025-02.jpg', 1, false),
    ('first-mass-iftar-2025', 'iftar-2025-03.jpg', 2, false)
)
INSERT INTO public.mj_event_media
  (event_id, media_type, external_url, alt_text, caption, is_published, is_cover, sort_order)
SELECT
  e.id,
  'image',
  'https://mj-events-website.pages.dev/public/images/' || replace(legacy.file_name, ' ', '%20'),
  e.title || ' event photo',
  e.title || ' — ' || e.date_label,
  true,
  legacy.is_cover,
  legacy.sort_order
FROM legacy
JOIN public.mj_events e ON e.slug = legacy.slug
ON CONFLICT (event_id, external_url) WHERE external_url IS NOT NULL DO NOTHING;

COMMIT;
