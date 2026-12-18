#!/usr/bin/env node
/**
 * سكربت فحص ومقارنة أسرار الكود مع سوبابيس (نسخة مصححة ومحدثة)
 */

import { rpc, rest, supabaseConfigFromEnv } from "./lib/supabase-rest.mjs";

const CODEBASE_REQUIREMENTS = {
  VAULT_SECRETS: [
    { key: "NEXTCLOUD_APP_PASSWORD", required: true, desc: "كلمة مرور تطبيق التخزين السحابي" },
    { key: "AZWA_CRON_SECRET", required: true, desc: "توكن حماية المهام الدورية والكرون" },
    { key: "AZWA_CRON_SECRET_PREVIOUS", required: false, desc: "توكن التناوب الزمني للكرون (اختياري)" },
    { key: "LOVABLE_API_KEY", required: false, desc: "مفتاح بوابة الذكاء الاصطناعي" },
  ],
  SYSTEM_SETTINGS: [
    { key: "NEXTCLOUD_URL", required: true, desc: "رابط خدمة التخزين السحابي WebDAV" },
    { key: "NEXTCLOUD_USER", required: true, desc: "اسم مستخدم التخزين السحابي" },
    { key: "NEXTCLOUD_BASE_FOLDER", required: false, desc: "مجلد تخزين الوسائط الأساسي" },
    { key: "META_GRAPH_VERSION", required: false, desc: "إصدار Meta Graph API" },
    { key: "META_WEBHOOK_PUBLIC_URL", required: false, desc: "الرابط العام لويبهوك ميتا" },
    { key: "PUBLIC_APP_URL", required: false, desc: "الرابط الأساسي للتطبيق" },
    { key: "LOCAL_STORAGE_DIR", required: false, desc: "مجلد التخزين المحلي المؤقت" },
  ],
  META_CREDENTIALS: [
    { key: "META_SYSTEM_USER_TOKEN", type: "system_user_token", required: true, desc: "رمز وصول مستخدم النظام في ميتا" },
    { key: "META_APP_SECRET", type: "app_secret", required: true, desc: "سر تطبيق ميتا للتحقق من التوقيع" },
    { key: "META_WEBHOOK_VERIFY_TOKEN", type: "verify_token", required: true, desc: "توكن التحقق من ويبهوك ميتا" },
    { key: "META_APP_ID", type: "meta_app", required: false, desc: "معرّف تطبيق ميتا النشط" },
  ],
};

async function main() {
  console.log("================================================================================");
  console.log("🔍 فحص ومقارنة أسرار الكود مع المسجل في سوبابيس (AzWA Secret Audit)");
  console.log("================================================================================\n");

  const config = supabaseConfigFromEnv();

  // 1. جلب إعدادات التشغيل العامة والأسرار من سوبابيس
  let supabaseSettings = new Map();
  try {
    const rows = (await rpc(config, "backend_runtime_setting_status", {})) ?? [];
    for (const row of rows) {
      supabaseSettings.set(row.key, { isSecret: row.is_secret, description: row.description });
    }
  } catch (error) {
    console.error(`❌ تعذر قراءة runtime settings: ${error.message}`);
    process.exit(1);
  }

  // 2. فحص بيانات اعتماد ميتا النشطة باستخدام عمود status الصحيح
  let activeCredTypes = new Set();
  let hasActiveMetaApp = false;
  try {
    const credRes = await rest(config, "meta_credentials?select=id,credential_type,status&status=eq.active");
    const creds = await credRes.json();
    if (Array.isArray(creds)) {
      for (const c of creds) activeCredTypes.add(c.credential_type);
    }

    const appRes = await rest(config, "meta_apps?select=id,meta_app_id,status&status=eq.active");
    const apps = await appRes.json();
    if (Array.isArray(apps) && apps.length > 0) {
      hasActiveMetaApp = true;
    }
  } catch (e) {
    console.error(`تحذير أثناء فحص جداول ميتا: ${e.message}`);
  }

  let totalRequired = 0;
  let totalMissing = 0;

  // 3. أسرار Vault المشفرة
  console.log("🔐 [1] أسرار Supabase Vault المشفرة (Secrets):");
  console.log("--------------------------------------------------------------------------------");
  for (const item of CODEBASE_REQUIREMENTS.VAULT_SECRETS) {
    if (item.required) totalRequired++;
    const exists = supabaseSettings.has(item.key);
    const status = exists ? "✅ موجود ومشفر" : (item.required ? "❌ مفقود (مطلوب)" : "⚠️ غير معين (اختياري)");
    if (!exists && item.required) totalMissing++;
    console.log(`  ${item.key.padEnd(28)} | ${status.padEnd(20)} | ${item.desc}`);
  }

  // 4. إعدادات system_settings العامة
  console.log("\n⚙️  [2] إعدادات النظام العامة في سوبابيس (system_settings):");
  console.log("--------------------------------------------------------------------------------");
  for (const item of CODEBASE_REQUIREMENTS.SYSTEM_SETTINGS) {
    if (item.required) totalRequired++;
    const exists = supabaseSettings.has(item.key);
    const status = exists ? "✅ موجود" : (item.required ? "❌ مفقود (مطلوب)" : "ℹ️ يعتمد على القيمة الافتراضية");
    if (!exists && item.required) totalMissing++;
    console.log(`  ${item.key.padEnd(28)} | ${status.padEnd(20)} | ${item.desc}`);
  }

  // 5. بيانات اعتماد Meta
  console.log("\n📱 [3] بيانات اعتماد ميتا (Meta App & Vault Credentials):");
  console.log("--------------------------------------------------------------------------------");
  for (const item of CODEBASE_REQUIREMENTS.META_CREDENTIALS) {
    if (item.required) totalRequired++;
    const exists = item.type === "meta_app" ? hasActiveMetaApp : activeCredTypes.has(item.type);
    const status = exists ? "✅ مسجل ونشط" : "❌ غير مسجل";
    if (!exists && item.required) totalMissing++;
    console.log(`  ${item.key.padEnd(28)} | ${status.padEnd(20)} | ${item.desc}`);
  }

  console.log("\n================================================================================");
  if (totalMissing === 0) {
    console.log(`🎉 النتيجة: جميع الأسرار والإعدادات المطلوبة (${totalRequired}) مكتملة ومطابقة 100%!`);
  } else {
    console.log(`⚠️  تنبيه: يوجد ${totalMissing} إعداد مطلوب غير مكتمل.`);
  }
  console.log("================================================================================");

  process.exit(totalMissing > 0 ? 1 : 0);
}

main().catch(console.error);
