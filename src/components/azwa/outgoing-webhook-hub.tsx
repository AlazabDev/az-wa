import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import {
  createOutgoingWebhook, loadOutgoingWebhookHub, manageOutgoingWebhook, OUTGOING_EVENT_TYPES,
} from "@/lib/meta/webhook-admin.functions";

const labels: Record<string, string> = {
  messages: "الرسائل وحالات التسليم", message_template_status_update: "حالة القوالب",
  message_template_quality_update: "جودة القوالب", message_template_category_update: "تصنيف القوالب",
  phone_number_quality_update: "جودة الرقم", phone_number_name_update: "اسم الرقم",
  account_update: "تغييرات الحساب", account_alerts: "تنبيهات الحساب",
  account_review_update: "مراجعة الحساب", business_capability_update: "إمكانات الأعمال",
  security: "الأمان", flows: "WhatsApp Flows", "webhook.test": "اختبار الاتصال",
};
const stateLabels: Record<string, string> = {
  pending: "في الانتظار", sending: "جارٍ الإرسال", delivered: "تم التسليم", failed: "فشل المحاولة",
};

export function OutgoingWebhookHub() {
  const list = useServerFn(loadOutgoingWebhookHub);
  const create = useServerFn(createOutgoingWebhook);
  const manage = useServerFn(manageOutgoingWebhook);
  const qc = useQueryClient();
  const key = ["outgoing-webhook-hub"];
  const query = useQuery({ queryKey: key, queryFn: () => list({ data: {} }), refetchInterval: 10000 });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [events, setEvents] = useState<string[]>(["messages"]);
  const endpoints = query.data?.endpoints ?? [];
  const deliveries = query.data?.deliveries ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  async function save() {
    setBusy(true);
    try {
      await create({ data: { name, url, secret, events } });
      setName(""); setUrl(""); setSecret(""); setEvents(["messages"]); setOpen(false);
      await refresh();
      toast.success("تم حفظ الاشتراك. فعّله عندما يكون النظام المستقبل جاهزًا.");
    } catch { toast.error("تعذر الحفظ. تحقق من الرابط والأحداث والصلاحيات."); }
    finally { setBusy(false); }
  }
  async function act(id: string, action: "enable" | "disable" | "test") {
    setBusy(true);
    try {
      await manage({ data: { id, action } });
      await refresh();
      toast.success(action === "test" ? "أضيف الاختبار إلى طابور الإرسال" : "تم تحديث الاشتراك");
    } catch { toast.error("تعذر تنفيذ الإجراء. تحقق من الإعدادات والصلاحيات."); }
    finally { setBusy(false); }
  }

  return (
    <section dir="rtl" className="space-y-4 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">مركز الربط بالأنظمة الخارجية</h2>
          <p className="text-sm text-muted-foreground">اشتراكات صادرة لأحداث واتساب الخاصة بالمؤسسة، مع سجل التسليم وإعادة المحاولة.</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void refresh()}>تحديث</Button>
          {query.data?.canManage && <Button size="sm" disabled={busy} onClick={() => setOpen(!open)}>اشتراك جديد</Button>}
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["الاشتراكات", endpoints.length],
          ["الاشتراكات النشطة", endpoints.filter((row) => row.is_enabled).length],
          ["تم التسليم (آخر 100 عملية)", deliveries.filter((row) => row.status === "delivered").length],
        ].map(([label, count]) => (
          <div key={label} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold">{query.isPending || query.isError ? "—" : count}</p></div>
        ))}
      </div>
      {query.isError && <p role="alert" className="text-sm text-destructive">تعذر تحميل بيانات المركز.</p>}
      {open && query.data?.canManage && (
        <form className="space-y-3 rounded-lg border p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label className="block text-sm">اسم النظام<Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} /></label>
          <label className="block text-sm">رابط استقبال النظام<Input dir="ltr" type="url" value={url} onChange={(e) => setUrl(e.target.value)} required placeholder="https://" /></label>
          <label className="block text-sm">مفتاح توقيع مستقل (32 حرفًا على الأقل)
            <Input dir="ltr" type="password" autoComplete="new-password" minLength={32} maxLength={256} value={secret} onChange={(e) => setSecret(e.target.value)} required />
          </label>
          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">الأحداث المشترك بها</legend>
            {OUTGOING_EVENT_TYPES.map((event) => (
              <label key={event} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={events.includes(event)} onChange={(e) => setEvents((old) => e.target.checked ? [...old, event] : old.filter((x) => x !== event))} />
                {labels[event] ?? event}
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">الاشتراك يشمل جميع أرقام المؤسسة ويُحفظ غير نشط. لا تُفعّله إلا لجهة مخوّلة باستقبال هذه الأحداث.</p>
          <Button type="submit" size="sm" disabled={busy || !events.length}>حفظ الاشتراك</Button>
        </form>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">الاشتراكات الصادرة</h3>
        {!query.isPending && !query.isError && !endpoints.length && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">لا توجد اشتراكات صادرة.</p>}
        {endpoints.map((endpoint) => (
          <div key={endpoint.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
            <div className="min-w-0">
              <p className="font-medium">{endpoint.name} <span className={endpoint.is_enabled ? "text-emerald-600 text-xs" : "text-muted-foreground text-xs"}>{endpoint.is_enabled ? "نشط" : "متوقف"}</span></p>
              <p dir="ltr" className="break-all text-xs text-muted-foreground">{endpoint.target_url}</p>
              <p className="mt-1 text-xs">{endpoint.events.map((event) => labels[event] ?? event).join("، ")}</p>
            </div>
            {query.data?.canManage && <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(endpoint.id, endpoint.is_enabled ? "disable" : "enable")}>{endpoint.is_enabled ? "إيقاف" : "تفعيل"}</Button>
              <Button size="sm" variant="outline" disabled={busy || !endpoint.is_enabled} onClick={() => void act(endpoint.id, "test")}>اختبار</Button>
            </div>}
          </div>
        ))}
      </div>
      <div className="overflow-x-auto">
        <h3 className="mb-2 text-sm font-semibold">سجل التسليم — آخر 100 عملية</h3>
        <table className="w-full text-sm">
          <thead className="text-muted-foreground"><tr>{["النظام", "الحدث", "الحالة", "المحاولة", "HTTP", "الوقت"].map((label) => <th key={label} className="whitespace-nowrap border-b p-2 text-right font-medium">{label}</th>)}</tr></thead>
          <tbody>
            {deliveries.map((delivery) => (
              <tr key={delivery.id} className="border-b">
                <td className="p-2">{endpoints.find((ep) => ep.id === delivery.outgoing_webhook_id)?.name ?? "—"}</td>
                <td className="p-2">{labels[delivery.event_type] ?? delivery.event_type}</td>
                <td className={"p-2 " + (delivery.status === "delivered" ? "text-emerald-600" : delivery.status === "failed" ? "text-destructive" : "")}>{stateLabels[delivery.status] ?? delivery.status}</td>
                <td className="p-2">{delivery.attempt}</td><td className="p-2">{delivery.http_status ?? "—"}</td>
                <td className="whitespace-nowrap p-2">{new Date(delivery.created_at).toLocaleString("ar-EG")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!query.isPending && !query.isError && !deliveries.length && <p className="p-4 text-sm text-muted-foreground">لا توجد محاولات تسليم مسجلة.</p>}
      </div>
      <p className="text-xs text-muted-foreground" dir="ltr">POST JSON · X-AZWA-Signature: t=timestamp,v1=HMAC-SHA256(timestamp.rawBody) · X-AZWA-Delivery-ID</p>
    </section>
  );
}
