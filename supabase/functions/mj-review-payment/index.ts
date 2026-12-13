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

    const paymentId = body.payment_id;
    const decision = body.decision;
    const reviewNote = typeof body.review_note === "string" ? body.review_note.trim() : "";
    if (!validUuid(paymentId) || !["approve", "reject"].includes(String(decision)) || reviewNote.length > 1000) {
      return jsonResponse({ error: "Payment review details are invalid", code: "INVALID_REVIEW" }, 400, origin);
    }

    const { data, error } = await admin.client.rpc("mj_review_payment", {
      p_payment_id: paymentId,
      p_decision: decision,
      p_review_note: reviewNote || null,
      p_admin_user_id: admin.userId,
    });

    if (error) {
      const safe = safeMjRpcError(error.message, "PAYMENT_REVIEW_FAILED");
      return jsonResponse({ error: safe.message, code: safe.code }, safe.status, origin);
    }

    return jsonResponse({ ok: true, result: data }, 200, origin);
  } catch (_error) {
    return jsonResponse({ error: "Payment review failed", code: "PAYMENT_REVIEW_FAILED" }, 500, origin);
  }
});
