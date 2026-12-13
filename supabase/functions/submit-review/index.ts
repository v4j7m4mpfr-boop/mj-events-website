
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

function validateReview(body: JsonObject) {
  const productId = positiveInteger(body.product_id);
  const name = cleanString(body.name, 100);
  const rating = positiveInteger(body.rating);
  const reviewBody = cleanString(body.body, 2000);
  const clientToken = cleanString(body.client_token, 200);
  const formToken = cleanString(body.form_token, 500);
  const honeypot = cleanString(body.honeypot ?? "", 200);
  const turnstileToken = cleanString(body.turnstile_token, 2048);

  if (
    productId === null ||
    name === null ||
    rating === null ||
    reviewBody === null ||
    clientToken === null ||
    formToken === null ||
    honeypot === null ||
    turnstileToken === null
  ) {
    return null;
  }

  if (
    name.length < 2 ||
    rating < 1 ||
    rating > 5 ||
    reviewBody.length < 5 ||
    reviewBody.length > 2000 ||
    clientToken.length < 16 ||
    formToken.length < 16 ||
    honeypot.length > 0 ||
    turnstileToken.length < 10
  ) {
    return null;
  }

  return {
    product_id: productId,
    name,
    rating,
    body: reviewBody,
    client_token: clientToken,
    form_token: formToken,
    honeypot,
    turnstile_token: turnstileToken,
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

  if (
    requiredConfig.some((value) => !value.trim()) ||
    !supabaseAdmin
  ) {
    console.error("Submit-review configuration missing:", {
      request_id: requestId,
    });

    return jsonResponse(
      {
        ok: false,
        code: "SERVER_NOT_CONFIGURED",
        message: "The review service is not ready yet.",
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

  const payload = validateReview(body);

  if (!payload) {
    return jsonResponse(
      {
        ok: false,
        code: "INVALID_INPUT",
        message: "Please check your review information and try again.",
        request_id: requestId,
      },
      422,
      origin,
    );
  }

  const turnstileValid = await verifyTurnstile(
    payload.turnstile_token,
    "review",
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

  const { error } = await supabaseAdmin.rpc(
    "submit_review",
    {
      p_product_id: payload.product_id,
      p_name: payload.name,
      p_rating: payload.rating,
      p_body: payload.body,
      p_client_token: payload.client_token,
      p_form_token: payload.form_token,
      p_honeypot: payload.honeypot,
    },
  );

  if (error) {
    console.error("Submit-review RPC failed:", {
      request_id: requestId,
      error_code: error.code ?? "UNKNOWN",
    });

    return jsonResponse(
      {
        ok: false,
        code: "REVIEW_REJECTED",
        message: "We could not submit your review. Please try again.",
        request_id: requestId,
      },
      400,
      origin,
    );
  }

  return jsonResponse(
    {
      ok: true,
      message: "Your review was submitted successfully.",
      request_id: requestId,
    },
    200,
    origin,
  );
});
