// Server-only side of shipping batches: reads/writes the batch tables.
// Every function here tolerates the tables not existing yet
// (supabase/add_shipping_batches.sql not run): it reports `ready: false`
// instead of failing, so printing keeps working exactly as before.

import { supabaseAdminLive as db } from './supabase'
import {
  buildSnapshot,
  companyOf,
  diffSnapshots,
  isMissingTable,
  isReadyMode,
  isStaffOrder,
  DEFAULT_READY_MODE,
  type ReadyMode,
  type ChangedOrder,
  type OrderSnapshot,
} from './shippingBatches'

/** Order columns + items a snapshot needs. */
export const SNAPSHOT_SELECT = '*, items:order_items(product_id, product_name, color, size, quantity)'

const CHUNK = 150

function chunks<T>(list: T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** Orders (with items) by id, in chunks so long id lists stay under URL limits. */
export async function fetchOrdersForSnapshot(ids: string[]): Promise<any[]> {
  const all: any[] = []
  for (const part of chunks(Array.from(new Set(ids)))) {
    const { data, error } = await db.from('orders').select(SNAPSHOT_SELECT).in('id', part)
    if (error) throw error
    all.push(...(data ?? []))
  }
  return all
}

/**
 * The owner's choice of what counts as «جاهز للإرسال». `settable` is false until
 * supabase/add_batch_ready_mode.sql has run (then the default is used).
 */
export async function getReadyMode(): Promise<{ mode: ReadyMode; settable: boolean }> {
  const { data, error } = await db.from('homepage_settings').select('*').limit(1).maybeSingle()
  if (error || !data || !('batch_ready_mode' in data)) return { mode: DEFAULT_READY_MODE, settable: false }
  const v = (data as any).batch_ready_mode
  return { mode: isReadyMode(v) ? v : DEFAULT_READY_MODE, settable: true }
}

/** True once supabase/add_order_transferred.sql has run (orders.transferred_at exists). */
export async function transferReady(): Promise<boolean> {
  const { error } = await db.from('orders').select('transferred_at').limit(1)
  return !error
}

/** True once supabase/add_shipping_batches.sql has run. */
export async function batchesReady(): Promise<boolean> {
  // Not a HEAD request: supabase-js reports no error for a HEAD on a missing table.
  const { error } = await db.from('shipping_batches').select('id').limit(1)
  return !error
}

/**
 * Saves one batch per shipping company for orders that are about to be marked
 * printed for the first time. Call BEFORE marking them printed.
 * Never throws: a failure here must not stop the print itself.
 */
export async function recordBatches(
  orders: any[],
  admin: { id: string; name?: string },
  source: 'batch' | 'selection',
): Promise<{ saved: number; ready: boolean; batchIds: string[] }> {
  const batchIds: string[] = []
  if (orders.length === 0) return { saved: 0, ready: true, batchIds }
  try {
    if (!(await batchesReady())) return { saved: 0, ready: false, batchIds }

    const byCompany = new Map<string, any[]>()
    for (const o of orders) {
      const slug = companyOf(o)
      const list = byCompany.get(slug) ?? []
      list.push(o)
      byCompany.set(slug, list)
    }

    let saved = 0
    for (const [company, list] of Array.from(byCompany.entries())) {
      // Number per company: last + 1. Two prints at the very same moment would
      // collide on the unique (company, number) key, so retry a few times.
      let batch: { id: string } | null = null
      for (let attempt = 0; attempt < 4 && !batch; attempt++) {
        const { data: last } = await db
          .from('shipping_batches')
          .select('batch_number')
          .eq('shipping_company', company)
          .order('batch_number', { ascending: false })
          .limit(1)
          .maybeSingle()
        const { data, error } = await db
          .from('shipping_batches')
          .insert({
            shipping_company: company,
            batch_number: (last?.batch_number ?? 0) + 1,
            order_count: list.length,
            include_unconfirmed: list.some((o) => o.status === 'pending' && !isStaffOrder(o)), // an unconfirmed WEBSITE order
            source,
            printed_by_id: admin.id || null,
            printed_by_name: admin.name || null,
          })
          .select('id')
          .single()
        if (!error) batch = data
        else if (error.code !== '23505') throw error
      }
      if (!batch) throw new Error('could not allocate batch number')
      batchIds.push(batch.id)

      const rows = list.map((o) => ({
        batch_id: batch!.id,
        order_id: o.id,
        order_number: o.order_number,
        snapshot: buildSnapshot(o),
      }))
      for (const part of chunks(rows, 200)) {
        const { error } = await db.from('shipping_batch_orders').insert(part)
        if (error) throw error
      }
      saved++
    }
    return { saved, ready: true, batchIds }
  } catch (e) {
    console.error('recordBatches soft fail:', e)
    // Don't leave half a batch behind: the print goes on without one.
    await deleteBatches(batchIds)
    return { saved: 0, ready: true, batchIds: [] }
  }
}

/** Removes batches (and their order rows, by cascade) — used when the print itself failed. */
export async function deleteBatches(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  try {
    const { error } = await db.from('shipping_batches').delete().in('id', ids)
    if (error) console.error('deleteBatches error:', error)
  } catch (e) {
    console.error('deleteBatches failed:', e)
  }
}

export interface BatchRow {
  id: string
  shipping_company: string
  batch_number: number
  order_count: number
  include_unconfirmed: boolean
  source: string
  printed_by_name: string | null
  created_at: string
}

interface EntryRow {
  id: string
  batch_id: string
  order_id: string | null
  order_number: string
  snapshot: OrderSnapshot
  reported_snapshot: OrderSnapshot | null
}

/** Batches looked at for «تغيّر بعد الإرسال» when no batch is named. */
export const CHANGES_WINDOW_DAYS = 30

/**
 * Orders whose live state differs from what the company was last told.
 * Scope: one batch, or every batch (optionally of one company) from the last
 * CHANGES_WINDOW_DAYS days.
 */
export async function loadChanges(opts: { batchId?: string; company?: string }): Promise<{
  ready: boolean
  changed: ChangedOrder[]
  batches: BatchRow[]
}> {
  let bq = db
    .from('shipping_batches')
    .select('id, shipping_company, batch_number, order_count, include_unconfirmed, source, printed_by_name, created_at')
    .order('created_at', { ascending: false })
  if (opts.batchId) bq = bq.eq('id', opts.batchId)
  else bq = bq.gte('created_at', new Date(Date.now() - CHANGES_WINDOW_DAYS * 86400_000).toISOString())
  if (opts.company) bq = bq.eq('shipping_company', opts.company)

  const { data: batchData, error: bErr } = await bq.limit(1000)
  if (isMissingTable(bErr)) return { ready: false, changed: [], batches: [] }
  if (bErr) throw bErr
  const batches = (batchData ?? []) as BatchRow[]
  if (batches.length === 0) return { ready: true, changed: [], batches }

  const batchById = new Map(batches.map((b) => [b.id, b]))
  const entries: EntryRow[] = []
  for (const part of chunks(batches.map((b) => b.id), 100)) {
    // Up to ~1000 orders per 100 batches would hit the row cap, so page through.
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('shipping_batch_orders')
        .select('id, batch_id, order_id, order_number, snapshot, reported_snapshot')
        .in('batch_id', part)
        .order('id')
        .range(from, from + 999)
      if (error) throw error
      entries.push(...((data ?? []) as EntryRow[]))
      if (!data || data.length < 1000) break
    }
  }

  const orderIds = entries.map((e) => e.order_id).filter((x): x is string => !!x)
  const current = new Map<string, OrderSnapshot>()
  for (const o of await fetchOrdersForSnapshot(orderIds)) current.set(o.id, buildSnapshot(o))

  const changed: ChangedOrder[] = []
  for (const e of entries) {
    const base = e.reported_snapshot ?? e.snapshot
    const now = e.order_id ? current.get(e.order_id) ?? null : null
    const changes = diffSnapshots(base, now)
    if (changes.length === 0) continue
    const b = batchById.get(e.batch_id)!
    changed.push({
      entry_id: e.id,
      batch_id: e.batch_id,
      batch_number: b.batch_number,
      batch_created_at: b.created_at,
      shipping_company: b.shipping_company,
      order_id: e.order_id,
      order_number: e.order_number,
      customer_full_name: (now ?? base).customer_full_name,
      changes,
    })
  }
  changed.sort(
    (a, b) =>
      new Date(a.batch_created_at).getTime() - new Date(b.batch_created_at).getTime() ||
      a.order_number.localeCompare(b.order_number)
  )
  return { ready: true, changed, batches }
}

/** Current snapshots for the given entries, used as the new baseline when reporting. */
export async function currentBaselines(entryIds: string[]): Promise<{ entry: EntryRow; baseline: OrderSnapshot }[]> {
  const entries: EntryRow[] = []
  for (const part of chunks(entryIds, 150)) {
    const { data, error } = await db
      .from('shipping_batch_orders')
      .select('id, batch_id, order_id, order_number, snapshot, reported_snapshot')
      .in('id', part)
    if (error) throw error
    entries.push(...((data ?? []) as EntryRow[]))
  }
  const orderIds = entries.map((e) => e.order_id).filter((x): x is string => !!x)
  const current = new Map<string, OrderSnapshot>()
  for (const o of await fetchOrdersForSnapshot(orderIds)) current.set(o.id, buildSnapshot(o))
  return entries.map((entry) => {
    const now = entry.order_id ? current.get(entry.order_id) : undefined
    const base = entry.reported_snapshot ?? entry.snapshot
    return { entry, baseline: now ?? { ...base, deleted: true } }
  })
}
