import { createServiceClient, jsonResponse } from "../_shared/mj-common.ts";

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index++) {
    mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return mismatch === 0;
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: { "Cache-Control": "no-store" } });
  }

  const expectedSecret = Deno.env.get("MJ_EXPIRY_CRON_SECRET") ?? "";
  const suppliedSecret = request.headers.get("x-mj-cron-secret") ?? "";
  if (expectedSecret.length < 32 || !constantTimeEqual(suppliedSecret, expectedSecret)) {
    return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase.rpc("mj_expire_bookings", { p_batch_size: 200 });
    if (error) {
      return new Response("Expiry job failed", { status: 500, headers: { "Cache-Control": "no-store" } });
    }

    return new Response(JSON.stringify({ ok: true, expired_count: data }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (_error) {
    return new Response("Expiry job failed", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
});
