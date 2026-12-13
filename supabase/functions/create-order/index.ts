
import { createClient } from "npm:@supabase/supabase-js@2";

import {
  isAllowedOrigin,
  corsHeaders,
  jsonResponse,
  readJson,
  verifyTurnstile,
  getServiceRoleKey,
} from "../_shared/security.ts";

type JsonObject = Record<string, unknown>;

type OrderPayload = {
  name: string;
  phone: string;
  governorate_id: number;
  area_id: number | null;
  area_text: string;
  address: string;
  payment_method: string;
  items: Array<{
    variant_id: number;
    quantity: number;
  }>;
  idempotency_key: string;
  honeypot: string;
  turnstile_token: string;
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = getServiceRoleKey();

const supabaseAdmin =
  SUPABASE_URL && SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
      })
    : null;

function cleanString(
  value: unknown,
  maxLength: number,
): string | null {
  if (typeof value !== "string") return null;

  const result = value.trim();

  return result.length <= maxLength ? result : null;
}

function positiveInteger(value: unknown): number | null {
  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    return null;
  }

  return number;
}

function validateOrderPayload(
  body: JsonObject,
): OrderPayload | null {
  const name = cleanString(body.name, 100);
  const phone = cleanString(body.phone, 40);
  const address = cleanString(body.address, 400);

  const areaText = cleanString(body.area_text ?? "", 100);
  const paymentMethod = cleanString(body.payment_method, 40);
  const idempotencyKey = cleanString(body.idempotency_key, 64);
  const honeypot = cleanString(body.honeypot ?? "", 200);
  const turnstileToken = cleanString(body.turnstile_token, 2048);

  const governorateId = positiveInteger(body.governorate_id);

  let areaId: number | null = null;

  if (body.area_id !== null && body.area_id !== undefined) {
    areaId = positiveInteger(body.area_id);

    if (areaId === null) return null;
  }

  if (
    name === null ||
    phone === null ||
    address === null ||
    areaText === null ||
    paymentMethod === null ||
    idempotencyKey === null ||
    honeypot === null ||
    turnstileToken === null ||
    governorateId === null
  ) {
    return null;
  }

  if (name.length < 2 || address.length < 8) {
    return null;
  }

  // If no predefined area is selected, require a typed area.
  if (areaId === null && areaText.length < 2) {
    return null;
  }

  if (!/^[A-Za-z0-9_-]{16,64}$/.test(idempotencyKey)) {
    return null;
  }

  // Honeypot must be empty.
  if (honeypot.length > 0) {
    return null;
  }

  if (!Array.isArray(body.items)) return null;

  if (body.items.length < 1 || body.items.length > 20) {
    return null;
  }

  const items: OrderPayload["items"] = [];

  for (const item of body.items) {
    if (
      typeof item !== "object" ||
      item === null ||
      Array.isArray(item)
    ) {
      return null;
    }

    const entry = item as JsonObject;

    const variantId = positiveInteger(entry.variant_id);
    const quantity = positiveInteger(entry.quantity);

    if (
      variantId === null ||
      quantity === null ||
      quantity > 20
    ) {
      return null;
    }

    items.push({
      variant_id: variantId,
      quantity,
    });
  }

  return {
    name,
    phone,
    governorate_id: governorateId,
    area_id: areaId,
    area_text: areaText,
    address,
    payment_method: paymentMethod,
    items,
    idempotency_key: idempotencyKey,
    honeypot,
    turnstile_token: turnstileToken,
  };
}

function mapDatabaseError(message: string): {
  status: number;
  code: string;
  message: string;
} {
  const error = message.trim();

  if (/^insufficient_stock(?::\d+)?$/.test(error)) {
    return {
      status: 409,
      code: "OUT_OF_STOCK",
      message: "One or more items are no longer available in the requested quantity.",
    };
  }

  const errors: Record<string, {
    status: number;
    code: string;
    message: string;
  }> = {
    invalid_name: {
      status: 422,
      code: "INVALID_NAME",
      message: "Please enter a valid name.",
    },
    invalid_phone: {
      status: 422,
      code: "INVALID_PHONE",
      message: "Please enter a valid Egyptian mobile number.",
    },
    invalid_address: {
      status: 422,
      code: "INVALID_ADDRESS",
      message: "Please enter a complete delivery address.",
    },
    invalid_items: {
      status: 422,
      code: "INVALID_ITEMS",
      message: "Your cart contains invalid items.",
    },
    invalid_quantity: {
      status: 422,
      code: "INVALID_QUANTITY",
      message: "One or more quantities are invalid.",
    },
    invalid_request: {
      status: 422,
      code: "INVALID_REQUEST",
      message: "The request is invalid. Please try again.",
    },
    rejected: {
      status: 403,
      code: "REQUEST_REJECTED",
      message: "The request could not be verified.",
    },
    too_many_orders: {
      status: 429,
      code: "RATE_LIMITED",
      message: "Too many orders were submitted. Please try again later.",
    },
    service_busy: {
      status: 503,
      code: "SERVICE_BUSY",
      message: "The store is temporarily busy. Please try again later.",
    },
    invalid_payment_method: {
      status: 422,
      code: "INVALID_PAYMENT_METHOD",
      message: "The selected payment method is unavailable.",
    },
    invalid_governorate: {
      status: 422,
      code: "INVALID_GOVERNORATE",
      message: "Please select a valid governorate.",
    },
    invalid_area: {
      status: 422,
      code: "INVALID_AREA",
      message: "Please select or enter a valid area.",
    },
    area_required: {
      status: 422,
      code: "AREA_REQUIRED",
      message: "Please select your delivery area.",
    },
    shipping_not_configured: {
      status: 409,
      code: "SHIPPING_NOT_CONFIGURED",
      message: "Delivery is not configured for this area yet.",
    },
    variant_unavailable: {
      status: 409,
      code: "VARIANT_UNAVAILABLE",
      message: "One or more selected items are unavailable.",
    },
    price_not_set: {
      status: 409,
      code: "PRICE_NOT_SET",
      message: "This product is not available for ordering yet.",
    },
    could_not_create_order: {
      status: 503,
      code: "ORDER_CREATION_FAILED",
      message: "We could not create your order. Please try again.",
    },
  };

  return errors[error] ?? {
    status: 500,
    code: "ORDER_FAILED",
    message: "Something went wrong. Please try again.",
  };
}

