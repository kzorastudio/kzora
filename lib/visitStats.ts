// Visitor figures for the dashboard and the statistics page.
//
// The database counts them (supabase/add_visit_stats.sql) and returns only the
// result. Reading every row of site_visits on each page view used up the monthly
// Supabase egress. If the functions are missing or fail, the rows are read and
// counted here instead, with the same rules, so the pages always work.
import { supabaseAdminLive as db, fetchAllRows } from './supabase'
import { getSyriaDateParts } from './utils'
import type { VisitReport, VisitReports, VisitTimeframe } from './visitReport'

const DAY = 86400_000
const WEEK = 7 * DAY

export interface VisitRow { session_id: string; page_path: string; user_agent: string | null; visited_at: string }

/** Midnight in Syria (UTC+3) at the start of a month; `month` may be out of 0–11. */
const syriaMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 1) - 3 * 3600_000)

/** The period behind each choice on the page. Visits older than 90 days are never included. */
export function visitRanges(now: Date): Record<VisitTimeframe, { from: Date; to: Date }> {
  const { year, month } = getSyriaDateParts(now)
  const floor = new Date(now.getTime() - 90 * DAY)
  const since = (d: Date) => (d > floor ? d : floor)
  // Just past now, so a visit recorded while the page loads is not cut off.
  const end = new Date(now.getTime() + DAY)
  return {
    current_month: { from: since(syriaMonth(year, month)), to: end },
    last_month:    { from: since(syriaMonth(year, month - 1)), to: syriaMonth(year, month) },
    last_3_months: { from: floor, to: end },
    current_year:  { from: since(syriaMonth(year, 0)), to: end },
    all:           { from: floor, to: end },
  }
}

const week0Of = (now: Date) => new Date(now.getTime() - 12 * WEEK)

/** The same report as the SQL function visit_report, from raw rows (oldest first). */
export function reportFromRows(rows: VisitRow[], from: Date, to: Date, week0: Date): VisitReport {
  const sessions = new Map<string, number>()
  const pages = new Map<string, { views: number; set: Set<string> }>()
  const buckets = { days: new Map(), months: new Map(), weeks: new Map() } as Record<'days' | 'months' | 'weeks', Map<string, { v: number; set: Set<string> }>>
  const devices: Record<string, number> = {}
  const browsers: Record<string, number> = {}
  let pageviews = 0

  const put = (m: Map<string, { v: number; set: Set<string> }>, k: string, s: string) => {
    let b = m.get(k)
    if (!b) m.set(k, (b = { v: 0, set: new Set() }))
    b.v++
    b.set.add(s)
  }

  for (const r of rows) {
    const t = new Date(r.visited_at).getTime()
    if (t < from.getTime() || t >= to.getTime()) continue
    pageviews++
    sessions.set(r.session_id, (sessions.get(r.session_id) ?? 0) + 1)

    const path = r.page_path.split('?')[0] || '/'
    let p = pages.get(path)
    if (!p) pages.set(path, (p = { views: 0, set: new Set() }))
    p.views++
    p.set.add(r.session_id)

    const day = new Date(t + 3 * 3600_000).toISOString().slice(0, 10)
    put(buckets.days, day, r.session_id)
    put(buckets.months, day.slice(0, 7), r.session_id)
    const week = Math.floor((t - week0.getTime()) / WEEK)
    if (week >= 0 && week <= 11) put(buckets.weeks, String(week), r.session_id)

    const ua = (r.user_agent || '').toLowerCase()
    const device = /tablet|ipad|playbook|silk/.test(ua) ? 'tablet' : /mobile|android|iphone|phone/.test(ua) ? 'mobile' : 'desktop'
    devices[device] = (devices[device] ?? 0) + 1
    const browser =
      /chrome|crios/.test(ua) && !/edge|edg/.test(ua) && !/opr|opera/.test(ua) ? 'chrome'
      : /safari/.test(ua) && !/chrome|crios/.test(ua) && !/edge|edg/.test(ua) ? 'safari'
      : /firefox|fxios/.test(ua) ? 'firefox'
      : /edge|edg/.test(ua) ? 'edge'
      : 'other'
    browsers[browser] = (browsers[browser] ?? 0) + 1
  }

  const flat = (m: Map<string, { v: number; set: Set<string> }>) =>
    Object.fromEntries(Array.from(m, ([k, b]) => [k, [b.v, b.set.size] as [number, number]]))
  return {
    pageviews,
    unique: sessions.size,
    bounces: Array.from(sessions.values()).filter((n) => n === 1).length,
    pages: Array.from(pages, ([path, p]) => ({ path, views: p.views, unique: p.set.size }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 5),
    devices,
    browsers,
    days: flat(buckets.days),
    months: flat(buckets.months),
    weeks: flat(buckets.weeks),
  }
}

/** One report per period for the statistics page. */
export async function loadVisitReports(now = new Date()): Promise<VisitReports> {
  const ranges = visitRanges(now)
  const week0 = week0Of(now)
  const keys = Object.keys(ranges) as VisitTimeframe[]
  const idOf = (k: VisitTimeframe) => `${ranges[k].from.getTime()}-${ranges[k].to.getTime()}`

  // Several choices can cover the same period (e.g. «all» and «last 3 months»): count it once.
  const byRange = new Map<string, VisitReport>()
  try {
    for (const k of keys) {
      if (byRange.has(idOf(k))) continue
      const { data, error } = await db.rpc('visit_report', {
        p_from: ranges[k].from.toISOString(),
        p_to: ranges[k].to.toISOString(),
        p_week0: week0.toISOString(),
      })
      if (error) throw error
      byRange.set(idOf(k), data as VisitReport)
    }
  } catch (e) {
    console.error('[visits] visit_report failed, counting from rows:', e)
    const rows = await fetchAllRows<VisitRow>((a, b) =>
      db
        .from('site_visits')
        .select('session_id, page_path, user_agent, visited_at')
        .gte('visited_at', ranges.all.from.toISOString())
        .order('visited_at', { ascending: true })
        .order('id', { ascending: true })
        .range(a, b)
    )
    for (const k of keys) byRange.set(idOf(k), reportFromRows(rows, ranges[k].from, ranges[k].to, week0))
  }
  return Object.fromEntries(keys.map((k) => [k, byRange.get(idOf(k))!])) as VisitReports
}

export interface VisitorCounts { now: number; today: number; d7: number; d30: number }

/** Different visitors since each moment (ISO times), for the dashboard. */
export async function loadVisitorCounts(since: { now: string; today: string; d7: string; d30: string }): Promise<VisitorCounts> {
  const { data, error } = await db.rpc('visitor_counts', {
    p_now: since.now, p_today: since.today, p_7d: since.d7, p_30d: since.d30,
  })
  if (!error && data) return data as VisitorCounts

  console.error('[visits] visitor_counts failed, counting from rows:', error)
  const rows = await fetchAllRows<Pick<VisitRow, 'session_id' | 'visited_at'>>((a, b) =>
    db.from('site_visits').select('session_id, visited_at').gte('visited_at', since.d30)
      .order('visited_at', { ascending: true }).order('id', { ascending: true }).range(a, b)
  )
  return countVisitors(rows, since)
}

export function countVisitors(rows: { session_id: string; visited_at: string }[], since: { now: string; today: string; d7: string; d30: string }): VisitorCounts {
  const unique = (iso: string) => {
    const t = new Date(iso).getTime()
    return new Set(rows.filter((r) => new Date(r.visited_at).getTime() >= t).map((r) => r.session_id)).size
  }
  return { now: unique(since.now), today: unique(since.today), d7: unique(since.d7), d30: unique(since.d30) }
}
