import type { Operation, Dict, ToolResult } from "./types.ts";
import { isObject, toolResult } from "./types.ts";

/**
 * تنظيف البيانات بازالة الحقول الفارغة والـ null لتوفير التوكنز
 */
function pruneNulls(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(pruneNulls).filter((v) => v !== null && v !== undefined);
  }
  if (isObject(value)) {
    const cleaned: Dict = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === null || v === undefined || v === "") continue;
      // تجاهل الحقول الداخلية التخطيطية غير الضرورية لدفترة
      if (["layout_id", "pos_shift_id", "created_by"].includes(k) && !v) continue;
      cleaned[k] = pruneNulls(v);
    }
    return cleaned;
  }
  return value;
}

/**
 * تقليص الكائن لحقول محددة فقط
 */
function pickFields(item: unknown, fields: string[]): unknown {
  if (!isObject(item)) return item;
  const picked: Dict = {};
  for (const field of fields) {
    if (field in item) picked[field] = item[field];
  }
  return picked;
}

/**
 * تحويل السجل لوضع العرض المختصر (Compact Mode)
 */
function makeCompact(data: unknown, fields?: string[]): unknown {
  const pruned = pruneNulls(data);
  if (fields && fields.length > 0) {
    if (Array.isArray(pruned)) return pruned.map((item) => pickFields(item, fields));
    if (isObject(pruned) && Array.isArray((pruned as Dict).data)) {
      return {
        ...(pruned as Dict),
        data: ((pruned as Dict).data as unknown[]).map((item) => pickFields(item, fields)),
      };
    }
    return pickFields(pruned, fields);
  }
  return pruned;
}

function buildUrl(op: Operation, args: Dict): URL {
  const base = Deno.env.get("DAFTRA_BASE_URL") || `https://${Deno.env.get("DAFTRA_SUBDOMAIN") || ""}.daftra.com`;
  const host = new URL(base).hostname;
  if (!/^[a-z0-9-]+\.daftra\.com$/i.test(host)) throw new Error("DAFTRA_BASE_URL must be a tenant on daftra.com");
  const pathArgs = isObject(args.path_params) ? args.path_params : {};
  let path = op.p.replaceAll("{format}", ".json");
  for (const match of path.matchAll(/\{([^}]+)\}/g)) {
    const v = pathArgs[match[1]] ?? pathArgs[match[1].toLowerCase()];
    if ((typeof v !== "string" && typeof v !== "number") || v === "")
      throw new Error(`Missing or invalid path parameter: ${match[1]}`);
    path = path.replace(match[0], encodeURIComponent(String(v)));
  }
  if (!path.startsWith("/") || path.includes("..") || path.includes("{")) throw new Error("Invalid operation path");
  const url = new URL(path.startsWith("/v2/") ? path : `/api2${path}`, `https://${host}`);
  const query = isObject(args.query) ? { ...args.query } : {};

  // حماية التصفح (Pagination Guard) لعمليات الـ GET القوائم
  if (op.m.toUpperCase() === "GET" && !url.pathname.match(/\/\d+\.json$/)) {
    if (!query.limit && !query.per_page) {
      query.limit = 20; // حد افتراضي ذكي
    } else if (Number(query.limit) > 50) {
      query.limit = 50; // حد أقصى لحماية السياق
    }
  }

  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) value.forEach((x) => url.searchParams.append(key + "[]", String(x)));
    else if (["string", "number", "boolean"].includes(typeof value)) url.searchParams.set(key, String(value));
    else throw new Error(`Invalid query parameter: ${key}`);
  }
  return url;
}

const WRITE_BODY_ALLOWLIST_OPERATION_IDS = new Set([
  "post_products_format",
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
  "post_le_workflow_type_entity_workflow_id",
  "post_purchase_debit_note",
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
  "post_taxes_format",
  "put_taxes_id_format",
  "post_bookings_add",
  "post_v2_api_bookings",
  "post_client_payments_format",
  "put_client_payments_id_format",
  "post_categories_update_category_items_type_format",
  "put_time_tracking_id_format",
  "put_treasuries_id_format",
  "put_stock_transactions_id_format",
  "post_stores_format",
  "put_stores_id_format",
  "put_unit_template_id",
  "post_unit_template",
  "post_branch",
  "post_credit_type",
  "post_client_appointments_format",
  "put_client_appointments_id_format",
  "put_estimate_appointments_id_format",
  "put_credit_notes_id_format",
  "put_invoices_edit_subscription_id_format",
  "put_journal_cats_id_format",
  "post_brand",
  "put_invoice_payments_id_format",
  "post_work_order_appointments_format",
  "put_work_order_appointments_id_format",
  "post_work_order_appointments_id_format",
  "post_requisitions",
]);