Deno.serve(async (request: Request): Promise<Response> => {
  const requestId = crypto.randomUUID();
  const origin = request.headers.get("origin");

  if (!origin || !isAllowedOrigin(origin)) {
    return new Response(
      JSON.stringify({
        ok: false,
        code: "ORIGIN_NOT_ALLOWED",
        message: "This origin is not allowed.",
        request_id: requestId,
      }),
      {
        status: 403,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const cors = corsHeaders(origin);

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: cors,
    });
  }

  if (request.method !== "POST") {
    return jsonResponse(
      {
        ok: false,
        code: "METHOD_NOT_ALLOWED",
        message: "Only POST requests are accepted.",
        request_id: requestId,
      },
      405,
      origin,
    );
  }

  const requiredConfig = [
    SUPABASE_URL,
    SERVICE_ROLE_KEY,
    Deno.env.get("TURNSTILE_SECRET_KEY") ?? "",
    Deno.env.get("APP_ORIGINS") ?? "",
    Deno.env.get("APP_HOSTNAMES") ?? "",
  ];

  if (requiredConfig.some((value) => !value.trim()) || !supabaseAdmin) {
    console.error("Create-order configuration missing:", {
      request_id: requestId,
    });

    return jsonResponse(
      {
        ok: false,
        code: "SERVER_NOT_CONFIGURED",
        message: "The checkout service is not ready yet.",
        request_id: requestId,
      },
      503,
      origin,
    );
  }

  const contentType = (
    request.headers.get("content-type") ?? ""
  ).toLowerCase();

  if (!contentType.includes("application/json")) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_CONTENT_TYPE",
        message: "A JSON request is required.",
        request_id: requestId,
      },
      415,
      origin,
    );
  }

  const body = await readJson(request);

  if (!body) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_BODY",
        message: "The request body is invalid, empty, or too large.",
        request_id: requestId,
      },
      400,
      origin,
    );
  }

  const payload = validateOrderPayload(body);

  if (!payload) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_INPUT",
        message: "Please check your checkout information and try again.",
        request_id: requestId,
      },
      422,
      origin,
    );
  }

  const turnstileValid = await verifyTurnstile(
    payload.turnstile_token,
    "checkout",
  );

  if (!turnstileValid) {
    return jsonResponse(
      {
        ok: false,
        code: "CHALLENGE_FAILED",
        message: "Verification failed. Please try again.",
        request_id: requestId,
      },
      403,
      origin,
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    "create_order",
    {
      p_name: payload.name,
      p_phone: payload.phone,
      p_governorate_id: payload.governorate_id,
      p_area_id: payload.area_id,
      p_area_text: payload.area_text,
      p_address: payload.address,
      p_payment_method: payload.payment_method,
      p_items: payload.items,
      p_idempotency_key: payload.idempotency_key,
      p_honeypot: payload.honeypot,
    },
  );

  if (error) {
    console.error("Create-order RPC failed:", {
      request_id: requestId,
      error_code: error.code ?? "UNKNOWN",
    });

    const safeError = mapDatabaseError(error.message);

    return jsonResponse(
      {
        ok: false,
        code: safeError.code,
        message: safeError.message,
        request_id: requestId,
      },
      safeError.status,
      origin,
    );
  }

  if (
    typeof data !== "object" ||
    data === null ||
    Array.isArray(data) ||
    typeof (data as JsonObject).order_code !== "string"
  ) {
    console.error("Create-order returned unexpected data:", {
      request_id: requestId,
    });

    return jsonResponse(
      {
        ok: false,
        code: "INVALID_SERVER_RESPONSE",
        message: "The order response could not be verified.",
        request_id: requestId,
      },
      500,
      origin,
    );
  }

  return jsonResponse(
    {
      ok: true,
      order: data as JsonObject,
      request_id: requestId,
    },
    200,
    origin,
  );
});
