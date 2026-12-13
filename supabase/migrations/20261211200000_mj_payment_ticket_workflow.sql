-- MJ Events: payment submission, admin review, ticket issuance, and QR check-in.
-- Additive migration. Does not modify Senioro tables or existing Senioro functions.
-- Customer-facing calls must go through trusted Edge Functions using service_role.
-- The Edge Functions MUST authenticate admins with the user's JWT + AAL2 before
-- calling mj_review_payment or mj_checkin_ticket with an admin user ID.

BEGIN;

-- One payment submission per booking. A rejected booking must be rebooked;
-- this keeps the first release's payment history and ticket issuance unambiguous.
ALTER TABLE public.mj_payments
    ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS mj_payments_idempotency_key_uq
    ON public.mj_payments (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS mj_payments_one_per_booking_uq
    ON public.mj_payments (booking_id);

-- Submit payment details after a trusted Edge Function has uploaded the proof
-- into the private mj-payment-proofs bucket using the service_role key.
CREATE OR REPLACE FUNCTION public.mj_submit_payment(
    p_booking_id uuid,
    p_payment_method_code text,
    p_amount numeric,
    p_sender_reference text,
    p_proof_path text,
    p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_booking public.mj_bookings%ROWTYPE;
    v_method public.mj_payment_methods%ROWTYPE;
    v_existing public.mj_payments%ROWTYPE;
    v_payment public.mj_payments%ROWTYPE;
    v_now timestamptz := now();
BEGIN
    IF p_booking_id IS NULL THEN
        RAISE EXCEPTION 'booking_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_payment_method_code IS NULL OR length(btrim(p_payment_method_code)) = 0 THEN
        RAISE EXCEPTION 'payment_method_code is required' USING ERRCODE = '22023';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'amount must be greater than zero' USING ERRCODE = '22023';
    END IF;

    IF p_sender_reference IS NULL
       OR length(btrim(p_sender_reference)) < 4
       OR length(btrim(p_sender_reference)) > 120 THEN
        RAISE EXCEPTION 'sender_reference must be between 4 and 120 characters' USING ERRCODE = '22023';
    END IF;

    IF p_idempotency_key IS NULL
       OR length(btrim(p_idempotency_key)) < 12
       OR length(btrim(p_idempotency_key)) > 128 THEN
        RAISE EXCEPTION 'idempotency_key must be between 12 and 128 characters' USING ERRCODE = '22023';
    END IF;

    -- Require a generated object path scoped to this booking. The Edge Function
    -- controls the filename and uploads before calling this function.
    IF p_proof_path IS NULL
       OR p_proof_path !~ ('^' || p_booking_id::text || '/[A-Za-z0-9._-]{1,120}$')
       OR position('..' IN p_proof_path) > 0 THEN
        RAISE EXCEPTION 'invalid payment proof path' USING ERRCODE = '22023';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(btrim(p_idempotency_key), 0));

    SELECT * INTO v_existing
    FROM public.mj_payments
    WHERE idempotency_key = btrim(p_idempotency_key)
    FOR UPDATE;

    IF FOUND THEN
        IF v_existing.booking_id IS DISTINCT FROM p_booking_id
           OR v_existing.payment_method_code IS DISTINCT FROM btrim(p_payment_method_code)
           OR v_existing.amount IS DISTINCT FROM p_amount
           OR v_existing.sender_reference IS DISTINCT FROM btrim(p_sender_reference)
           OR v_existing.proof_path IS DISTINCT FROM p_proof_path THEN
            RAISE EXCEPTION 'idempotency_key has already been used for a different payment submission' USING ERRCODE = '23505';
        END IF;

        RETURN jsonb_build_object(
            'payment_id', v_existing.id,
            'booking_id', v_existing.booking_id,
            'status', v_existing.status,
            'reused', true
        );
    END IF;

    SELECT * INTO v_booking
    FROM public.mj_bookings
    WHERE id = p_booking_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'booking not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_booking.status <> 'pending_payment' THEN
        RAISE EXCEPTION 'booking is not awaiting payment' USING ERRCODE = 'P0001';
    END IF;

    IF v_booking.expires_at IS NULL OR v_booking.expires_at <= v_now THEN
        RAISE EXCEPTION 'booking payment window has expired' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_method
    FROM public.mj_payment_methods
    WHERE code = btrim(p_payment_method_code)
    FOR SHARE;

    IF NOT FOUND OR NOT v_method.is_active THEN
        RAISE EXCEPTION 'payment method is not available' USING ERRCODE = 'P0001';
    END IF;

    IF p_amount <> v_booking.total_amount THEN
        RAISE EXCEPTION 'payment amount does not match booking total' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'mj-payment-proofs'
          AND o.name = p_proof_path
    ) THEN
        RAISE EXCEPTION 'payment proof file was not found in private storage' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.mj_payments (
        booking_id,
        payment_method_code,
        amount,
        sender_reference,
        proof_path,
        status,
        idempotency_key
    ) VALUES (
        p_booking_id,
        btrim(p_payment_method_code),
        p_amount,
        btrim(p_sender_reference),
        p_proof_path,
        'pending_review',
        btrim(p_idempotency_key)
    )
    RETURNING * INTO v_payment;

    UPDATE public.mj_bookings
    SET status = 'payment_submitted'
    WHERE id = p_booking_id;

    RETURN jsonb_build_object(
        'payment_id', v_payment.id,
        'booking_id', v_booking.id,
        'booking_code', v_booking.booking_code,
        'status', v_payment.status,
        'reused', false
    );
