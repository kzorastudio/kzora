-- ─────────────────────────────────────────────────────────────────────────────
-- حساب أرقام الزيارات داخل القاعدة (لوحة التحكم والإحصائيات)
--
-- السبب: الصفحتان كانتا تحمّلان سجل الزيارات كاملاً في كل فتح، وهذا يستهلك Egress.
-- الآن تحسب القاعدة الأرقام وترسل النتيجة فقط.
--
-- طريقة التشغيل: افتح Supabase → SQL Editor → الصق هذا كامل → Run.
-- آمن: ينشئ دالتين للقراءة فقط، ولا يغيّر ولا يحذف أي بيانات.
-- يمكن تشغيله أكثر من مرة بدون مشاكل.
-- ─────────────────────────────────────────────────────────────────────────────

-- عدد الزوار المختلفين منذ أربعة أوقات (لوحة التحكم).
CREATE OR REPLACE FUNCTION visitor_counts(p_now TIMESTAMPTZ, p_today TIMESTAMPTZ, p_7d TIMESTAMPTZ, p_30d TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  WITH s AS (
    SELECT session_id, max(visited_at) AS last_at
    FROM site_visits
    WHERE visited_at >= p_30d
    GROUP BY session_id
  )
  SELECT jsonb_build_object(
    'now',   count(*) FILTER (WHERE last_at >= p_now),
    'today', count(*) FILTER (WHERE last_at >= p_today),
    'd7',    count(*) FILTER (WHERE last_at >= p_7d),
    'd30',   count(*)
  ) FROM s;
$$;

-- تقرير الزيارات لفترة واحدة (صفحة الإحصائيات). اليوم والشهر بتوقيت سوريا (UTC+3).
CREATE OR REPLACE FUNCTION visit_report(p_from TIMESTAMPTZ, p_to TIMESTAMPTZ, p_week0 TIMESTAMPTZ)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
SET work_mem = '16MB'
AS $$
  WITH v AS MATERIALIZED (
    SELECT
      session_id,
      COALESCE(NULLIF(split_part(page_path, '?', 1), ''), '/') AS path,
      lower(COALESCE(user_agent, '')) AS ua,
      visited_at,
      to_char((visited_at AT TIME ZONE 'UTC') + INTERVAL '3 hours', 'YYYY-MM-DD') AS day,
      floor(extract(epoch FROM (visited_at - p_week0)) / 604800)::int AS week
    FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to
  ),
  sess AS (SELECT session_id, count(*) AS n FROM v GROUP BY session_id),
  -- الصفحات
  pg AS (SELECT path, session_id, count(*) AS n, min(visited_at) AS first_at FROM v GROUP BY path, session_id),
  top AS (
    SELECT path, sum(n) AS views, count(*) AS uniq, min(first_at) AS first_at
    FROM pg GROUP BY path ORDER BY views DESC, first_at LIMIT 5
  ),
  -- الأيام والأشهر والأسابيع
  ds AS (SELECT day, session_id, count(*) AS n FROM v GROUP BY day, session_id),
  days AS (SELECT day AS k, sum(n) AS v, count(*) AS u FROM ds GROUP BY day),
  ms AS (SELECT left(day, 7) AS k, session_id, sum(n) AS n FROM ds GROUP BY 1, 2),
  months AS (SELECT k, sum(n) AS v, count(*) AS u FROM ms GROUP BY k),
  ws AS (SELECT week, session_id, count(*) AS n FROM v WHERE week BETWEEN 0 AND 11 GROUP BY week, session_id),
  weeks AS (SELECT week AS k, sum(n) AS v, count(*) AS u FROM ws GROUP BY week),
  -- الأجهزة والمتصفحات: نفس قواعد الصفحة، مرة واحدة لكل نوع جهاز
  uas AS (SELECT ua, count(*) AS n FROM v GROUP BY ua),
  cls AS (
    SELECT n,
      CASE
        WHEN ua ~ 'tablet|ipad|playbook|silk'  THEN 'tablet'
        WHEN ua ~ 'mobile|android|iphone|phone' THEN 'mobile'
        ELSE 'desktop'
      END AS device,
      CASE
        WHEN ua ~ 'chrome|crios' AND ua !~ 'edge|edg' AND ua !~ 'opr|opera' THEN 'chrome'
        WHEN ua ~ 'safari' AND ua !~ 'chrome|crios' AND ua !~ 'edge|edg'    THEN 'safari'
        WHEN ua ~ 'firefox|fxios' THEN 'firefox'
        WHEN ua ~ 'edge|edg'      THEN 'edge'
        ELSE 'other'
      END AS browser
    FROM uas
  )
  SELECT jsonb_build_object(
    'pageviews', (SELECT COALESCE(sum(n), 0) FROM sess),
    'unique',    (SELECT count(*) FROM sess),
    'bounces',   (SELECT count(*) FROM sess WHERE n = 1),
    'pages',     (SELECT COALESCE(jsonb_agg(jsonb_build_object('path', path, 'views', views, 'unique', uniq) ORDER BY views DESC, first_at), '[]') FROM top),
    'devices',   (SELECT COALESCE(jsonb_object_agg(device, n), '{}')  FROM (SELECT device,  sum(n) AS n FROM cls GROUP BY device)  d),
    'browsers',  (SELECT COALESCE(jsonb_object_agg(browser, n), '{}') FROM (SELECT browser, sum(n) AS n FROM cls GROUP BY browser) b),
    'days',      (SELECT COALESCE(jsonb_object_agg(k, jsonb_build_array(v, u)), '{}') FROM days),
    'months',    (SELECT COALESCE(jsonb_object_agg(k, jsonb_build_array(v, u)), '{}') FROM months),
    'weeks',     (SELECT COALESCE(jsonb_object_agg(k, jsonb_build_array(v, u)), '{}') FROM weeks)
  );
$$;

-- يستدعيهما السيرفر فقط بمفتاح الخدمة.
REVOKE EXECUTE ON FUNCTION visitor_counts(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION visit_report(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION visitor_counts(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
GRANT  EXECUTE ON FUNCTION visit_report(TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;

-- اجعل واجهة Supabase ترى الدالتين فوراً (آمن).
NOTIFY pgrst, 'reload schema';
