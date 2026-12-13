import {
  createServiceClient,
  guardBrowserRequest,
  jsonResponse,
  normalizePhone,
  readJson,
  validUuid,
  verifyTurnstile,
} from "../_shared/mj-common.ts";

const MIME_TO_EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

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
    const contentType = typeof body.content_type === "string" ? body.content_type.toLowerCase() : "";
    const turnstileToken = typeof body.turnstile_token === "string" ? body.turnstile_token : "";

    if (!validUuid(bookingId) || bookingCode.length < 6 || bookingCode.length > 40 || phone.length < 7 || phone.length > 32) {
      return jsonResponse({ error: "Booking details are invalid", code: "INVALID_BOOKING" }, 400, origin);
    }
    const extension = MIME_TO_EXTENSION[contentType];
    if (!extension) {
      return jsonResponse({ error: "Only JPG, PNG, WebP, or PDF files are accepted", code: "INVALID_FILE_TYPE" }, 400, origin);
    }

    if (!(await verifyTurnstile(turnstileToken, "mj_payment_upload"))) {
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

    if (booking.status !== "pending_payment" || !booking.expires_at || new Date(booking.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: "This booking is no longer accepting payment", code: "BOOKING_NOT_PAYABLE" }, 409, origin);
    }

    const path = `${booking.id}/${crypto.randomUUID()}.${extension}`;
    const { data: signedUpload, error: uploadError } = await supabase
      .storage
      .from("mj-payment-proofs")
      .createSignedUploadUrl(path, { upsert: false });

    if (uploadError || !signedUpload?.token) {
      return jsonResponse({ error: "Could not prepare a secure file upload", code: "UPLOAD_URL_FAILED" }, 500, origin);
    }

    return jsonResponse({
      ok: true,
      bucket: "mj-payment-proofs",
      path,
      token: signedUpload.token,
      max_file_size_bytes: 8 * 1024 * 1024,
      accepted_content_types: Object.keys(MIME_TO_EXTENSION),
    }, 200, origin);
  } catch (_error) {
    return jsonResponse({ error: "Could not prepare payment proof upload", code: "UPLOAD_PREPARATION_FAILED" }, 500, origin);
  }
});
