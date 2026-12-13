import {
  guardBrowserRequest,
  jsonResponse,
  readJson,
  requireMfaAdmin,
  safeMjRpcError,
  validUuid,
} from "../_shared/mj-common.ts";

Deno.serve(async (request: Request): Promise<Response> => {
  const guard = guardBrowserRequest(request);
  if (guard.response) return guard.response;
  const origin = guard.origin!;

  try {
    const admin = await requireMfaAdmin(request);
    if (!admin) {
      return jsonResponse({ error: "Admin access with verified MFA is required", code: "ADMIN_MFA_REQUIRED" }, 403, origin);
    }

    const body = await readJson(request);
    if (!body) return jsonResponse({ error: "Invalid request body", code: "INVALID_JSON" }, 400, origin);

    const qrToken = body.qr_token;
    const gateLabel = typeof body.gate_label === "string" ? body.gate_label.trim() : "";
    if (!validUuid(qrToken) || gateLabel.length > 100) {
      return jsonResponse({ error: "Ticket scan details are invalid", code: "INVALID_CHECKIN" }, 400, origin);
    }

    const { data, error } = await admin.client.rpc("mj_checkin_ticket", {
      p_qr_token: qrToken,
      p_admin_user_id: admin.userId,
      p_gate_label: gateLabel || null,
    });

    if (error) {
      const safe = safeMjRpcError(error.message, "CHECKIN_FAILED");
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status, origin);
    }

    return jsonResponse({ ok: true, ticket: data }, 200, origin);
  } catch (_error) {
    return jsonResponse({ error: "Ticket check-in failed", code: "CHECKIN_FAILED" }, 500, origin);
  }
});
