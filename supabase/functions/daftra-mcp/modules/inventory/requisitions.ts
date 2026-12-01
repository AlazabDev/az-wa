import { callDaftra } from "../../daftra-client.ts";
import { isObject } from "../../types.ts";
import type { Operation, Dict } from "../../types.ts";
export const operationIds = [
  "get_requisitions",
  "post_requisitions",
  "get_requisitions_id",
  "put_requisitions_id",
  "delete_requisitions_id",
  "get_requisitions_trigger_update_id"
] as const;
const supported = new Set<string>(operationIds);
export function supports(id:string):boolean {return supported.has(id)}

const REQUISITION_FIELDS = new Set([
  "type", "order_type", "store_id", "to_store_id", "date", "currency_code",
  "journal_account_id", "number", "notes", "attachment", "draft",
]);
const ITEM_FIELDS = new Set([
  "id", "product_id", "quantity", "unit_price", "cost_center_id", "lot", "expiry_date", "serials",
]);

function allowListedObject(value: unknown, allowed: Set<string>, label: string): Dict {
  if (!isObject(value)) throw new Error(`${label} must be an object`);
  const result: Dict = {};
  for (const [key, fieldValue] of Object.entries(value)) {
    if (!allowed.has(key)) throw new Error(`Unsupported ${label} field: ${key}`);
    result[key] = fieldValue;
  }
  if (Object.keys(result).length === 0) throw new Error(`${label} has no supported fields`);
  return result;
}

function sanitizeRequisitionUpdate(body: unknown): Dict {
  if (!isObject(body)) throw new Error("Requisition update body must be an object");
  const result: Dict = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "Requisition") {
      result[key] = allowListedObject(value, REQUISITION_FIELDS, "Requisition");
    } else if (key === "RequisitionItem") {
      if (!Array.isArray(value)) throw new Error("RequisitionItem must be an array");
      result[key] = value.map((item, index) =>
        allowListedObject(item, ITEM_FIELDS, `RequisitionItem[${index}]`),
      );
    } else {
      throw new Error(`Unsupported requisition update section: ${key}`);
    }
  }
  if (Object.keys(result).length === 0) throw new Error("Requisition update body is empty");
  return result;
}

export async function execute(operation:Operation, args:Dict) {
 if (!supports(operation.id)) throw new Error("Operation not registered in this module: " + operation.id);
 const safeArgs = operation.m.toUpperCase() === "PUT"
   ? { ...args, body: sanitizeRequisitionUpdate(args.body) }
   : args;
 return await callDaftra(operation,safeArgs);
}
