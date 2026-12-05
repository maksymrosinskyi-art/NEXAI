export function validatePreCheckout(order, query) {
  return Boolean(
    order &&
    order.status === "pending" &&
    String(order.user_id) === String(query.from?.id) &&
    query.currency === "XTR" &&
    Number(query.total_amount) === Number(order.amount)
  );
}

export function resolveSuccessfulPaymentProduct(order, prior, payment, userId) {
  const candidate = order || (payment.is_recurring ? prior : null);
  if (!candidate?.product) return null;
  if (order && String(order.user_id) !== String(userId)) return null;
  if (Number(candidate.amount) !== Number(payment.total_amount)) return null;
  if (!order && (!payment.is_recurring || candidate.product !== "premium")) return null;
  if (!["premium", "credits_100", "credits_500"].includes(candidate.product)) return null;
  return candidate.product;
}

export function wasPaymentInserted(batchResults) {
  return Number(batchResults?.[0]?.meta?.changes || 0) > 0;
}

export function shouldRevokePremium(currentUntil, refundedUntil) {
  if (!currentUntil || !refundedUntil) return false;
  const current = Date.parse(String(currentUntil).replace(" ", "T") + (String(currentUntil).includes("Z") ? "" : "Z"));
  const refunded = Date.parse(String(refundedUntil).replace(" ", "T") + (String(refundedUntil).includes("Z") ? "" : "Z"));
  return Number.isFinite(current) && Number.isFinite(refunded) && current <= refunded;
}
