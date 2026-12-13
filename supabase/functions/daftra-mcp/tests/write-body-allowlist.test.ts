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

Deno.test("selected Daftra write bodies reject unapproved fields or fail closed", () => {
  const selectedOperations = [
    "post_purchase_debit_note",
    "post_treasuries_format",
    "put_treasuries_id_format",
    "post_incomes_format",
    "put_incomes_id_format",
    "post_expenses_format",
    "put_expenses_id_format",
    "post_credit_charge",
    "post_department",
    "post_leave_application",
    "put_leave_application_ID",
    "post_employee_asset",
    "post_attendance_log",
    "post_designation",
    "put_work_orders_id_format",
    "put_suppliers_id_format",
    "put_purchase_orders_id_format",
    "put_department_id",
    "put_invoice_appointments_id_format",
    "put_employee_asset_id",
    "put_designation_id",
    "post_time_tracking_format",
    "post_invoices",
    "put_estimates_id_format",
    "put_purchase_invoices_id_format",
    "put_cost_center_ID",
    "post_stock_transactions_format",
    "put_employment_type_id",
    "post_product_bundle",
    "put_le_workflow_type_entity_workflow_id_record_id",
    "post_package",
    "post_categories_update_display_order_type_format",
    "post_sales_orders_convert_to_invoice_id_format",
    "put_estimate_appointments_id_format",
    "put_credit_notes_id_format",
    "put_invoices_edit_subscription_id_format",
    "put_journal_cats_id_format",
    "post_brand",
    "put_invoice_payments_id_format",
  ];

  for (const operationId of selectedOperations) {
    try {
      sanitizeDaftraWriteBody(operationById(operationId), { unapproved_admin_field: true });
      throw new Error(`${operationId} accepted an unapproved field`);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !/Unsupported field|Unsupported category display-order position|No trusted Daftra body schema|has an invalid value/.test(error.message)
      ) {
        throw error;
      }
    }
  }
});

Deno.test("Daftra workflow creation restricts top-level and dynamic custom fields", () => {
  const operation = operationById("post_le_workflow_type_entity_workflow_id");
  const clean = sanitizeDaftraWriteBody(
    operation,
    {
      title: "Inspection",
      "le_workflow-type-entity-56_custom_data": { inspection_code: "A-12", approved: true },
    },
    { workflow_id: "56" },
  );
  if (JSON.stringify(clean) !== JSON.stringify({
    title: "Inspection",
    "le_workflow-type-entity-56_custom_data": { inspection_code: "A-12", approved: true },
  })) {
    throw new Error("Documented workflow fields were not preserved");
  }

  expectRejected(
    () => sanitizeDaftraWriteBody(
      operation,
      { title: "Inspection", is_admin: true },
      { workflow_id: "56" },
    ),
    "Unsupported field",
  );
  const unsafeCustomData = JSON.parse(
    '{"le_workflow-type-entity-56_custom_data":{"__proto__":"blocked"}}',
  ) as Record<string, unknown>;
  expectRejected(
    () => sanitizeDaftraWriteBody(
      operation,
      unsafeCustomData,
      { workflow_id: "56" },
    ),
    "Unsupported workflow custom field",
  );
  expectRejected(
    () => sanitizeDaftraWriteBody(
      operation,
      { "le_workflow-type-entity-57_custom_data": { field: "value" } },
      { workflow_id: "56" },
    ),
    "Unsupported workflow custom-data field",
  );
});

Deno.test("Daftra category display-order accepts only numeric positions and category ids", () => {
  const clean = sanitizeDaftraWriteBody(
    operationById("post_categories_update_display_order_type_format"),
    { "0": 12, "1": 34 },
  );
  if (JSON.stringify(clean) !== JSON.stringify({ "0": 12, "1": 34 })) {
    throw new Error("Documented category order values were not preserved");
  }
  expectRejected(
    () => sanitizeDaftraWriteBody(
      operationById("post_categories_update_display_order_type_format"),
      { arbitrary: 12 },
    ),
    "Unsupported category display-order position",
  );
});