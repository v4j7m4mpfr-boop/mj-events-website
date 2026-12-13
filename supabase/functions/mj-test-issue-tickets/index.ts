import {
  guardBrowserRequest,
  jsonResponse,
  readJson,
  requireMfaAdmin,
  validUuid,
} from "../_shared/mj-common.ts";

Deno.serve(async (request: Request): Promise<Response> => {
  const guard = guardBrowserRequest(request);
  if (guard.response) return guard.response;
  const origin = guard.origin!;

  try {
    const admin = await requireMfaAdmin(request);
    if (!admin) {
      return jsonResponse(
        { error: "Admin access with verified MFA is required", code: "ADMIN_MFA_REQUIRED" },
        403,
        origin,
      );
    }

    const body = await readJson(request);
    if (!body || !validUuid(body.booking_id)) {
      return jsonResponse({ error: "A valid booking_id is required", code: "INVALID_BOOKING" }, 400, origin);
    }

    const { data, error } = await admin.client.rpc("mj_test_issue_tickets", {
      p_booking_id: body.booking_id,
      p_admin_user_id: admin.userId,
    });

    if (error) {
      const message = error.message.toLowerCase();
      const status = message.includes("not found") ? 404
        : message.includes("not allowed") ? 403
        : message.includes("already") || message.includes("pending payment") || message.includes("inventory") ? 409
        : 400;
      return jsonResponse(
        { error: "Test tickets could not be issued. Check that this is a published test event and the booking is pending payment." },
        status,
        origin,
      );
    }

    return jsonResponse({ ok: true, result: data }, 200, origin);
  } catch (_error) {
    return jsonResponse({ error: "Test ticket issuance failed", code: "TEST_ISSUANCE_FAILED" }, 500, origin);
  }
});
