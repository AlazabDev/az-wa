import { callDaftra } from "../../daftra-client.ts";
import { isObject } from "../../types.ts";
import type { Operation, Dict } from "../../types.ts";
export const operationIds = [
  "get_products_format",
  "post_products_format",
  "get_products_id_format",
  "put_products_id_format",
  "delete_products_id_format",
  "get_products_brands_format"
] as const;
const supported = new Set<string>(operationIds);
export function supports(id:string):boolean {return supported.has(id)}

const PRODUCT_FIELDS = new Set([
  "name", "type", "product_code", "barcode", "description", "notes", "unit_price",
  "buy_price", "minimum_price", "profit_margin", "discount", "discount_type", "tax1",
  "tax2", "supplier_id", "brand", "category", "categories_id", "tags", "status",
  "track_stock", "tracking_type", "initial_stock_level", "store_id",
  "low_stock_thershold", "duration_minutes", "availabe_online",
]);
const BUNDLE_FIELDS = new Set(["product_id", "quantity"]);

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

function sanitizeProductUpdate(body: unknown): Dict {
  if (!isObject(body)) throw new Error("Product update body must be an object");
  const result: Dict = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "Product") {
      result[key] = allowListedObject(value, PRODUCT_FIELDS, "Product");
    } else if (key === "ProductBundle") {
      if (!Array.isArray(value)) throw new Error("ProductBundle must be an array");
      result[key] = value.map((item, index) =>
        allowListedObject(item, BUNDLE_FIELDS, `ProductBundle[${index}]`),
      );
    } else {
      throw new Error(`Unsupported product update section: ${key}`);
    }
  }
  if (Object.keys(result).length === 0) throw new Error("Product update body is empty");
  return result;
}

export async function execute(operation:Operation, args:Dict) {
 if (!supports(operation.id)) throw new Error("Operation not registered in this module: " + operation.id);
 const safeArgs = operation.m.toUpperCase() === "PUT"
   ? { ...args, body: sanitizeProductUpdate(args.body) }
   : args;
 return await callDaftra(operation,safeArgs);
}
