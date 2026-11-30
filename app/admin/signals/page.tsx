import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { assertAdmin } from '@/utils/auth'
import { AdminSignals } from '@/components/admin/signals/AdminSignals'

export const dynamic = 'force-dynamic'

export default async function AdminSignalsPage() {
  const supabase = createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    redirect('/signin?redirectTo=/admin/signals')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_owner, banned')
    .eq('id', user.id)
    .single()

  try {
    assertAdmin(profile)
  } catch {
    redirect('/dashboard')
  }

  return (
    <div className="container mx-auto px-4">
      <AdminSignals />
    </div>
  )
}