function sanitizeAgainstSchema(value: unknown, schema: Dict, path: string): unknown {
  if (Array.isArray(schema.allOf)) {
    const mergedProperties: Dict = {};
    const mergedRequired = new Set<string>(
      Array.isArray(schema.required)
        ? schema.required.filter((field): field is string => typeof field === "string")
        : [],
    );
    let mergedType = schema.type;
    for (const component of schema.allOf) {
      if (!isObject(component)) throw new Error(`${path} has an invalid schema`);
      if (typeof component.type === "string") mergedType = component.type;
      if (isObject(component.properties)) Object.assign(mergedProperties, component.properties);
      if (Array.isArray(component.required)) {
        for (const field of component.required) {
          if (typeof field === "string") mergedRequired.add(field);
        }
      }
    }
    return sanitizeAgainstSchema(value, {
      ...schema,
      type: mergedType,
      properties: mergedProperties,
      required: [...mergedRequired],
      allOf: undefined,
    }, path);
  }

  if (value === null && schema.nullable === true) return null;

  const type = schema.type;
  if (type === "object" || isObject(schema.properties)) {
    if (!isObject(value)) throw new Error(`${path} must be an object`);
    const properties = isObject(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required : [];

    for (const field of Object.keys(value)) {
      if (!Object.hasOwn(properties, field) || !isObject(properties[field])) {
        throw new Error(`Unsupported field: ${path}.${field}`);
      }
    }

    for (const field of required) {
      if (typeof field === "string" && !Object.hasOwn(value, field)) {
        throw new Error(`${path}.${field} is required`);
      }
    }

    const result = Object.create(null) as Dict;
    for (const [field, fieldValue] of Object.entries(value)) {
      const fieldSchema = properties[field];
      if (!isObject(fieldSchema)) throw new Error(`Unsupported field: ${path}.${field}`);
      result[field] = sanitizeAgainstSchema(fieldValue, fieldSchema, `${path}.${field}`);
    }
    return result;
  }

  if (type === "array") {
    if (!Array.isArray(value) || !isObject(schema.items)) {
      throw new Error(`${path} must be an array with a defined item schema`);
    }
    return value.map((item, index) => sanitizeAgainstSchema(item, schema.items as Dict, `${path}[${index}]`));
  }

  const validType =
    type === "string"
      ? typeof value === "string"
      : type === "number"
        ? typeof value === "number" && Number.isFinite(value)
        : type === "integer"
          ? typeof value === "number" && Number.isInteger(value)
          : type === "boolean"
            ? typeof value === "boolean"
            : type === "null"
              ? value === null
              : false;
  if (!validType) throw new Error(`${path} has an invalid value`);

  if (Array.isArray(schema.enum) && !schema.enum.some((allowed) => Object.is(allowed, value))) {
    throw new Error(`${path} has an unsupported value`);
  }
  if (typeof value === "string" && typeof schema.maxLength === "number" && value.length > schema.maxLength) {
    throw new Error(`${path} is too long`);
  }
  return value;
}

function sanitizeWorkflowCustomData(value: unknown): Dict {
  if (!isObject(value)) throw new Error("Workflow custom data must be an object");
  const entries = Object.entries(value);
  if (entries.length > 100) throw new Error("Workflow custom data has too many fields");

  const result = Object.create(null) as Dict;
  for (const [field, fieldValue] of entries) {
    if (
      !/^[A-Za-z][A-Za-z0-9_-]{0,127}$/.test(field) ||
      ["__proto__", "prototype", "constructor"].includes(field)
    ) {
      throw new Error(`Unsupported workflow custom field: ${field}`);
    }
    const safeValue =
      fieldValue === null ||
      typeof fieldValue === "string" ||
      typeof fieldValue === "boolean" ||
      (typeof fieldValue === "number" && Number.isFinite(fieldValue))
        ? fieldValue
        : Array.isArray(fieldValue) &&
            fieldValue.length <= 100 &&
            fieldValue.every(
              (item) =>
                item === null ||
                typeof item === "string" ||
                typeof item === "boolean" ||
                (typeof item === "number" && Number.isFinite(item)),
            )
          ? fieldValue
          : undefined;
    if (safeValue === undefined) throw new Error(`Invalid workflow custom field value: ${field}`);
    result[field] = safeValue;
  }
  return result;
}

export function sanitizeDaftraWriteBody(
  operation: Operation,
  body: unknown,
  pathParams?: Dict,
): Dict {
  if (!WRITE_BODY_ALLOWLIST_OPERATION_IDS.has(operation.id)) {
    throw new Error("Operation does not use the selected write-body allowlist");
  }
  if (!isObject(body)) throw new Error("Daftra write body must be an object");

  if (operation.id === "post_categories_update_display_order_type_format") {
    const entries = Object.entries(body);
    if (entries.length === 0) throw new Error("Category display order must not be empty");
    const result = Object.create(null) as Dict;
    for (const [position, categoryId] of entries) {
      if (!/^(0|[1-9]\d*)$/.test(position)) {
        throw new Error(`Unsupported category display-order position: ${position}`);
      }
      if (typeof categoryId !== "number" || !Number.isInteger(categoryId) || categoryId < 1) {
        throw new Error(`Invalid category id for position ${position}`);
      }
      result[position] = categoryId;
    }
    return result;
  }

  const bodyDefinition = isObject(operation.body) ? operation.body : null;
  const jsonDefinition = bodyDefinition && isObject(bodyDefinition["application/json"])
    ? bodyDefinition["application/json"]
    : null;
  const schema = jsonDefinition && isObject(jsonDefinition.schema) ? jsonDefinition.schema : null;
  if (!schema) throw new Error("No trusted Daftra body schema is registered for this operation");

  if (operation.id === "post_le_workflow_type_entity_workflow_id") {
    const rawWorkflowId = pathParams?.workflow_id ?? pathParams?.WORKFLOW_ID;
    const workflowId = String(rawWorkflowId ?? "");
    if (!/^[1-9]\d*$/.test(workflowId)) throw new Error("A valid workflow_id path parameter is required");

    const customDataKey = `le_workflow-type-entity-${workflowId}_custom_data`;
    const schemaProperties = isObject(schema.properties) ? schema.properties : {};
    const placeholderKey = Object.keys(schemaProperties).find(
      (field) => field.startsWith("le_workflow-type-entity-") && field.endsWith("_custom_data"),
    );
    const baseProperties: Dict = {};
    for (const [field, fieldSchema] of Object.entries(schemaProperties)) {
      if (field !== placeholderKey) baseProperties[field] = fieldSchema;
    }

    const baseBody = Object.create(null) as Dict;
    let customData: unknown;
    for (const [field, fieldValue] of Object.entries(body)) {
      if (field.startsWith("le_workflow-type-entity-") && field.endsWith("_custom_data")) {
        if (field !== customDataKey || customData !== undefined) {
          throw new Error(`Unsupported workflow custom-data field: ${field}`);
        }
        customData = fieldValue;
      } else {
        baseBody[field] = fieldValue;
      }
    }

    const sanitizedBase = sanitizeAgainstSchema(
      baseBody,
      { ...schema, properties: baseProperties },
      operation.id,
    );
    if (!isObject(sanitizedBase)) throw new Error("Workflow write body must be an object");
    if (customData !== undefined) sanitizedBase[customDataKey] = sanitizeWorkflowCustomData(customData);
    if (Object.keys(sanitizedBase).length === 0) throw new Error("Daftra write body is empty");
    return sanitizedBase;
  }

  const sanitized = sanitizeAgainstSchema(body, schema, operation.id);
  if (!isObject(sanitized) || Object.keys(sanitized).length === 0) {
    throw new Error("Daftra write body is empty");
  }
  return sanitized;
}

export async function callDaftra(op: Operation, args: Dict): Promise<ToolResult> {
  const url = buildUrl(op, args);
  const mode = (Deno.env.get("DAFTRA_AUTH_MODE") || "apikey").toLowerCase();
  const key = mode === "bearer" ? Deno.env.get("DAFTRA_ACCESS_TOKEN") : Deno.env.get("DAFTRA_API_KEY");
  if (!key) return toolResult(`Missing Daftra credential for ${mode}`, true);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (mode === "bearer") headers.Authorization = `Bearer ${key}`;
  else headers.APIKEY = key;

  const timeout = Math.min(120000, Math.max(1000, Number(Deno.env.get("DAFTRA_TIMEOUT") || 60) * 1000));
  const method = op.m.toUpperCase();
  const safeArgs = WRITE_BODY_ALLOWLIST_OPERATION_IDS.has(op.id)
    ? {
        ...args,
        body: sanitizeDaftraWriteBody(
          op,
          args.body,
          isObject(args.path_params) ? args.path_params : undefined,
        ),
      }
    : args;
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return toolResult("Unsupported HTTP method", true);

  const isWrite = method !== "GET" || /update_|convert_to_|activate|\/lock|\/unlock|\/delete\//i.test(op.p);
  if (isWrite && Deno.env.get("ENABLE_WRITE_TOOLS") !== "true")
    return toolResult("Write tools disabled by ENABLE_WRITE_TOOLS", true);
  if (isWrite && Deno.env.get("DRY_RUN") === "true")
    return toolResult({ dry_run: true, method, url: url.toString(), body: safeArgs.body }, false);

  try {
    let payload: string | undefined;
    if (method !== "GET" && safeArgs.body !== undefined) {
      if (op.p === "/v2/oauth/token") {
        const form = new URLSearchParams();
        for (const [k, v] of Object.entries(safeArgs.body as Dict)) form.set(k, String(v));
        payload = form.toString();
        headers["Content-Type"] = "application/x-www-form-urlencoded";
      } else {
        payload = JSON.stringify(safeArgs.body);
        headers["Content-Type"] = "application/json";
      }
    }

    const res = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
    });

    const raw = await res.text();
    let data: unknown = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      /* text response */
    }

    // تطبيق تقليص استهلاك السياق (Compact / Fields Filter)
    const view = typeof args.view === "string" ? args.view : "compact";
    const fields = Array.isArray(args.fields) ? (args.fields as string[]) : undefined;

    const processedData = view === "full" ? data : makeCompact(data, fields);

    const output = JSON.stringify({ status: res.status, data: processedData });
    return toolResult(
      output.length > 80000
        ? { status: res.status, truncated: true, preview: output.slice(0, 80000) }
        : { status: res.status, data: processedData },
      !res.ok
    );
  } catch (e) {
    return toolResult({ error: e instanceof Error ? e.message : String(e) }, true);
  }
}
