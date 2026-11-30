import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { updateUserTier } from '@/lib/tier-utils'
import { accessColumnForService, type AccessModuleKey } from '@/lib/access-flags'
import { ALL_SERVICES } from '@/lib/services-list'
import { COMING_SOON_SERVICE_KEYS } from '@/lib/services-catalog'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const supabase = createClient()

  try {
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const admin = createAdminClient()
    if (!admin) {
      console.error('[wallet/redeem] service role not configured')
      return NextResponse.json({ error: 'Redemption temporarily unavailable' }, { status: 503 })
    }

    const body = await req.json().catch(() => ({}))
    const service_key = typeof body?.service_key === 'string' ? body.service_key : ''
    if (!service_key) {
      return NextResponse.json({ error: 'service_key required' }, { status: 400 })
    }

    const column = accessColumnForService(service_key as AccessModuleKey)
    if (!column && service_key !== 'community') {
      return NextResponse.json({ error: 'Unknown service_key' }, { status: 400 })
    }
    if ((COMING_SOON_SERVICE_KEYS as readonly string[]).includes(service_key)) {
      return NextResponse.json({ error: 'This service is not available yet' }, { status: 400 })
    }

    // Price is authoritative on the server — never trust a client-sent cost.
    const service = ALL_SERVICES.find((s) => s.key === service_key)
    const cost = service?.credit_cost
    if (!cost || cost <= 0) {
      return NextResponse.json({ error: 'Service cannot be redeemed with credits' }, { status: 400 })
    }

    const { data: existing } = await admin
      .from('user_services')
      .select('is_unlocked')
      .eq('user_id', user.id)
      .eq('service_key', service_key)
      .maybeSingle()
    if (existing?.is_unlocked) {
      return NextResponse.json({ success: true, alreadyUnlocked: true })
    }

    const { data: balance } = await admin
      .from('user_wallet_balance')
      .select('available_credits')
      .eq('user_id', user.id)
      .maybeSingle()

    const available = Number(balance?.available_credits) || 0
    if (available < cost) {
      return NextResponse.json({ error: 'Insufficient credits' }, { status: 400 })
    }

    // is_redeemed=false so the negative amount is counted by user_wallet_balance
    // (the view only sums non-redeemed credit rows).
    const { error: spendError } = await admin.from('referral_rewards').insert([
      {
        user_id: user.id,
        reward_type: 'credit',
        transaction_type: 'spend',
        amount: -cost,
        description: `Used ${cost} credits to unlock ${service_key}`,
        is_redeemed: false,
      },
    ])

    if (spendError) {
      console.error('[wallet/redeem] spend insert failed', spendError)
      return NextResponse.json({ error: 'Could not record credit spend' }, { status: 500 })
    }

    const { error: unlockError } = await admin
      .from('user_services')
      .upsert(
        { user_id: user.id, service_key, is_unlocked: true, unlocked_at: new Date().toISOString() },
        { onConflict: 'user_id,service_key' }
      )

    if (unlockError) {
      console.error('[wallet/redeem] unlock failed after spend', unlockError)
      return NextResponse.json({ error: 'Unlock failed — contact support' }, { status: 500 })
    }

    if (column) {
      const { error: profileError } = await admin
        .from('profiles')
        .update({ [column]: true })
        .eq('id', user.id)

      if (profileError) {
        console.error('Profile flag update error (wallet redeem):', profileError)
      }
    }

    await admin.from('notifications').insert([
      {
        user_id: user.id,
        type: 'wallet',
        title: '🎉 Unlock Successful!',
        message: `You unlocked ${service_key} using your credits.`,
      },
    ])

    try {
      await updateUserTier(admin, user.id)
    } catch (tierErr) {
      console.error('Tier update after redeem error:', tierErr)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Redeem wallet error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
