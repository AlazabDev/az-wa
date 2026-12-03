import catalog from "../catalog.json" with { type: "json" };
import { sanitizeDaftraWriteBody } from "../daftra-client.ts";
import type { Operation } from "../types.ts";

const operations = catalog as Operation[];

function operationById(id: string): Operation {
  const operation = operations.find((candidate) => candidate.id === id);
  if (!operation) throw new Error(`Missing catalog operation: ${id}`);
  return operation;
}

function expectRejected(run: () => unknown, expectedText: string) {
  try {
    run();
  } catch (error) {
    if (error instanceof Error && error.message.includes(expectedText)) return;
    throw error;
  }
  throw new Error(`Expected rejection containing: ${expectedText}`);
}

Deno.test("Daftra product creation keeps documented fields and strips nothing silently", () => {
  const clean = sanitizeDaftraWriteBody(operationById("post_products_format"), {
    Product: { name: "Service item", unit_price: 25 },
  });
  if (JSON.stringify(clean) !== JSON.stringify({ Product: { name: "Service item", unit_price: 25 } })) {
    throw new Error("Documented product fields were not preserved");
  }
});

Deno.test("Daftra writes reject fields absent from the operation schema", () => {
  expectRejected(
    () => sanitizeDaftraWriteBody(operationById("post_products_format"), {
      Product: { name: "Service item", is_admin: true },
    }),
    "Unsupported field",
  );
});

Deno.test("Daftra writes reject prototype-named payload fields", () => {
  const body = JSON.parse('{"Product":{"name":"Service item","__proto__":{"is_admin":true}}}');
  expectRejected(
    () => sanitizeDaftraWriteBody(operationById("post_products_format"), body),
    "Unsupported field",
  );
});

Deno.test("Daftra writes reject arbitrary fields in open-ended nested objects", () => {
  expectRejected(
    () => sanitizeDaftraWriteBody(operationById("post_client_appointments_format"), {
      ClientAppointment: { item_id: 512, date: "2026-07-01 10:00:00", recurring: 1 },
      RecurringAppointment: { tenant_id: "other-tenant" },
    }),
    "Unsupported field",
  );
});

Deno.test("Daftra category-item write rejects bodies without a documented field allowlist", () => {
  expectRejected(
    () => sanitizeDaftraWriteBody(operationById("post_categories_update_category_items_type_format"), {
      category_id: 12,
      is_admin: true,
    }),
    "Unsupported field",
  );
});

Deno.test("Daftra writes enforce required fields and declared primitive types", () => {
  expectRejected(
    () => sanitizeDaftraWriteBody(operationById("post_products_format"), {
      Product: { unit_price: "25" },
    }),
    "name is required",
  );
});