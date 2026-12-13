import {
  createServiceClient,
  guardBrowserRequest,
  jsonResponse,
  readJson,
  safeMjRpcError,
  verifyTurnstile,
} from "../_shared/mj-common.ts";

function isEmail(value: string): boolean {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

Deno.serve(async (request: Request): Promise<Response> => {
  const guard = guardBrowserRequest(request);
  if (guard.response) return guard.response;
  const origin = guard.origin!;

  try {
    const body = await readJson(request);
    if (!body) return jsonResponse({ error: "Invalid request body", code: "INVALID_JSON" }, 400, origin);

    const eventId = body.event_id;
    const customerName = typeof body.customer_name === "string" ? body.customer_name.trim() : "";
    const customerPhone = typeof body.customer_phone === "string" ? body.customer_phone.trim() : "";
    const customerEmail = typeof body.customer_email === "string" ? body.customer_email.trim() : "";
    const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
    const turnstileToken = typeof body.turnstile_token === "string" ? body.turnstile_token : "";

    if (
      typeof eventId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(eventId) ||
      customerName.length < 2 || customerName.length > 160 ||
      customerPhone.length < 7 || customerPhone.length > 32 ||
      (customerEmail !== "" && !isEmail(customerEmail)) ||
      idempotencyKey.length < 12 || idempotencyKey.length > 128 ||
      !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 10
    ) {
      return jsonResponse({ error: "Some booking details are invalid", code: "INVALID_BOOKING" }, 400, origin);
    }

    const items: Array<{ ticket_category_id: number; quantity: number }> = [];
    const seen = new Set<number>();
    for (const item of body.items) {
      if (!item || typeof item !== "object") {
        return jsonResponse({ error: "Invalid ticket selection", code: "INVALID_ITEMS" }, 400, origin);
      }
      const categoryId = Number((item as Record<string, unknown>).ticket_category_id);
      const quantity = Number((item as Record<string, unknown>).quantity);
      if (
        !Number.isSafeInteger(categoryId) || categoryId <= 0 ||
        !Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 9999 ||
        seen.has(categoryId)
      ) {
        return jsonResponse({ error: "Invalid or repeated ticket category", code: "INVALID_ITEMS" }, 400, origin);
      }
      seen.add(categoryId);
      items.push({ ticket_category_id: categoryId, quantity });
    }

    if (!(await verifyTurnstile(turnstileToken, "mj_booking"))) {
      return jsonResponse({ error: "Security verification failed", code: "TURNSTILE_FAILED" }, 403, origin);
    }

    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("mj_create_booking", {
      p_event_id: eventId,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_customer_email: customerEmail || null,
      p_items: items,
      p_idempotency_key: idempotencyKey,
    });

    if (error) {
      const safe = safeMjRpcError(error.message, "BOOKING_REJECTED");
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status, origin);
    }

    return jsonResponse({ ok: true, booking: data }, 201, origin);
  } catch (_error) {
    return jsonResponse({ error: "Booking could not be created", code: "BOOKING_FAILED" }, 500, origin);
  }
});
