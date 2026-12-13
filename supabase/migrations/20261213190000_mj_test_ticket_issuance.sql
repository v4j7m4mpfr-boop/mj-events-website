-- MJ Events: explicit test-only ticket issuance for QR / gate workflow verification.
-- This never records a payment. It is restricted to published events whose slug starts with test-event-.
BEGIN;

ALTER TABLE public.mj_tickets
  ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.mj_test_issue_tickets(
  p_booking_id uuid,
  p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_booking public.mj_bookings%ROWTYPE;
  v_event public.mj_events%ROWTYPE;
  v_item record;
  v_count integer := 0;
  v_tickets jsonb := '[]'::jsonb;
BEGIN
  IF p_booking_id IS NULL OR p_admin_user_id IS NULL THEN
    RAISE EXCEPTION 'booking_id and admin_user_id are required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_booking
  FROM public.mj_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_event
  FROM public.mj_events
  WHERE id = v_booking.event_id;

  IF NOT FOUND
     OR v_event.status <> 'published'
     OR v_event.slug NOT LIKE 'test-event-%' THEN
    RAISE EXCEPTION 'test issuance is allowed only for a published test event' USING ERRCODE = '42501';
  END IF;

  -- A test override must never disguise or replace a real payment submission.
  IF EXISTS (SELECT 1 FROM public.mj_payments WHERE booking_id = p_booking_id) THEN
    RAISE EXCEPTION 'this booking already has payment activity' USING ERRCODE = '23505';
  END IF;

  -- Idempotent retry: show the same test tickets without issuing additional admissions.
  IF v_booking.status = 'confirmed' THEN
    SELECT count(*), COALESCE(
      jsonb_agg(jsonb_build_object(
        'ticket_code', t.ticket_code,
        'qr_token', t.qr_token,
        'status', t.status,
        'is_test', t.is_test
      ) ORDER BY t.issued_at, t.ticket_code),
      '[]'::jsonb
    )
    INTO v_count, v_tickets
    FROM public.mj_tickets t
    JOIN public.mj_booking_items bi ON bi.id = t.booking_item_id
    WHERE bi.booking_id = p_booking_id
      AND t.is_test = true;

    IF v_count > 0 THEN
      RETURN jsonb_build_object(
        'booking_code', v_booking.booking_code,
        'issued_tickets', v_count,
        'tickets', v_tickets,
        'test_mode', true,
        'reused', true
      );
    END IF;
  END IF;

  IF v_booking.status <> 'pending_payment' THEN
    RAISE EXCEPTION 'booking must be pending payment before test issuance' USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.mj_booking_items WHERE booking_id = p_booking_id
  ) THEN
    RAISE EXCEPTION 'booking has no ticket items' USING ERRCODE = 'P0001';
  END IF;

  -- Convert the existing reservation into sold test inventory, under row locks.
  FOR v_item IN
    SELECT ticket_category_id, quantity
    FROM public.mj_booking_items
    WHERE booking_id = p_booking_id
    ORDER BY ticket_category_id
  LOOP
    UPDATE public.mj_ticket_categories
    SET quantity_reserved = quantity_reserved - v_item.quantity,
        quantity_sold = quantity_sold + v_item.quantity
    WHERE id = v_item.ticket_category_id
      AND quantity_reserved >= v_item.quantity;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'reserved inventory is inconsistent for category %', v_item.ticket_category_id;
    END IF;
  END LOOP;

  WITH inserted AS (
    INSERT INTO public.mj_tickets (booking_item_id, is_test)
    SELECT bi.id, true
    FROM public.mj_booking_items bi
    CROSS JOIN LATERAL generate_series(1, bi.quantity) AS admission_number
    WHERE bi.booking_id = p_booking_id
    RETURNING ticket_code, qr_token, status, is_test, issued_at
  )
  SELECT count(*), COALESCE(
    jsonb_agg(jsonb_build_object(
      'ticket_code', ticket_code,
      'qr_token', qr_token,
      'status', status,
      'is_test', is_test
    ) ORDER BY issued_at, ticket_code),
    '[]'::jsonb
  )
  INTO v_count, v_tickets
  FROM inserted;

  UPDATE public.mj_bookings
  SET status = 'confirmed'
  WHERE id = p_booking_id;

  INSERT INTO public.mj_admin_activity (
    actor_user_id, action, entity_type, entity_id, details
  ) VALUES (
    p_admin_user_id,
    'test_tickets_issued',
    'booking',
    p_booking_id::text,
    jsonb_build_object(
      'booking_code', v_booking.booking_code,
      'issued_tickets', v_count,
      'test_mode', true,
      'payment_record_created', false
    )
  );

  RETURN jsonb_build_object(
    'booking_code', v_booking.booking_code,
    'issued_tickets', v_count,
    'tickets', v_tickets,
    'test_mode', true,
    'reused', false
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.mj_test_issue_tickets(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_test_issue_tickets(uuid, uuid) TO service_role;

COMMIT;
