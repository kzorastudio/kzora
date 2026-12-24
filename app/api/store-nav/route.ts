export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { getStoreNav } from '@/lib/storeNav'

// GET /api/store-nav — public. The cached menus, for tabs that were opened a while ago
// (components/layout/StoreNavProvider.tsx).
export async function GET() {
  return NextResponse.json({ storeNav: await getStoreNav() }, { headers: { 'Cache-Control': 'no-store' } })
}
