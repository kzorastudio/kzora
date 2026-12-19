-- ─────────────────────────────────────────────────────────────────────────────
-- سعر الدولار + إظهار/إخفاء الدولار في المتجر + سجل تعديل الأسعار
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن تماماً: لا يغيّر سعر أي منتج. يضيف إعدادات جديدة وجدولاً جديداً فقط.
-- الدولار مخفي عن الزبائن افتراضياً (حسب تعميم التعامل بالليرة السورية)،
-- ويستطيع صاحب المتجر إظهاره من «الأسعار والعملة» في لوحة التحكم.
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
-- ─────────────────────────────────────────────────────────────────────────────

-- إعدادات المتجر
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS show_usd     BOOLEAN       NOT NULL DEFAULT false;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS usd_rate     NUMERIC(12,2) DEFAULT NULL;   -- كم ليرة للدولار
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS syp_rounding INTEGER       NOT NULL DEFAULT 10; -- تقريب السعر بالليرة

-- سجل كل تعديل أسعار جماعي (الأسعار قبل وبعد لكل منتج)، ليُعرف ماذا تغيّر ويمكن الرجوع عنه.
CREATE TABLE IF NOT EXISTS price_changes (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  label            TEXT        NOT NULL DEFAULT '',
  usd_rate         NUMERIC(12,2),
  syp_rounding     INTEGER,
  product_count    INTEGER     NOT NULL DEFAULT 0,
  skipped_count    INTEGER     NOT NULL DEFAULT 0,
  items            JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_by_id    UUID        REFERENCES admins(id) ON DELETE SET NULL,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS price_changes_created_idx ON price_changes (created_at DESC);

-- للوحة التحكم فقط (عبر مفتاح الخادم). لا قراءة ولا كتابة من المتصفح.
ALTER TABLE price_changes ENABLE ROW LEVEL SECURITY;

-- اجعل واجهة Supabase ترى الأعمدة والجدول الجديد فوراً (آمن).
NOTIFY pgrst, 'reload schema';