END;
$function$;

-- Approve/reject a submitted payment. The caller must verify the admin's
-- authenticated JWT, allowlist membership, and aal2 before invoking via service_role.
-- Approval converts reserved inventory to sold inventory and issues one ticket
-- row per admission, all atomically in this transaction.
CREATE OR REPLACE FUNCTION public.mj_review_payment(
    p_payment_id uuid,
    p_decision text,
    p_review_note text,
    p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_payment public.mj_payments%ROWTYPE;
    v_booking public.mj_bookings%ROWTYPE;
    v_item record;
    v_issued integer := 0;
BEGIN
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'payment_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
        RAISE EXCEPTION 'decision must be approve or reject' USING ERRCODE = '22023';
    END IF;

    IF p_admin_user_id IS NULL THEN
        RAISE EXCEPTION 'admin_user_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_review_note IS NOT NULL AND length(btrim(p_review_note)) > 1000 THEN
        RAISE EXCEPTION 'review_note is too long' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_payment
    FROM public.mj_payments
    WHERE id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'payment not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_payment.status <> 'pending_review' THEN
        RAISE EXCEPTION 'payment has already been reviewed' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_booking
    FROM public.mj_bookings
    WHERE id = v_payment.booking_id
    FOR UPDATE;

    IF NOT FOUND OR v_booking.status <> 'payment_submitted' THEN
        RAISE EXCEPTION 'booking is not awaiting payment review' USING ERRCODE = 'P0001';
    END IF;

    IF v_payment.amount <> v_booking.total_amount THEN
        RAISE EXCEPTION 'payment amount no longer matches booking total' USING ERRCODE = '22023';
    END IF;

    IF p_decision = 'approve' THEN
        IF EXISTS (
            SELECT 1
            FROM public.mj_booking_items bi
            WHERE bi.booking_id = v_booking.id
              AND EXISTS (
                  SELECT 1 FROM public.mj_tickets t
                  WHERE t.booking_item_id = bi.id
              )
        ) THEN
            RAISE EXCEPTION 'tickets have already been issued for this booking' USING ERRCODE = '23505';
        END IF;

        FOR v_item IN
            SELECT bi.ticket_category_id, bi.quantity
            FROM public.mj_booking_items bi
            WHERE bi.booking_id = v_booking.id
            ORDER BY bi.ticket_category_id
        LOOP
            UPDATE public.mj_ticket_categories
            SET quantity_reserved = quantity_reserved - v_item.quantity,
                quantity_sold = quantity_sold + v_item.quantity
            WHERE id = v_item.ticket_category_id
              AND quantity_reserved >= v_item.quantity;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'reserved ticket inventory is inconsistent for category %', v_item.ticket_category_id;
            END IF;
        END LOOP;

        INSERT INTO public.mj_tickets (booking_item_id)
        SELECT bi.id
        FROM public.mj_booking_items bi
        CROSS JOIN LATERAL generate_series(1, bi.quantity) AS ticket_number
        WHERE bi.booking_id = v_booking.id;

        GET DIAGNOSTICS v_issued = ROW_COUNT;

        UPDATE public.mj_bookings
        SET status = 'confirmed'
        WHERE id = v_booking.id;

        UPDATE public.mj_payments
        SET status = 'approved',
            review_note = NULLIF(btrim(COALESCE(p_review_note, '')), ''),
            reviewed_by = p_admin_user_id,
            reviewed_at = now()
        WHERE id = v_payment.id;
    ELSE
        FOR v_item IN
            SELECT bi.ticket_category_id, bi.quantity
            FROM public.mj_booking_items bi
            WHERE bi.booking_id = v_booking.id
            ORDER BY bi.ticket_category_id
        LOOP
            UPDATE public.mj_ticket_categories
            SET quantity_reserved = quantity_reserved - v_item.quantity
            WHERE id = v_item.ticket_category_id
              AND quantity_reserved >= v_item.quantity;

            IF NOT FOUND THEN
                RAISE EXCEPTION 'reserved ticket inventory is inconsistent for category %', v_item.ticket_category_id;
            END IF;
        END LOOP;

        UPDATE public.mj_bookings
        SET status = 'rejected'
        WHERE id = v_booking.id;

        UPDATE public.mj_payments
        SET status = 'rejected',
            review_note = NULLIF(btrim(COALESCE(p_review_note, '')), ''),
            reviewed_by = p_admin_user_id,
            reviewed_at = now()
        WHERE id = v_payment.id;
    END IF;

    INSERT INTO public.mj_admin_activity (
        actor_user_id, action, entity_type, entity_id, details
    ) VALUES (
        p_admin_user_id,
        CASE WHEN p_decision = 'approve' THEN 'payment_approved' ELSE 'payment_rejected' END,
        'payment',
        v_payment.id::text,
        jsonb_build_object(
            'booking_id', v_booking.id,
            'booking_code', v_booking.booking_code,
            'amount', v_payment.amount,
            'issued_tickets', v_issued,
            'review_note', NULLIF(btrim(COALESCE(p_review_note, '')), '')
        )
    );

    RETURN jsonb_build_object(
        'payment_id', v_payment.id,
        'booking_id', v_booking.id,
        'booking_code', v_booking.booking_code,
        'decision', p_decision,
        'booking_status', CASE WHEN p_decision = 'approve' THEN 'confirmed' ELSE 'rejected' END,
        'issued_tickets', v_issued
    );
END;
$function$;

-- Redeem one digital ticket. A row lock plus UNIQUE(ticket_id) makes repeated
-- or concurrent scans fail safely after the first successful check-in.
CREATE OR REPLACE FUNCTION public.mj_checkin_ticket(
    p_qr_token uuid,
    p_admin_user_id uuid,
    p_gate_label text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_ticket public.mj_tickets%ROWTYPE;
    v_booking public.mj_bookings%ROWTYPE;
    v_event public.mj_events%ROWTYPE;
    v_item public.mj_booking_items%ROWTYPE;
    v_category public.mj_ticket_categories%ROWTYPE;
BEGIN
    IF p_qr_token IS NULL THEN
        RAISE EXCEPTION 'qr_token is required' USING ERRCODE = '22023';
    END IF;

    IF p_admin_user_id IS NULL THEN
        RAISE EXCEPTION 'admin_user_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_gate_label IS NOT NULL AND length(btrim(p_gate_label)) > 100 THEN
        RAISE EXCEPTION 'gate_label is too long' USING ERRCODE = '22023';
    END IF;

    SELECT t.* INTO v_ticket
    FROM public.mj_tickets t
    WHERE t.qr_token = p_qr_token
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ticket not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_ticket.status <> 'valid' THEN
        RAISE EXCEPTION 'ticket is not valid or has already been used' USING ERRCODE = 'P0001';
    END IF;

    SELECT bi.* INTO v_item
    FROM public.mj_booking_items bi
    WHERE bi.id = v_ticket.booking_item_id;

    SELECT b.* INTO v_booking
    FROM public.mj_bookings b
    WHERE b.id = v_item.booking_id;

    IF NOT FOUND OR v_booking.status <> 'confirmed' THEN
        RAISE EXCEPTION 'booking is not confirmed' USING ERRCODE = 'P0001';
    END IF;

    SELECT e.* INTO v_event
    FROM public.mj_events e
    WHERE e.id = v_item.event_id;

    IF NOT FOUND OR v_event.status <> 'published' THEN
        RAISE EXCEPTION 'event is not available for check-in' USING ERRCODE = 'P0001';
    END IF;

    SELECT c.* INTO v_category
    FROM public.mj_ticket_categories c
    WHERE c.id = v_item.ticket_category_id;

    UPDATE public.mj_tickets
    SET status = 'checked_in'
    WHERE id = v_ticket.id
      AND status = 'valid';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'ticket has already been used' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.mj_ticket_checkins (
        ticket_id, checked_in_by, gate_label
    ) VALUES (
        v_ticket.id,
        p_admin_user_id,
        NULLIF(btrim(COALESCE(p_gate_label, '')), '')
    );

    INSERT INTO public.mj_admin_activity (
        actor_user_id, action, entity_type, entity_id, details
    ) VALUES (
        p_admin_user_id,
        'ticket_checked_in',
        'ticket',
        v_ticket.id::text,
        jsonb_build_object(
            'ticket_code', v_ticket.ticket_code,
            'booking_code', v_booking.booking_code,
            'event_id', v_event.id,
            'category', v_category.name,
            'gate', NULLIF(btrim(COALESCE(p_gate_label, '')), '')
        )
    );

    RETURN jsonb_build_object(
        'ticket_id', v_ticket.id,
        'ticket_code', v_ticket.ticket_code,
        'booking_code', v_booking.booking_code,
        'event_title', v_event.title,
        'ticket_category', v_category.name,
        'status', 'checked_in',
        'checked_in_at', now()
    );
END;
$function$;

-- All privileged workflows are callable only by service_role.
REVOKE ALL ON FUNCTION public.mj_submit_payment(uuid, text, numeric, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_submit_payment(uuid, text, numeric, text, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.mj_review_payment(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_review_payment(uuid, text, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.mj_checkin_ticket(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_checkin_ticket(uuid, uuid, text) TO service_role;

COMMIT;

-- Manual verification after applying this migration:
-- SELECT p.oid::regprocedure AS function_name,
--        has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_access,
--        has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_access,
--        has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_access
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public'
--   AND p.proname IN ('mj_submit_payment', 'mj_review_payment', 'mj_checkin_ticket');
