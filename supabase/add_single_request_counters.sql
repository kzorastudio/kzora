-- ─────────────────────────────────────────────────────────────────────────────
-- تسجيل الزيارة وعدّاد مشاهدات المنتج بطلب واحد لكل منهما
--
-- السبب: كان الموقع يرسل طلبين لكل زيارة وثلاثة لكل مشاهدة منتج، وهذا يملأ السجلات.
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن: ينشئ دالتين فقط، ولا يغيّر ولا يحذف أي بيانات موجودة.
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
-- ─────────────────────────────────────────────────────────────────────────────

-- تسجّل الزيارة إلا إذا سُجّلت الصفحة نفسها للزائر نفسه خلال آخر 30 ثانية.
-- ترجع true إذا سُجّلت.
CREATE OR REPLACE FUNCTION record_visit(p_session TEXT, p_path TEXT, p_agent TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  WITH saved AS (
    INSERT INTO site_visits (session_id, page_path, user_agent)
    SELECT p_session, p_path, p_agent
    WHERE NOT EXISTS (
      SELECT 1 FROM site_visits
      WHERE session_id = p_session
        AND page_path = p_path
        AND visited_at >= now() - INTERVAL '30 seconds'
    )
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$$;

-- تزيد عدّاد مشاهدات المنتج بخطوة واحدة (نفس supabase/add_increment_product_view.sql).
CREATE OR REPLACE FUNCTION increment_product_view(product_id UUID)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE products
  SET view_count = COALESCE(view_count, 0) + 1
  WHERE id = product_id;
$$;

-- يستدعيهما السيرفر فقط بمفتاح الخدمة.
REVOKE EXECUTE ON FUNCTION record_visit(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION increment_product_view(UUID) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION record_visit(TEXT, TEXT, TEXT) TO service_role;
GRANT  EXECUTE ON FUNCTION increment_product_view(UUID) TO service_role;

-- اجعل واجهة Supabase ترى الدالتين فوراً (آمن).
NOTIFY pgrst, 'reload schema';
