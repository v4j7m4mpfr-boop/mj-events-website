import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  corsHeaders,
  getServiceRoleKey,
  isAllowedOrigin,
  jsonResponse,
  readJson,
  verifyTurnstile,
} from "./security.ts";

export { jsonResponse, readJson, verifyTurnstile };
export type { SupabaseClient };

export type RequestGuard = {
  origin: string | null;
  response: Response | null;
};

export function guardBrowserRequest(request: Request): RequestGuard {
  const origin = request.headers.get("origin") ?? "";

  if (!origin || !isAllowedOrigin(origin)) {
    return {
      origin: null,
      response: new Response("Forbidden", {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      }),
    };
  }

  if (request.method === "OPTIONS") {
    return {
      origin,
      response: new Response("ok", { status: 200, headers: corsHeaders(origin) }),
    };
  }

  if (request.method !== "POST") {
    return {
      origin,
      response: jsonResponse({ error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, 405, origin),
    };
  }

  return { origin, response: null };
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL");
  const key = getServiceRoleKey();

  if (!url || !key) {
    throw new Error("Supabase service configuration is missing");
  }

  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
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

export type AdminContext = {
  userId: string;
  client: SupabaseClient;
};

export async function requireMfaAdmin(request: Request): Promise<AdminContext | null> {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const accessToken = match[1].trim();
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = createServiceClient();

  if (!url || !anonKey || !accessToken) return null;

  // getUser() validates the JWT with Supabase Auth. Only after that do we
  // inspect its signed AAL claim and compare its subject with the verified user.
  const authClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });

  const { data, error } = await authClient.auth.getUser(accessToken);
  if (error || !data.user) return null;

  const claims = decodeJwtPayload(accessToken);
  if (!claims || claims.sub !== data.user.id || claims.aal !== "aal2") return null;

  // The existing admin_users table is the allowlist. The service-role query
  // bypasses RLS only after the user's JWT has been validated and AAL2 checked.
  const { data: allowlisted, error: allowlistError } = await service
    .from("admin_users")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle();

  if (allowlistError || !allowlisted) return null;

  return { userId: data.user.id, client: service };
}

export function normalizePhone(value: string): string {
  return value.replace(/\D/g, "");
}

export function validUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function safeMjRpcError(message: string, fallbackCode: string): {
  status: number;
  code: string;
  message: string;
} {
  const value = message.toLowerCase();

  if (value.includes("not found")) {
    return { status: 404, code: "NOT_FOUND", message: "The requested record was not found." };
  }
  if (
    value.includes("out of stock") || value.includes("not enough tickets") ||
    value.includes("unavailable") || value.includes("not available") || value.includes("sales have ended") ||
    value.includes("sales have not started")
  ) {
    return { status: 409, code: "TICKETS_UNAVAILABLE", message: "These tickets are not available now." };
  }
  if (value.includes("idempotency") || value.includes("already been used")) {
    return { status: 409, code: "REQUEST_CONFLICT", message: "This request conflicts with an earlier request." };
  }
  if (value.includes("expired") || value.includes("not awaiting") || value.includes("already been reviewed")) {
    return { status: 409, code: "BOOKING_STATE_CONFLICT", message: "This booking is no longer in the required state." };
  }
  if (value.includes("payment method")) {
    return { status: 409, code: "PAYMENT_METHOD_UNAVAILABLE", message: "This payment method is not available." };
  }
  if (value.includes("proof")) {
    return { status: 400, code: "PAYMENT_PROOF_INVALID", message: "The payment proof could not be verified." };
  }
  if (value.includes("amount")) {
    return { status: 400, code: "PAYMENT_AMOUNT_INVALID", message: "The payment amount is invalid." };
  }
  if (value.includes("invalid") || value.includes("required") || value.includes("must be")) {
    return { status: 400, code: "INVALID_REQUEST", message: "Some submitted information is invalid." };
  }

  return { status: 400, code: fallbackCode, message: "The request could not be completed." };
}
