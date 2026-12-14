import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'
import {
  QA_SUPABASE_URL,
  QA_SUPABASE_SERVICE_ROLE_KEY,
  QA_PASSWORD,
  QA_USERS,
} from './qa_config.mjs'

if (!QA_SUPABASE_URL.startsWith('http://127.0.0.1:')) {
  throw new Error(`SAFETY ABORT: Refusing to seed non-local URL ${QA_SUPABASE_URL}`)
}

const adminClient = createClient(QA_SUPABASE_URL, QA_SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

export async function seedQaData() {
  const { data: existingList, error: listErr } = await adminClient.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  })
  if (listErr) throw listErr

  const existingByEmail = new Map(existingList.users.map((u) => [u.email, u]))
  const { data: barangays, error: brgyErr } = await adminClient
    .from('barangays')
    .select('id, name, authorized_slots, min_duty_staff, role_quotas')
  if (brgyErr) throw brgyErr

  const brgyByName = new Map(barangays.map((b) => [b.name, b]))
  const userIdsByKey = new Map()

  for (const spec of QA_USERS) {
    let authUser = existingByEmail.get(spec.email)
    if (!authUser) {
      const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
        email: spec.email,
        password: QA_PASSWORD,
        email_confirm: true,
        user_metadata: {
          full_name: spec.full_name,
          qa_tag: 'QA_SEED',
        },
      })
      if (createErr) throw new Error(`Failed creating ${spec.email}: ${createErr.message}`)
      authUser = created.user
    }
    userIdsByKey.set(spec.key, authUser.id)
  }

  for (const spec of QA_USERS) {
    const uid = userIdsByKey.get(spec.key)
    const barangayId = spec.barangayName ? brgyByName.get(spec.barangayName)?.id ?? null : null
    const supervisorId = spec.supervisorKey ? userIdsByKey.get(spec.supervisorKey) ?? null : null

    const { error: profErr } = await adminClient
      .from('profiles')
      .update({
        full_name: spec.full_name,
        role: spec.role,
        status: spec.status,
        position: spec.position,
        staff_cadre: spec.staff_cadre,
        employment_status: spec.employment_status,
        barangay_id: barangayId,
        supervisor_id: supervisorId,
        vacation_credits: spec.vacation_credits,
        sick_credits: spec.sick_credits,
        emergency_credits: spec.emergency_credits,
        license_number: spec.license_number ?? null,
        license_type: spec.license_type ?? null,
        license_expiry_date: spec.license_expiry_date ?? null,
        is_active: spec.is_active,
        separation_status: spec.separation_status,
        separation_date: spec.separation_date ?? null,
        separation_reason: spec.separation_reason ?? null,
        privacy_accepted_at: spec.status === 'approved' ? new Date().toISOString() : null,
      })
      .eq('id', uid)
    if (profErr) throw new Error(`Failed profile update ${spec.email}: ${profErr.message}`)

    const { error: balErr } = await adminClient.from('leave_balances').upsert(
      {
        user_id: uid,
        vacation_credits: spec.vacation_credits,
        sick_credits: spec.sick_credits,
        emergency_credits: spec.emergency_credits,
      },
      { onConflict: 'user_id' }
    )
    if (balErr) throw new Error(`Failed balance upsert ${spec.email}: ${balErr.message}`)

    if (spec.monthly_salary != null) {
      const { error: compErr } = await adminClient.from('employee_compensation').upsert(
        {
          user_id: uid,
          monthly_salary: spec.monthly_salary,
        },
        { onConflict: 'user_id' }
      )
      if (compErr) throw new Error(`Failed comp upsert ${spec.email}: ${compErr.message}`)
    }
  }

  // Configure Alae BHU with role quotas (needs 1 Midwife, 1 Nurse) and min_duty_staff = 2 so staff-mix & understaffing trigger realistically
  const alae = brgyByName.get('Alae')
  if (alae) {
    await adminClient
      .from('barangays')
      .update({
        authorized_slots: 4,
        min_duty_staff: 2,
        role_quotas: { Physician: 1, Nurse: 2, Midwife: 1 },
      })
      .eq('id', alae.id)
  }

  // Configure higher_authority_user_id in system_settings
  const higherId = userIdsByKey.get('higher')
  await adminClient.from('system_settings').upsert(
    {
      key: 'higher_authority_user_id',
      value: higherId,
      description: 'QA Higher Authority user UUID',
    },
    { onConflict: 'key' }
  )

  return {
    userIds: Object.fromEntries(userIdsByKey),
    barangays: Object.fromEntries(brgyByName),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const res = await seedQaData()
  console.log('Seeded QA users:', Object.keys(res.userIds).length)
  console.log(JSON.stringify(res.userIds, null, 2))
}
