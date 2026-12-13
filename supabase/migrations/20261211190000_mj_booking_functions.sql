-- MJ Events: transactional booking and reservation-expiry functions
-- Additive migration. Does not alter Senioro tables or existing order functions.
-- Customer-facing code must call mj_create_booking through a trusted Edge Function
-- using the service_role key. Never expose service_role credentials in a browser.

BEGIN;

CREATE OR REPLACE FUNCTION public.mj_create_booking(
    p_event_id uuid,
    p_customer_name text,
    p_customer_phone text,
    p_customer_email text,
    p_items jsonb,
    p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_now timestamptz := now();
    v_event public.mj_events%ROWTYPE;
    v_category public.mj_ticket_categories%ROWTYPE;
    v_existing public.mj_bookings%ROWTYPE;
    v_item record;
    v_booking public.mj_bookings%ROWTYPE;
    v_total numeric(12,2) := 0;
BEGIN
    -- Basic input validation.
    IF p_event_id IS NULL THEN
        RAISE EXCEPTION 'event_id is required' USING ERRCODE = '22023';
    END IF;

    IF p_customer_name IS NULL OR length(btrim(p_customer_name)) < 2 OR length(btrim(p_customer_name)) > 160 THEN
        RAISE EXCEPTION 'customer_name must be between 2 and 160 characters' USING ERRCODE = '22023';
    END IF;

    IF p_customer_phone IS NULL OR length(btrim(p_customer_phone)) < 7 OR length(btrim(p_customer_phone)) > 32 THEN
        RAISE EXCEPTION 'customer_phone is invalid' USING ERRCODE = '22023';
    END IF;

    IF p_customer_email IS NOT NULL AND length(btrim(p_customer_email)) > 254 THEN
        RAISE EXCEPTION 'customer_email is too long' USING ERRCODE = '22023';
    END IF;

    IF p_idempotency_key IS NULL OR length(btrim(p_idempotency_key)) < 12 OR length(btrim(p_idempotency_key)) > 128 THEN
        RAISE EXCEPTION 'idempotency_key must be between 12 and 128 characters' USING ERRCODE = '22023';
    END IF;

    IF p_items IS NULL THEN
        RAISE EXCEPTION 'items must be an array containing 1 to 10 categories' USING ERRCODE = '22023';
    ELSIF jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'items must be a JSON array' USING ERRCODE = '22023';
    ELSIF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 10 THEN
        RAISE EXCEPTION 'items must contain 1 to 10 categories' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(item)
        WHERE jsonb_typeof(x.item) <> 'object'
           OR COALESCE(x.item ->> 'ticket_category_id', '') !~ '^[1-9][0-9]{0,17}$'
           OR COALESCE(x.item ->> 'quantity', '') !~ '^[1-9][0-9]{0,3}$'
    ) THEN
        RAISE EXCEPTION 'each item requires a positive ticket_category_id and quantity' USING ERRCODE = '22023';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_array_elements(p_items) AS x(item)
        GROUP BY x.item ->> 'ticket_category_id'
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION 'duplicate ticket categories are not allowed; combine quantities' USING ERRCODE = '22023';
    END IF;

    -- Serialize duplicate requests using the same idempotency key.
    PERFORM pg_advisory_xact_lock(hashtextextended(btrim(p_idempotency_key), 0));

    SELECT * INTO v_existing
    FROM public.mj_bookings
    WHERE idempotency_key = p_idempotency_key
    FOR UPDATE;

    IF FOUND THEN
        -- A reused key may only return the original booking for the same request.
        IF v_existing.event_id IS DISTINCT FROM p_event_id
           OR v_existing.customer_name IS DISTINCT FROM btrim(p_customer_name)
           OR v_existing.customer_phone IS DISTINCT FROM btrim(p_customer_phone)
           OR v_existing.customer_email IS DISTINCT FROM NULLIF(btrim(COALESCE(p_customer_email, '')), '') THEN
            RAISE EXCEPTION 'idempotency_key has already been used for a different booking' USING ERRCODE = '23505';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM (
                (SELECT bi.ticket_category_id, bi.quantity
                 FROM public.mj_booking_items bi
                 WHERE bi.booking_id = v_existing.id
                 EXCEPT
                 SELECT (x.item ->> 'ticket_category_id')::bigint, (x.item ->> 'quantity')::integer
                 FROM jsonb_array_elements(p_items) AS x(item))
                UNION ALL
                (SELECT (x.item ->> 'ticket_category_id')::bigint, (x.item ->> 'quantity')::integer
                 FROM jsonb_array_elements(p_items) AS x(item)
                 EXCEPT
                 SELECT bi.ticket_category_id, bi.quantity
                 FROM public.mj_booking_items bi
                 WHERE bi.booking_id = v_existing.id)
            ) AS differences
        ) THEN
            RAISE EXCEPTION 'idempotency_key has already been used for different ticket quantities' USING ERRCODE = '23505';
        END IF;

        RETURN jsonb_build_object(
            'booking_id', v_existing.id,
            'booking_code', v_existing.booking_code,
            'event_id', v_existing.event_id,
            'status', v_existing.status,
            'total_amount', v_existing.total_amount,
            'expires_at', v_existing.expires_at,
            'reused', true
        );
    END IF;

    -- Lock event row so publication/sales-window changes cannot race this booking.
    SELECT * INTO v_event
    FROM public.mj_events
    WHERE id = p_event_id
    FOR SHARE;

    IF NOT FOUND OR v_event.status <> 'published' THEN
        RAISE EXCEPTION 'event is not available for booking' USING ERRCODE = 'P0001';
    END IF;

    IF v_event.sales_start_at IS NOT NULL AND v_now < v_event.sales_start_at THEN
        RAISE EXCEPTION 'ticket sales have not started' USING ERRCODE = 'P0001';
    END IF;

    IF v_event.sales_end_at IS NOT NULL AND v_now >= v_event.sales_end_at THEN
        RAISE EXCEPTION 'ticket sales have ended' USING ERRCODE = 'P0001';
    END IF;

    -- Lock categories in ascending ID order to prevent overselling under concurrency.
    FOR v_item IN
        SELECT
            (x.item ->> 'ticket_category_id')::bigint AS category_id,
            (x.item ->> 'quantity')::integer AS quantity
        FROM jsonb_array_elements(p_items) AS x(item)
        ORDER BY 1
    LOOP
        SELECT * INTO v_category
        FROM public.mj_ticket_categories
        WHERE id = v_item.category_id
          AND event_id = p_event_id
        FOR UPDATE;

        IF NOT FOUND OR NOT v_category.is_active THEN
            RAISE EXCEPTION 'one or more ticket categories are unavailable' USING ERRCODE = 'P0001';
        END IF;

        IF v_category.sales_start_at IS NOT NULL AND v_now < v_category.sales_start_at THEN
            RAISE EXCEPTION 'ticket sales have not started for category %', v_category.name USING ERRCODE = 'P0001';
        END IF;

        IF v_category.sales_end_at IS NOT NULL AND v_now >= v_category.sales_end_at THEN
            RAISE EXCEPTION 'ticket sales have ended for category %', v_category.name USING ERRCODE = 'P0001';
        END IF;

        IF v_category.quantity_sold + v_category.quantity_reserved + v_item.quantity > v_category.quantity_total THEN
            RAISE EXCEPTION 'not enough tickets available for category %', v_category.name USING ERRCODE = 'P0001';
        END IF;

        v_total := v_total + (v_category.price * v_item.quantity);
    END LOOP;

    IF v_total <= 0 THEN
        RAISE EXCEPTION 'booking total must be greater than zero' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.mj_bookings (
        event_id,
        customer_name,
        customer_phone,
        customer_email,
        status,
        total_amount,
        expires_at,
        idempotency_key
    ) VALUES (
        p_event_id,
        btrim(p_customer_name),
        btrim(p_customer_phone),
        NULLIF(btrim(COALESCE(p_customer_email, '')), ''),
        'pending_payment',
        v_total,
        v_now + interval '20 minutes',
        btrim(p_idempotency_key)
    )
    RETURNING * INTO v_booking;

    -- Reserve stock and snapshot each category's current price into booking items.
    FOR v_item IN
        SELECT
            (x.item ->> 'ticket_category_id')::bigint AS category_id,
            (x.item ->> 'quantity')::integer AS quantity
        FROM jsonb_array_elements(p_items) AS x(item)
        ORDER BY 1
    LOOP
        SELECT * INTO v_category
        FROM public.mj_ticket_categories
        WHERE id = v_item.category_id
          AND event_id = p_event_id;

        UPDATE public.mj_ticket_categories
        SET quantity_reserved = quantity_reserved + v_item.quantity
        WHERE id = v_item.category_id;

        INSERT INTO public.mj_booking_items (
            booking_id,
            event_id,
            ticket_category_id,
            quantity,
            unit_price
        ) VALUES (
            v_booking.id,
            p_event_id,
            v_item.category_id,
            v_item.quantity,
            v_category.price
        );
    END LOOP;

    RETURN jsonb_build_object(
        'booking_id', v_booking.id,
        'booking_code', v_booking.booking_code,
        'event_id', v_booking.event_id,
        'status', v_booking.status,
        'total_amount', v_booking.total_amount,
        'expires_at', v_booking.expires_at,
        'reused', false
    );
