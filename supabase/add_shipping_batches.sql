-- ─────────────────────────────────────────────────────────────────────────────
-- دفعات الشحن + علامة «رفض الاستلام»
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن تماماً: ينشئ جداول جديدة فقط، ولا يعدّل ولا يحذف أي طلب أو بيانات موجودة.
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
--
-- قبل تشغيله: صفحة «دفعات الشحن» تعمل وتطبع، لكن لا تحفظ الدفعات ولا تعرض
-- «تغيّر بعد الإرسال»، وزر «رفض الاستلام» لا يعمل.
-- ─────────────────────────────────────────────────────────────────────────────

-- كل ضغطة «تأكيد نجاح الطباعة» تنشئ دفعة لكل شركة شحن في الطباعة.
CREATE TABLE IF NOT EXISTS shipping_batches (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipping_company    TEXT        NOT NULL,              -- slug: kadmous, karam, delivery, pickup ...
  batch_number        INTEGER     NOT NULL,              -- رقم الدفعة لهذه الشركة: 1، 2، 3 ...
  order_count         INTEGER     NOT NULL DEFAULT 0,
  include_unconfirmed BOOLEAN     NOT NULL DEFAULT false, -- فيها طلبات «قيد الانتظار»
  source              TEXT        NOT NULL DEFAULT 'selection', -- 'batch' = زر «طباعة دفعة»، 'selection' = الطلبات المحددة
  printed_by_id       UUID        REFERENCES admins(id) ON DELETE SET NULL,
  printed_by_name     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shipping_company, batch_number)
);
CREATE INDEX IF NOT EXISTS shipping_batches_created_idx ON shipping_batches (created_at DESC);
CREATE INDEX IF NOT EXISTS shipping_batches_company_idx ON shipping_batches (shipping_company, created_at DESC);

-- صورة كل طلب لحظة الطباعة. لا تُحذف إذا حُذف الطلب (حتى يظهر «حُذف بعد الإرسال»).
CREATE TABLE IF NOT EXISTS shipping_batch_orders (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id          UUID        NOT NULL REFERENCES shipping_batches(id) ON DELETE CASCADE,
  order_id          UUID,                               -- بدون ربط إجباري: الطلب قد يُحذف أو يُدمج
  order_number      TEXT        NOT NULL,
  snapshot          JSONB       NOT NULL,               -- الطلب كما طُبع (لا يتغير أبداً)
  reported_snapshot JSONB,                              -- آخر حالة أُبلغت بها الشركة (المقارنة تكون معها)
  reported_at       TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shipping_batch_orders_batch_idx ON shipping_batch_orders (batch_id);
CREATE INDEX IF NOT EXISTS shipping_batch_orders_order_idx ON shipping_batch_orders (order_id);

-- سجل «تم إبلاغ الشركة ✓»: ماذا أُبلغ، ومتى، ومن.
CREATE TABLE IF NOT EXISTS shipping_batch_reports (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shipping_company  TEXT        NOT NULL,
  changes           JSONB       NOT NULL,               -- قائمة التغييرات التي أُبلغت
  message           TEXT,                               -- نص الرسالة كما نُسخت
  reported_by_id    UUID        REFERENCES admins(id) ON DELETE SET NULL,
  reported_by_name  TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shipping_batch_reports_created_idx ON shipping_batch_reports (created_at DESC);

-- علامة «رفض الاستلام» على رقم الزبون: طلبه القادم يجب أن يكون شام كاش.
-- الرقم مخزّن بنفس صيغة customer_phone في الطلبات (بعد normalizePhone، مثلاً 930667348).
CREATE TABLE IF NOT EXISTS customer_flags (
  phone            TEXT PRIMARY KEY,
  reason           TEXT        NOT NULL DEFAULT 'refused_delivery',   -- refused_delivery = رفض الاستلام، cancelled_order = طلب ملغي مرتجع (تلقائي)
  order_id         UUID,
  order_number     TEXT,
  created_by_id    UUID        REFERENCES admins(id) ON DELETE SET NULL,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at       TIMESTAMPTZ,                          -- أُزيلت العلامة (يبقى السجل)
  removed_by_name  TEXT
);

-- الجداول للوحة التحكم فقط (عبر مفتاح الخادم). لا قراءة ولا كتابة من المتصفح.
ALTER TABLE shipping_batches       ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipping_batch_orders  ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipping_batch_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_flags         ENABLE ROW LEVEL SECURITY;

-- اجعل واجهة Supabase ترى الجداول الجديدة فوراً (آمن).
NOTIFY pgrst, 'reload schema';
