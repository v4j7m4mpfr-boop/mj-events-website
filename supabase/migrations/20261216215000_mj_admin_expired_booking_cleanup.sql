-- Admin-only cleanup for expired MJ bookings.
-- Only expired bookings without payment records or issued tickets can be removed.
-- Booking items are removed by their existing ON DELETE CASCADE relationship.
-- Each deletion is recorded in mj_admin_activity.

BEGIN;

CREATE OR REPLACE FUNCTION public.mj_admin_delete_expired_bookings(
  p_booking_ids uuid[] DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_deleted_count integer := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin access required.'
      USING ERRCODE = '42501';
  END IF;

  WITH eligible AS MATERIALIZED (
    SELECT b.id
    FROM public.mj_bookings AS b
    WHERE b.status = 'expired'
      AND (p_booking_ids IS NULL OR b.id = ANY (p_booking_ids))
      AND NOT EXISTS (
        SELECT 1
        FROM public.mj_payments AS p
        WHERE p.booking_id = b.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.mj_booking_items AS bi
        INNER JOIN public.mj_tickets AS t
          ON t.booking_item_id = bi.id
        WHERE bi.booking_id = b.id
      )
    FOR UPDATE OF b
  ),
  deleted AS (
    DELETE FROM public.mj_bookings AS b
    USING eligible AS e
    WHERE b.id = e.id
    RETURNING b.id, b.booking_code, b.customer_name, b.total_amount
  ),
  logged AS (
    INSERT INTO public.mj_admin_activity (
      actor_user_id, action, entity_type, entity_id, details
    )
    SELECT
      auth.uid(),
      'delete_expired_booking',
      'mj_booking',
      d.booking_code,
      jsonb_build_object(
        'booking_id', d.id,
        'customer_name', d.customer_name,
        'total_amount', d.total_amount
      )
    FROM deleted AS d
    RETURNING id
  )
  SELECT count(*)::integer
  INTO v_deleted_count
  FROM logged;

  RETURN v_deleted_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.mj_admin_delete_expired_bookings(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mj_admin_delete_expired_bookings(uuid[]) TO authenticated;

COMMIT;