END;
$function$;

-- Expire pending bookings and return their reserved tickets to inventory.
-- This is designed to be called periodically by a trusted scheduled Edge Function.
CREATE OR REPLACE FUNCTION public.mj_expire_bookings(p_batch_size integer DEFAULT 200)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
    v_booking record;
    v_item record;
    v_expired_count integer := 0;
BEGIN
    IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 1000 THEN
        RAISE EXCEPTION 'batch_size must be between 1 and 1000' USING ERRCODE = '22023';
    END IF;

    FOR v_booking IN
        SELECT b.id
        FROM public.mj_bookings b
        WHERE b.status = 'pending_payment'
          AND b.expires_at IS NOT NULL
          AND b.expires_at <= now()
        ORDER BY b.expires_at, b.id
        FOR UPDATE SKIP LOCKED
        LIMIT p_batch_size
    LOOP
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
        SET status = 'expired'
        WHERE id = v_booking.id
          AND status = 'pending_payment';

        v_expired_count := v_expired_count + 1;
    END LOOP;

    RETURN v_expired_count;
END;
$function$;

-- Booking creation and expiry are server-only. Do not grant either function to anon/authenticated.
REVOKE ALL ON FUNCTION public.mj_create_booking(uuid, text, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_create_booking(uuid, text, text, text, jsonb, text) TO service_role;

REVOKE ALL ON FUNCTION public.mj_expire_bookings(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mj_expire_bookings(integer) TO service_role;

COMMIT;

-- Manual verification after applying this migration:
-- SELECT proname, prosecdef
-- FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
-- WHERE n.nspname = 'public' AND proname IN ('mj_create_booking', 'mj_expire_bookings');
