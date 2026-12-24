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
SET statement_timeout = '30s'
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
SET statement_timeout = '30s'
SET work_mem = '32MB'
AS $$
  -- كل جزء يعدّ مباشرة من الجدول: أسرع بكثير من حفظ نسخة مؤقتة من السجل.
  WITH
  sess AS (
    SELECT session_id, count(*) AS n FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to GROUP BY session_id
  ),
  -- الصفحات
  pg AS (
    SELECT COALESCE(NULLIF(split_part(page_path, '?', 1), ''), '/') AS path, session_id, count(*) AS n, min(visited_at) AS first_at
    FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to GROUP BY 1, 2
  ),
  top AS (
    SELECT path, sum(n) AS views, count(*) AS uniq, min(first_at) AS first_at
    FROM pg GROUP BY path ORDER BY views DESC, first_at LIMIT 5
  ),
  -- الأيام والأشهر والأسابيع
  ds AS MATERIALIZED (
    SELECT ((visited_at AT TIME ZONE 'UTC') + INTERVAL '3 hours')::date AS day, hashtextextended(session_id, 0) AS sid, count(*) AS n
    FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to GROUP BY 1, 2
  ),
  days AS (SELECT to_char(day, 'YYYY-MM-DD') AS k, sum(n) AS v, count(*) AS u FROM ds GROUP BY day),
  ms AS (SELECT date_trunc('month', day::timestamp) AS m, sid, sum(n) AS n FROM ds GROUP BY 1, 2),
  months AS (SELECT to_char(m, 'YYYY-MM') AS k, sum(n) AS v, count(*) AS u FROM ms GROUP BY m),
  ws AS (
    SELECT floor(extract(epoch FROM (visited_at - p_week0)) / 604800)::int AS week, hashtextextended(session_id, 0) AS sid, count(*) AS n
    FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to GROUP BY 1, 2
  ),
  weeks AS (SELECT week AS k, sum(n) AS v, count(*) AS u FROM ws WHERE week BETWEEN 0 AND 11 GROUP BY week),
  -- الأجهزة والمتصفحات: نفس قواعد الصفحة. بحث نصي بسيط لأن أنواع الأجهزة بعشرات الآلاف.
  raw AS (
    SELECT user_agent, count(*) AS n FROM site_visits
    WHERE visited_at >= p_from AND visited_at < p_to GROUP BY user_agent
  ),
  uas AS MATERIALIZED (SELECT lower(COALESCE(user_agent, '')) AS ua, n FROM raw),
  flags AS MATERIALIZED (
    SELECT n,
      strpos(ua, 'tablet') > 0 OR strpos(ua, 'ipad') > 0 OR strpos(ua, 'playbook') > 0 OR strpos(ua, 'silk') > 0 AS is_tablet,
      strpos(ua, 'mobile') > 0 OR strpos(ua, 'android') > 0 OR strpos(ua, 'phone') > 0 AS is_mobile,
      strpos(ua, 'chrome') > 0 OR strpos(ua, 'crios') > 0 AS chrome,
      strpos(ua, 'safari') > 0 AS safari,
      strpos(ua, 'firefox') > 0 OR strpos(ua, 'fxios') > 0 AS firefox,
      strpos(ua, 'edg') > 0 AS edge,
      strpos(ua, 'opr') > 0 OR strpos(ua, 'opera') > 0 AS opera
    FROM uas
  ),
  cls AS (
    SELECT n,
      CASE WHEN is_tablet THEN 'tablet' WHEN is_mobile THEN 'mobile' ELSE 'desktop' END AS device,
      CASE
        WHEN chrome AND NOT edge AND NOT opera  THEN 'chrome'
        WHEN safari AND NOT chrome AND NOT edge THEN 'safari'
        WHEN firefox THEN 'firefox'
        WHEN edge    THEN 'edge'
        ELSE 'other'
      END AS browser
    FROM flags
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
