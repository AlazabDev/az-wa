import {
  sanitizeMagicplanProjectBody,
  sanitizeMagicplanTeamBody,
} from "../magicplan-client.ts";

function assertEqual(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertRejected(run: () => unknown, expected: string) {
  try {
    run();
  } catch (error) {
    if (error instanceof Error && error.message.includes(expected)) return;
    throw error;
  }
  throw new Error(`Expected rejection containing: ${expected}`);
}

Deno.test("Magicplan project updates preserve documented fields", () => {
  const body = sanitizeMagicplanProjectBody("update_project", {
    name: "Warehouse",
    address: { city: "Riyadh", street_number: "12A" },
    custom_fields: [{ id: "field-1", value: ["yes", true, 3] }],
  });
  assertEqual(body, {
    name: "Warehouse",
    address: { city: "Riyadh", street_number: "12A" },
    custom_fields: [{ id: "field-1", value: ["yes", true, 3] }],
  });
});

Deno.test("Magicplan project updates reject unlisted fields at every level", () => {
  assertRejected(
    () => sanitizeMagicplanProjectBody("update_project", { name: "Warehouse", is_admin: true }),
    "Unsupported project field: is_admin",
  );
  assertRejected(
    () => sanitizeMagicplanProjectBody("update_project", { address: { internal_id: "secret" } }),
    "Unsupported project address field: internal_id",
  );
  assertRejected(
    () => sanitizeMagicplanProjectBody("update_project", {
      custom_fields: [{ id: "field-1", value: "ok", is_admin: true }],
    }),
    "Unsupported custom_fields[0] field: is_admin",
  );
});

Deno.test("Magicplan team creation accepts only a nonempty name", () => {
  assertEqual(sanitizeMagicplanTeamBody({ name: "Field Operations" }), {
    name: "Field Operations",
  });
  assertRejected(
    () => sanitizeMagicplanTeamBody({ name: "Field Operations", owner: "other-user" }),
    "Unsupported team field: owner",
  );
  assertRejected(
    () => sanitizeMagicplanTeamBody({ name: " " }),
    "nonempty string",
  );
});