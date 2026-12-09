/**
 * UI-only integration directory. Does not contain secret values or claim live connectivity.
 * Paths point to existing AzWA operational routes, not legacy az-edu APIs.
 */
export type IntegrationRoute =
  | "/credentials" | "/meta-app" | "/numbers" | "/wabas"
  | "/webhooks" | "/media" | "/files" | "/health"
  | "/api-logs" | "/automation" | "/settings" | "/infrastructure"
  | "/templates" | "/inbox" | "/contacts";

export type IntegrationDirectoryItem = {
  id: "meta" | "storage" | "automation" | "mcp";
  title: string;
  description: string;
  requiredEnvironmentNames: readonly string[];
  actions: readonly { label: string; to: IntegrationRoute }[];
  availability: "built-in" | "configuration-only";
};

export const INTEGRATION_DIRECTORY: readonly IntegrationDirectoryItem[] = [
  {
    id: "meta",
    title: "Meta WhatsApp Cloud API",
    description: "إدارة تطبيق Meta وأرقام واتساب والاشتراكات والـWebhooks عبر وظائف AzWA الموجودة.",
    requiredEnvironmentNames: ["META_APP_SECRET", "META_SYSTEM_USER_TOKEN", "META_WEBHOOK_VERIFY_TOKEN"],
    actions: [
      { label: "تطبيق Meta", to: "/meta-app" },
      { label: "الأرقام", to: "/numbers" },
      { label: "خطافات الويب", to: "/webhooks" },
      { label: "الفحص الصحي", to: "/health" },
    ],
    availability: "built-in",
  },
  {
    id: "storage",
    title: "Nextcloud",
    description: "تهيئة الأرشفة وفحص اتصال Nextcloud من صفحة Webhooks، واستعراض الوسائط من قسم الوسائط.",
    requiredEnvironmentNames: ["NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD"],
    actions: [
      { label: "اختبار التخزين", to: "/webhooks" },
      { label: "الوسائط", to: "/media" },
      { label: "الملفات", to: "/files" },
    ],
    availability: "built-in",
  },
  {
    id: "automation",
    title: "قوائم الانتظار والأتمتة",
    description: "إدارة الأتمتة من وحدات AzWA الحالية. لا تُدار مفاتيح خدمات أخرى من المتصفح.",
    requiredEnvironmentNames: [],
    actions: [
      { label: "الأتمتة", to: "/automation" },
      { label: "سجل API", to: "/api-logs" },
    ],
    availability: "built-in",
  },
  {
    id: "mcp",
    title: "خدمات MCP الخارجية",
    description: "أسماء متغيرات التكامل مرجع للإعداد فقط؛ لم يُتحقق من وجود اتصال حي لخدمات Daftra أو magicplan أو UberFix.",
    requiredEnvironmentNames: ["MCP_ACCESS_KEY", "DAFTRA_API_KEY", "MAGICPLAN_API_KEY", "UBERFIX_API_KEY"],
    actions: [
      { label: "إعدادات المنصة", to: "/settings" },
      { label: "التشخيص", to: "/health" },
    ],
    availability: "configuration-only",
  },
];

export type HelpEntry = { question: string; answer: string; route: IntegrationRoute; linkLabel: string };
export const AZWA_HELP_ENTRIES: readonly HelpEntry[] = [
  { question: "كيف أربط رقم واتساب جديدًا؟", answer: "افتح أرقام الهواتف واستخدم تسجيل Meta المضمّن. ثم تحقق من حالة الرقم في الفحص الصحي.", route: "/numbers", linkLabel: "أرقام الهواتف" },
  { question: "أين أفحص وصول Webhook؟", answer: "صفحة خطافات الويب تعرض الإعداد والتشخيص وسجل حركة الطلبات بحسب الصلاحيات.", route: "/webhooks", linkLabel: "خطافات الويب" },
  { question: "أين أحفظ مفتاح Meta أو Nextcloud؟", answer: "تُحفظ القيم السرية على الخادم. هذه الواجهة تعرض أسماء المتغيرات وسجلات الاعتمادات المصرّح بها، ولا تكشف قيم التوكنات.", route: "/credentials", linkLabel: "مفاتيح الربط" },
  { question: "كيف أختبر الاتصال بالتخزين؟", answer: "توجد عملية فحص اتصال Nextcloud على صفحة خطافات الويب؛ ظهور اسم المتغير لا يثبت سلامة الاتصال.", route: "/webhooks", linkLabel: "اختبار Nextcloud" },
  { question: "كيف أتحقق من جاهزية الإنتاج؟", answer: "افتح الصحة والتشخيص واطلع على نتائج الاختبارات الفعلية. النتيجة لا تغني عن اختبارات النشر والتكامل.", route: "/health", linkLabel: "الصحة والتشخيص" },
  { question: "هل مجرد حفظ الرقم يفعّل واتساب؟", answer: "لا؛ يجب استكمال الربط المعتمد من Meta والتحقق من اشتراك Webhook وحالة الرقم وصلاحيات الإرسال.", route: "/numbers", linkLabel: "الأرقام" },
  { question: "لماذا لا تظهر المحادثات؟", answer: "تحقق من نطاق المحفظة وWABA والرقم وصلاحيات المستخدم، ثم راجع سجل الرسائل وWebhooks. عدم ظهور المحادثات لا يثبت حذفها.", route: "/inbox", linkLabel: "صندوق الوارد" },
  { question: "أين تحفظ قوالب الرسائل؟", answer: "تُعرض قوالب Meta المعتمدة والمتزامنة بحسب WABA. لا يمكن إرسال قالب قيد المراجعة أو غير معتمد.", route: "/templates", linkLabel: "قوالب الرسائل" },
  { question: "هل عرض الوسائط يحذف ملفات Nextcloud؟", answer: "لا؛ مجرد التصفح لا يعني تنفيذ حذف في خدمة التخزين. راجع صلاحيات إدارة الوسائط وسياسات الاحتفاظ قبل أي إزالة.", route: "/media", linkLabel: "الوسائط" },
  { question: "أين سجلات واجهات API؟", answer: "يمكن مراجعة العمليات وأخطاء استدعاءات API من سجل واجهات API وفق الصلاحيات.", route: "/api-logs", linkLabel: "سجل API" },
];

export function searchAzwaHelp(query: string): readonly HelpEntry[] {
  const normalized = query.trim().toLocaleLowerCase();
  return normalized
    ? AZWA_HELP_ENTRIES.filter(({ question, answer, linkLabel }) =>
        [question, answer, linkLabel].some((field) => field.toLocaleLowerCase().includes(normalized)),
      )
    : AZWA_HELP_ENTRIES;
}
