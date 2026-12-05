import test from "node:test";
import assert from "node:assert/strict";
import {
  validatePreCheckout,
  resolveSuccessfulPaymentProduct,
  wasPaymentInserted,
  shouldRevokePremium,
} from "../src/payment-logic.js";

test("pre-checkout accepts only matching pending XTR order", () => {
  const order = { user_id: "42", amount: 299, status: "pending" };
  assert.equal(validatePreCheckout(order, { from: { id: 42 }, currency: "XTR", total_amount: 299 }), true);
  assert.equal(validatePreCheckout({ ...order, status: "paid" }, { from: { id: 42 }, currency: "XTR", total_amount: 299 }), false);
  assert.equal(validatePreCheckout(order, { from: { id: 7 }, currency: "XTR", total_amount: 299 }), false);
  assert.equal(validatePreCheckout(order, { from: { id: 42 }, currency: "USD", total_amount: 299 }), false);
  assert.equal(validatePreCheckout(order, { from: { id: 42 }, currency: "XTR", total_amount: 1 }), false);
});

test("successful payment requires matching owner, amount and supported product", () => {
  const order = { user_id: "42", product: "credits_100", amount: 99 };
  const payment = { total_amount: 99, is_recurring: false };
  assert.equal(resolveSuccessfulPaymentProduct(order, null, payment, 42), "credits_100");
  assert.equal(resolveSuccessfulPaymentProduct(order, null, payment, 7), null);
  assert.equal(resolveSuccessfulPaymentProduct({ ...order, amount: 399 }, null, payment, 42), null);
  assert.equal(resolveSuccessfulPaymentProduct({ ...order, product: "unknown" }, null, payment, 42), null);
});

test("only recurring Premium renewal can use the original invoice when order is absent", () => {
  const prior = { product: "premium", amount: 299 };
  assert.equal(resolveSuccessfulPaymentProduct(null, prior, { total_amount: 299, is_recurring: true }, 42), "premium");
  assert.equal(resolveSuccessfulPaymentProduct(null, prior, { total_amount: 299, is_recurring: false }, 42), null);
  assert.equal(resolveSuccessfulPaymentProduct(null, { ...prior, product: "credits_100" }, { total_amount: 299, is_recurring: true }, 42), null);
});

test("duplicate charge insert is not treated as a new payment", () => {
  assert.equal(wasPaymentInserted([{ meta: { changes: 1 } }]), true);
  assert.equal(wasPaymentInserted([{ meta: { changes: 0 } }]), false);
  assert.equal(wasPaymentInserted([]), false);
});

test("refunding an older Premium period does not revoke a newer period", () => {
  assert.equal(shouldRevokePremium("2027-03-01 00:00:00", "2027-02-01 00:00:00"), false);
  assert.equal(shouldRevokePremium("2027-02-01 00:00:00", "2027-02-01 00:00:00"), true);
  assert.equal(shouldRevokePremium("2027-01-01 00:00:00", "2027-02-01 00:00:00"), true);
  assert.equal(shouldRevokePremium(null, "2027-02-01 00:00:00"), false);
});
