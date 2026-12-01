import { callDaftra } from "../../daftra-client.ts";
import { isObject } from "../../types.ts";
import type { Operation, Dict } from "../../types.ts";
export const operationIds = [
  "get_client_attendance_log_list_1",
  "get_client_attendance_log_id_1",
  "post_client_attendance_log",
  "delete_delete_client_attendance_log_1"
] as const;
const supported = new Set<string>(operationIds);
export function supports(id:string):boolean {return supported.has(id)}

function sanitizeAttendanceLog(body: unknown): Dict {
 if (!isObject(body)) throw new Error("Attendance log body must be an object");
 const allowed = new Set(["client_id", "added_by", "time"]);
 const safeBody: Dict = {};
 for (const [key, value] of Object.entries(body)) {
  if (!allowed.has(key)) throw new Error(`Unsupported attendance log field: ${key}`);
  safeBody[key] = value;
 }
 if (Object.keys(safeBody).length === 0) throw new Error("Attendance log body is empty");
 return safeBody;
}

export async function execute(operation:Operation, args:Dict) {
 if (!supports(operation.id)) throw new Error("Operation not registered in this module: " + operation.id);
 const safeArgs = operation.id === "post_client_attendance_log"
  ? { ...args, body: sanitizeAttendanceLog(args.body) }
  : args;
 return await callDaftra(operation,safeArgs);
}
