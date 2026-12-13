import {
  createServiceClient,
  guardBrowserRequest,
  jsonResponse,
  normalizePhone,
  readJson,
  safeMjRpcError,
  validUuid,
  verifyTurnstile,
} from "../_shared/mj-common.ts";

Deno.serve(async (request: Request): Promise<Response> => {
  const guard = guardBrowserRequest(request);
  if (guard.response) return guard.response;
  const origin = guard.origin!;

  try {
    const body = await readJson(request);
    if (!body) return jsonResponse({ error: "Invalid request body", code: "INVALID_JSON" }, 400, origin);

    const bookingId = body.booking_id;
    const bookingCode = typeof body.booking_code === "string" ? body.booking_code.trim() : "";
    const phone = typeof body.customer_phone === "string" ? body.customer_phone.trim() : "";
    const methodCode = typeof body.payment_method_code === "string" ? body.payment_method_code.trim() : "";
    const amount = typeof body.amount === "string" ? body.amount.trim() : String(body.amount ?? "");
    const senderReference = typeof body.sender_reference === "string" ? body.sender_reference.trim() : "";
    const proofPath = typeof body.proof_path === "string" ? body.proof_path.trim() : "";
    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    const turnstileToken = typeof body.turnstile_token === "string" ? body.turnstile_token : "";

    if (
      !validUuid(bookingId) || bookingCode.length < 6 || bookingCode.length > 40 ||
      phone.length < 7 || phone.length > 32 || methodCode.length < 2 || methodCode.length > 40 ||
      !/^\d{1,10}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 ||
      senderReference.length < 4 || senderReference.length > 120 ||
      idempotencyKey.length < 12 || idempotencyKey.length > 128 ||
      !proofPath.startsWith(`${bookingId}/`) || proofPath.includes("..") ||
      !new RegExp(`^${bookingId}/[A-Za-z0-9_-]{16,80}\\.(jpg|png|webp|pdf)$`, "i").test(proofPath)
    ) {
      return jsonResponse({ error: "Some payment details are invalid", code: "INVALID_PAYMENT" }, 400, origin);
    }

    if (!(await verifyTurnstile(turnstileToken, "mj_payment_submit"))) {
      return jsonResponse({ error: "Security verification failed", code: "TURNSTILE_FAILED" }, 403, origin);
    }

    const supabase = createServiceClient();
    const { data: booking, error: bookingError } = await supabase
      .from("mj_bookings")
      .select("id, booking_code, customer_phone, status, expires_at")
      .eq("id", bookingId)
      .eq("booking_code", bookingCode)
      .maybeSingle();

    if (bookingError || !booking || normalizePhone(String(booking.customer_phone)) !== normalizePhone(phone)) {
      return jsonResponse({ error: "Booking could not be verified", code: "BOOKING_NOT_FOUND" }, 404, origin);
    }

    // Allow a retry for an already-submitted booking; the SQL idempotency check
    // will return the existing payment only when all submitted fields match.
    if (booking.status === "pending_payment") {
      if (!booking.expires_at || new Date(booking.expires_at).getTime() <= Date.now()) {
        return jsonResponse({ error: "This booking has expired", code: "BOOKING_EXPIRED" }, 409, origin);
      }
    } else if (booking.status !== "payment_submitted") {
      return jsonResponse({ error: "This booking cannot accept payment", code: "BOOKING_NOT_PAYABLE" }, 409, origin);
    }

    const { data, error } = await supabase.rpc("mj_submit_payment", {
      p_booking_id: bookingId,
      p_payment_method_code: methodCode,
      p_amount: amount,
      p_sender_reference: senderReference,
      p_proof_path: proofPath,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      const safe = safeMjRpcError(error.message, "PAYMENT_SUBMISSION_FAILED");
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status, origin);
    }

    return jsonResponse({ ok: true, payment: data }, 202, origin);
  } catch (_error) {
    return jsonResponse({ error: "Payment submission failed", code: "PAYMENT_SUBMISSION_FAILED" }, 500, origin);
  }
});
