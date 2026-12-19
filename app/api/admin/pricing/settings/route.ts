export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { CURRENCY_SETTINGS_TAG } from '@/lib/currencySettings'
import { PRICING_SQL_FILE, ROUNDING_OPTIONS } from '@/lib/pricing'

// ─── PUT /api/admin/pricing/settings ──────────────────────────────────────────
// Body: { show_usd?, usd_rate?, syp_rounding? }. Saves the settings ONLY — no
// product price changes here; those happen in /apply after the owner's preview.
export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'manage_prices')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    const update: Record<string, unknown> = {}

    if (body.show_usd !== undefined) {
      if (typeof body.show_usd !== 'boolean') return NextResponse.json({ error: 'قيمة غير صحيحة' }, { status: 400 })
      update.show_usd = body.show_usd
    }
    if (body.usd_rate !== undefined) {
      const rate = body.usd_rate === null || body.usd_rate === '' ? null : Number(body.usd_rate)
      if (rate !== null && !(Number.isFinite(rate) && rate > 0 && rate < 10_000_000)) {
        return NextResponse.json({ error: 'سعر الدولار غير صحيح' }, { status: 400 })
      }
      update.usd_rate = rate
    }
    if (body.syp_rounding !== undefined) {
      const r = Number(body.syp_rounding)
      if (!(ROUNDING_OPTIONS as readonly number[]).includes(r)) return NextResponse.json({ error: 'التقريب غير صحيح' }, { status: 400 })
      update.syp_rounding = r
    }
    if (Object.keys(update).length === 0) return NextResponse.json({ error: 'لا شيء للحفظ' }, { status: 400 })

    const { data: row } = await db.from('homepage_settings').select('*').limit(1).maybeSingle()
    if (!row) return NextResponse.json({ error: 'احفظ إعدادات المتجر أولاً من «محتوى المتجر»' }, { status: 400 })
    if (!('show_usd' in row)) {
      return NextResponse.json({ error: `يحتاج تشغيل ملف ${PRICING_SQL_FILE} أولاً` }, { status: 409 })
    }

    const { error } = await db.from('homepage_settings').update(update).eq('id', (row as any).id)
    if (error) throw error

    if ('show_usd' in update) {
      revalidateTag(CURRENCY_SETTINGS_TAG)
      revalidatePath('/', 'layout')
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[pricing] settings PUT error:', err)
    return NextResponse.json({ error: 'تعذر حفظ الإعدادات' }, { status: 500 })
  }
}
