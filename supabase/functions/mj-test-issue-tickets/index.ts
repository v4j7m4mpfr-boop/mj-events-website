import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_BODY_BYTES = 24 * 1024;

function getAllowedOrigins(): string[] {
  return (Deno.env.get("APP_ORIGINS") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(data: Record<string, unknown>, status: number, origin: string): Response {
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

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_BODY_BYTES) return null;
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return null;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function getServiceRoleKey(): string | null {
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

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get("origin") ?? "";
  if (!origin || !getAllowedOrigins().includes(origin)) {
    return new Response("Forbidden", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (request.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders(origin) });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, 405, origin);
  }

  try {
    const authorization = request.headers.get("authorization") ?? "";
    const match = authorization.match(/^Bearer\\s+(.+)$/i);
    if (!match) {
      return jsonResponse({ error: "Admin access with verified MFA is required", code: "ADMIN_MFA_REQUIRED" }, 403, origin);
    }

    const accessToken = match[1].trim();
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = getServiceRoleKey();
    if (!url || !anonKey || !serviceKey) {
      return jsonResponse({ error: "Server configuration is incomplete" }, 500, origin);
    }

    const authClient = createClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

    // Validate the signed-in user with Supabase Auth before trusting JWT claims.
    const { data: userData, error: userError } = await authClient.auth.getUser(accessToken);
    const claims = decodeJwtPayload(accessToken);
    if (
      userError || !userData.user || !claims ||
      claims.sub !== userData.user.id || claims.aal !== "aal2"
    ) {
      return jsonResponse({ error: "Admin access with verified MFA is required", code: "ADMIN_MFA_REQUIRED" }, 403, origin);
    }

    const service = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });

    // Only allow users explicitly listed as administrators.
    const { data: admin, error: adminError } = await service
      .from("admin_users")
      .select("user_id")
      .eq("user_id", userData.user.id)
      .maybeSingle();

    if (adminError || !admin) {
      return jsonResponse({ error: "This account is not authorized for MJ administration" }, 403, origin);
    }

    const body = await readJson(request);
    if (!body || !validUuid(body.booking_id)) {
      return jsonResponse({ error: "A valid booking_id is required", code: "INVALID_BOOKING" }, 400, origin);
    }

    const { data, error } = await service.rpc("mj_test_issue_tickets", {
      p_booking_id: body.booking_id,
      p_admin_user_id: userData.user.id,
    });

    if (error) {
      const message = error.message.toLowerCase();
      const status = message.includes("not found") ? 404
        : message.includes("not allowed") ? 403
        : message.includes("already") || message.includes("pending payment") || message.includes("inventory") ? 409
        : 400;
      return jsonResponse({
        error: "Test tickets could not be issued. Check that this is a published test event with a pending booking and no payment activity.",
        code: "TEST_TICKET_ISSUANCE_REJECTED",
      }, status, origin);
    }

    return jsonResponse({ ok: true, result: data }, 200, origin);
  } catch (_error) {
    return jsonResponse({ error: "Test ticket issuance failed", code: "TEST_ISSUANCE_FAILED" }, 500, origin);
  }
});
