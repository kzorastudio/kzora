export const dynamic = 'force-dynamic'
import { NextRequest, NextResponse } from 'next/server'
import { authorizeApi } from '@/lib/adminGuard'
import { supabaseAdminLive as db } from '@/lib/supabase'
import { isReadyMode, READY_MODE_SQL_FILE } from '@/lib/shippingBatches'

// ─── PUT /api/admin/shipping-batches/settings ────────────────────────────────
// Body: { ready_mode: 'confirmed' | 'staff' | 'all' }. Store owner only. Saves
// the choice only: no order changes.
export async function PUT(request: NextRequest) {
  try {
    const auth = await authorizeApi(request, 'batch_settings')
    if ('response' in auth) return auth.response

    const body = await request.json().catch(() => ({}))
    if (!isReadyMode(body.ready_mode)) return NextResponse.json({ error: 'اختيار غير صحيح' }, { status: 400 })

    const { data: row } = await db.from('homepage_settings').select('*').limit(1).maybeSingle()
    if (!row) return NextResponse.json({ error: 'احفظ إعدادات المتجر أولاً من «محتوى المتجر»' }, { status: 400 })
    if (!('batch_ready_mode' in row)) {
      return NextResponse.json({ error: `يحتاج تشغيل ملف ${READY_MODE_SQL_FILE} أولاً` }, { status: 409 })
    }

    const { error } = await db.from('homepage_settings').update({ batch_ready_mode: body.ready_mode }).eq('id', (row as any).id)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[shipping-batches] settings PUT error:', err)
    return NextResponse.json({ error: 'تعذر حفظ الاختيار' }, { status: 500 })
  }
}
