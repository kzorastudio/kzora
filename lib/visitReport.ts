// Shape of the visitor report, shared by the server (lib/visitStats.ts) and the
// statistics page. No server imports here.

export type VisitTimeframe = 'current_month' | 'last_month' | 'last_3_months' | 'current_year' | 'all'

/** [page views, different visitors] */
export type VisitPair = [number, number]

export interface VisitReport {
  pageviews: number
  unique: number
  /** Visitors with a single page view in the period. */
  bounces: number
  /** The five most viewed pages. */
  pages: { path: string; views: number; unique: number }[]
  /** mobile · desktop · tablet (absent = 0). */
  devices: Record<string, number>
  /** chrome · safari · firefox · edge · other (absent = 0). */
  browsers: Record<string, number>
  /** 'YYYY-MM-DD', Syria time. */
  days: Record<string, VisitPair>
  /** 'YYYY-MM', Syria time. */
  months: Record<string, VisitPair>
  /** '0' (oldest) to '11' (the last 7 days). */
  weeks: Record<string, VisitPair>
}

export type VisitReports = Record<VisitTimeframe, VisitReport>
