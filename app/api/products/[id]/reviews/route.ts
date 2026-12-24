import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdminLive as supabaseAdmin } from '@/lib/supabase'
import { revalidatePath, revalidateTag } from 'next/cache'
import { REVIEW_STATS_TAG } from '@/lib/reviewStats'

// GET /api/products/[id]/reviews
// Public. Returns reviews for a specific product.
export async function GET(
  _request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params

    const { data: reviews, error } = await supabaseAdmin
      .from('product_reviews')
      .select('*')
      .eq('product_id', id)
      .eq('is_published', true)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Reviews GET error:', error)
      return NextResponse.json({ error: 'Failed to fetch reviews' }, { status: 500 })
    }

    // Calculate metadata
    const totalReviews = reviews.length
    const averageRating = totalReviews > 0 
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews 
      : 0

    return NextResponse.json({ 
      reviews,
      metadata: {
        totalReviews,
        averageRating: Number(averageRating.toFixed(1))
      }
    })
  } catch (err) {
    console.error('Reviews GET unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// POST /api/products/[id]/reviews
// Public. Submit a new review.
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params
    const body = await request.json()
    const { user_name, rating, comment } = body

    if (!user_name || !rating) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    if (rating < 1 || rating > 5) {
      return NextResponse.json({ error: 'Invalid rating' }, { status: 400 })
    }

    const { data: review, error } = await supabaseAdmin
      .from('product_reviews')
      .insert({
        product_id: id,
        user_name,
        rating,
        comment,
        is_published: true // Auto-publish for now
      })
      .select('*, products(slug)')
      .single()

    if (error) {
      console.error('Review POST error:', error)
      return NextResponse.json({ error: 'Failed to submit review' }, { status: 500 })
    }

    // Store-wide rating and the public reviews page include this review now.
    revalidateTag(REVIEW_STATS_TAG)
    revalidatePath('/reviews')
    // The product page carries its reviews, so show the new one on the next visit.
    const { products: reviewed, ...saved } = review as Record<string, any>
    if (reviewed?.slug) revalidatePath(`/product/${reviewed.slug}`)

    return NextResponse.json({ review: saved })
  } catch (err) {
    console.error('Review POST unexpected error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
