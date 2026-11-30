import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

/**
 * Self-service unlock is disabled: it granted paid services without payment.
 * Services are unlocked only by:
 *   - Stripe checkout  → /api/stripe/webhook
 *   - Wallet credits   → /api/wallet/redeem
 *   - Admin grant      → /api/admin/users/[userId]/services
 */
export async function POST() {
  return NextResponse.json(
    { error: 'Payment required. Unlock this service from the Pricing page.' },
    { status: 402 }
  )
}
