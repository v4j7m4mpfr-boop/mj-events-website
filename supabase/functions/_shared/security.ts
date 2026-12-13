
const MAX_BODY_BYTES = 24 * 1024;

function getAllowedOrigins(): string[] {
  return (Deno.env.get("APP_ORIGINS") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function getAllowedHostnames(): string[] {
  return (Deno.env.get("APP_HOSTNAMES") ?? "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

export function isAllowedOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const local = ["localhost", "127.0.0.1"].includes(url.hostname);

    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
      return false;
    }

    return getAllowedOrigins().includes(url.origin);
  } catch {
    return false;
  }
}

export function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

export function jsonResponse(
  data: Record<string, unknown>,
  status: number,
  origin: string,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(origin),
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function readJson(
  request: Request,
): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");

  if (contentLength > MAX_BODY_BYTES) return null;

  const text = await request.text();

  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;

  try {
    const value: unknown = JSON.parse(text);

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }

    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function verifyTurnstile(
  token: string,
  expectedAction: string,
): Promise<boolean> {
  const secret = Deno.env.get("TURNSTILE_SECRET_KEY");
  if (!secret || !token || token.length > 2048) return false;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const form = new FormData();
    form.set("secret", secret);
    form.set("response", token);
    form.set("idempotency_key", crypto.randomUUID());

    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: form,
        signal: controller.signal,
      },
    );

    if (!response.ok) return false;

    const result = await response.json();

    if (
      result.success !== true ||
      result.action !== expectedAction ||
      typeof result.hostname !== "string"
    ) {
      return false;
    }

    return getAllowedHostnames().includes(result.hostname.toLowerCase());
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function getServiceRoleKey(): string | null {
  const direct = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (direct) return direct;

  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const key = keys.default;

    return typeof key === "string" && key.length > 0 ? key : null;
  } catch {
    return null;
  }
}

export function safeRpcError(message: string): {
  status: number;
  code: string;
} {
  const value = message.toLowerCase();

  if (value.includes("out of stock") || value.includes("insufficient stock")) {
    return { status: 409, code: "OUT_OF_STOCK" };
  }

  if (value.includes("idempotency")) {
    return { status: 409, code: "ORDER_CONFLICT" };
  }

  if (value.includes("governorate") || value.includes("area")) {
    return { status: 400, code: "INVALID_LOCATION" };
  }

  if (value.includes("payment")) {
    return { status: 400, code: "INVALID_PAYMENT_METHOD" };
  }

  return { status: 400, code: "ORDER_REJECTED" };
}
