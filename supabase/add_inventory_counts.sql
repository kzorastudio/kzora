-- ─────────────────────────────────────────────────────────────────────────────
-- قسم الجرد: سجل كل جرد معتمد
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن تماماً: ينشئ جدولين جديدين فقط، ولا يعدّل ولا يحذف أي منتج أو طلب أو كمية.
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
--
-- قبل تشغيله: صفحة «الجرد» تعرض المقارنة (المفروض على الرف مقابل المعدود)،
-- لكن زر «اعتماد الجرد» مقفل، لأن كل تصحيح للكميات يجب أن يُحفظ في السجل.
-- ─────────────────────────────────────────────────────────────────────────────

-- كل ضغطة «اعتماد الجرد» = سطر واحد هنا.
CREATE TABLE IF NOT EXISTS inventory_counts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_label      TEXT        NOT NULL DEFAULT '',     -- ماذا جُرد: «قسم الرجالي» أو اسم المنتج
  product_count    INTEGER     NOT NULL DEFAULT 0,
  variant_count    INTEGER     NOT NULL DEFAULT 0,      -- عدد الألوان/المقاسات المعدودة
  total_expected   INTEGER     NOT NULL DEFAULT 0,      -- المفروض على الرف
  total_counted    INTEGER     NOT NULL DEFAULT 0,      -- المعدود فعلاً
  total_short      INTEGER     NOT NULL DEFAULT 0,      -- مجموع النقص (قطع)
  total_over       INTEGER     NOT NULL DEFAULT 0,      -- مجموع الزيادة (قطع)
  note             TEXT,
  counted_by_id    UUID        REFERENCES admins(id) ON DELETE SET NULL,
  counted_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inventory_counts_created_idx ON inventory_counts (created_at DESC);

-- سطر لكل لون + مقاس في الجرد. الاسم واللون والمقاس محفوظة كنص،
-- حتى يبقى السجل مفهوماً لو حُذف المنتج أو المقاس لاحقاً.
CREATE TABLE IF NOT EXISTS inventory_count_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id         UUID        NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
  product_id       UUID        REFERENCES products(id) ON DELETE SET NULL,
  variant_id       UUID        REFERENCES product_variants(id) ON DELETE SET NULL,
  product_name     TEXT        NOT NULL,
  color            TEXT        NOT NULL DEFAULT '',
  size             NUMERIC     NOT NULL DEFAULT 0,
  website_before   INTEGER     NOT NULL,                -- رقم الموقع قبل الاعتماد
  pending_qty      INTEGER     NOT NULL,                -- قطع في طلبات لم تُطبع بعد
  expected         INTEGER     NOT NULL,                -- المفروض على الرف = الموقع + غير المطبوع
  counted          INTEGER     NOT NULL,                -- المعدود
  difference       INTEGER     NOT NULL,                -- المعدود − المفروض (سالب = نقص)
  website_after    INTEGER     NOT NULL,                -- رقم الموقع بعد الاعتماد = المعدود − غير المطبوع
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inventory_count_items_count_idx   ON inventory_count_items (count_id);
CREATE INDEX IF NOT EXISTS inventory_count_items_product_idx ON inventory_count_items (product_id);

-- الجداول للوحة التحكم فقط (عبر مفتاح الخادم). لا قراءة ولا كتابة من المتصفح.
ALTER TABLE inventory_counts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_count_items ENABLE ROW LEVEL SECURITY;

-- اجعل واجهة Supabase ترى الجداول الجديدة فوراً (آمن).
NOTIFY pgrst, 'reload schema';
