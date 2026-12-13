import type { Operation } from "./types.ts";

const PRIVILEGED_WRITE_OPERATION_IDS = new Set([
  "delete_journal_cats_id_format",
  "delete_journals_id_format",
  "get_bookings_convert_to_invoice_bookingId",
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
  "post_sales_orders_convert_to_invoice_id_format",
  "delete_credit_notes_id_format",
  "delete_purchase_refunds_id_format",
  "post_categories_update_display_order_type_format",
  "post_invoices_add_bulk_refund_receipts_format",
  "delete_invoice_payments_id_format",
  "put_leave_application_ID",
  "put_designation_id",
  "put_employment_type_id",
  "delete_expenses_id_format",
]);

export function requiredDaftraPermission(operation: Operation): string | null {
  const moduleName = operation.module.toLowerCase();
  const method = operation.m.toUpperCase();

  if (PRIVILEGED_WRITE_OPERATION_IDS.has(operation.id)) return "integrations.manage";
  if (moduleName.startsWith("staff/") && (method !== "GET" || operation.id.includes("send_login_details"))) {
    return "users.manage";
  }
  if (moduleName.startsWith("clients/") && method !== "GET") return "contacts.manage";
  if (moduleName.startsWith("hr/employee-asset/") && method !== "GET") return "users.manage";
  if (
    (moduleName.startsWith("multi-entity-request/") || moduleName.startsWith("payment-gateways/")) &&
    method !== "GET"
  ) {
    return "integrations.manage";
  }
  if (moduleName.startsWith("work-orders/") && method === "DELETE") return "integrations.manage";
  return null;
}