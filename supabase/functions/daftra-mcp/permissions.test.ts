import catalog from "./catalog.json" with { type: "json" };
import type { Operation } from "./types.ts";
import { requiredDaftraPermission } from "./permissions.ts";

const operations = catalog as Operation[];

function operationById(id: string): Operation {
  const operation = operations.find((candidate) => candidate.id === id);
  if (!operation) throw new Error(`Missing catalog operation: ${id}`);
  return operation;
}

Deno.test("selected Daftra financial and HR mutations require organization administration", () => {
  for (const id of [
    "put_leave_application_ID",
    "post_sales_orders_convert_to_invoice_id_format",
    "delete_credit_notes_id_format",
    "delete_purchase_refunds_id_format",
    "post_categories_update_display_order_type_format",
    "post_invoices_add_bulk_refund_receipts_format",
    "put_designation_id",
    "put_employment_type_id",
    "post_invoices",
    "post_treasuries_format",
    "put_treasuries_id_format",
    "post_incomes_format",
    "put_incomes_id_format",
    "post_expenses_format",
    "put_expenses_id_format",
    "post_credit_charge",
    "post_department",
    "post_designation",
    "post_leave_application",
    "post_attendance_log",
    "put_work_orders_id_format",
    "post_le_workflow_type_entity_workflow_id",
    "delete_expenses_id_format",
    "delete_invoice_payments_id_format",
  ]) {
    if (requiredDaftraPermission(operationById(id)) !== "integrations.manage") {
      throw new Error(`${id} does not require integrations.manage`);
    }
  }
});

Deno.test("existing staff and contact permissions remain scoped", () => {
  if (requiredDaftraPermission(operationById("put_employee_asset_id")) !== "users.manage") {
    throw new Error("Employee asset edits must require users.manage");
  }
  if (requiredDaftraPermission(operationById("post_employee_asset")) !== "users.manage") {
    throw new Error("Employee asset creation must require users.manage");
  }
  if (requiredDaftraPermission(operationById("put_suppliers_id_format")) !== null) {
    throw new Error("Supplier permission mapping changed unexpectedly");
  }
});