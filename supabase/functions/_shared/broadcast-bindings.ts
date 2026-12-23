type Contact = { display_name: string | null; phone_e164: string };
const CONTACT_FIELDS = new Set(["{{contact.name}}", "{{contact.phone}}"]);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function binding(text: string, mapping: Record<string, string>): string {
  if (CONTACT_FIELDS.has(text)) return text;
  const match = text.match(/^\{\{([a-zA-Z0-9_]+)\}\}$/);
  if (match && Object.hasOwn(mapping, match[1]) && CONTACT_FIELDS.has(mapping[match[1]])) {
    return mapping[match[1]];
  }
  throw new Error("Invalid broadcast binding");
}
export function validateBroadcastBindings(components: unknown, mapping: unknown) {
  if (!isObject(mapping) || Object.entries(mapping).some(([key, value]) =>
    !/^[a-zA-Z0-9_]+$/.test(key) || typeof value !== "string" || !CONTACT_FIELDS.has(value))) {
    throw new Error("Invalid broadcast mapping");
  }
  if (components === undefined) return;
  if (!Array.isArray(components)) throw new Error("Invalid template components");
  for (const component of components) {
    if (!isObject(component) || !["header", "body", "button"].includes(String(component.type)) ||
        Object.keys(component).some(k => !["type", "parameters", "sub_type", "index"].includes(k))) {
      throw new Error("Invalid template component");
    }
    if (component.sub_type !== undefined && component.sub_type !== "url") throw new Error("Unsupported button type");
    if (component.index !== undefined && (!Number.isInteger(component.index) || Number(component.index) < 0)) throw new Error("Invalid button index");
    if (component.parameters === undefined) continue;
    if (!Array.isArray(component.parameters)) throw new Error("Invalid template parameters");
    for (const parameter of component.parameters) {
      if (!isObject(parameter) || parameter.type !== "text" || typeof parameter.text !== "string" ||
          Object.keys(parameter).some(k => !["type", "text"].includes(k))) throw new Error("Invalid template parameter");
      binding(parameter.text, mapping as Record<string,string>);
    }
  }
}
export function resolveBroadcastText(text: string, contact: Contact, mapping: Record<string,string>): string {
  return binding(text, mapping) === "{{contact.name}}" ? (contact.display_name ?? "عزيزي العميل") : contact.phone_e164;
}
