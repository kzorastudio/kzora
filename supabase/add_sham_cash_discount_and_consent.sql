-- ─────────────────────────────────────────────────────────────────────────────
-- حسم شام كاش + الموافقة قبل إتمام الطلب
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن تماماً: كل الأعمدة جديدة، والخياران مطفآن افتراضياً، فلا يتغير شيء
-- للزبائن حتى يشغّلهما صاحب المتجر من لوحة التحكم (صفحة الرئيسية والإعدادات).
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
-- ─────────────────────────────────────────────────────────────────────────────

-- إعدادات المتجر
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_discount_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_discount_syp     BIGINT  NOT NULL DEFAULT 0;
-- مع أي حسومات يُجمع حسم شام كاش (كلها مسموحة افتراضياً، ويغيّرها صاحب المتجر)
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_stack_coupon     BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_stack_loyalty    BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_stack_multi      BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS sham_cash_for_refused      BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS order_consent_enabled      BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE homepage_settings ADD COLUMN IF NOT EXISTS order_consent_text         TEXT    NOT NULL DEFAULT '';

-- لكل طلب: كم كان حسم شام كاش (وهو محسوب أيضاً داخل discount_amount_*)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sham_cash_discount_syp NUMERIC(12,2) DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS sham_cash_discount_usd NUMERIC(10,2) DEFAULT 0;

-- لكل طلب: نص الموافقة الذي علّم عليه الزبون ووقتها (فارغ إذا لم تكن مطلوبة)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS consent_text        TEXT        DEFAULT NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS consent_accepted_at TIMESTAMPTZ DEFAULT NULL;
