import { NextResponse } from 'next/server'
import { getCloudflareContext } from '@opennextjs/cloudflare'
import type { D1Database } from '@cloudflare/workers-types'
import { createDb } from '@/lib/db'
import { isAuthorizedCron } from '@/lib/cron-auth'
import { sendPushToUser } from '@/lib/web-push'
import { vapidEnv } from '@/lib/vapid-env'
import { convertViaRates, parseFxOverrides } from '@/lib/fx'
import { computeBudgetProgress } from '@/lib/budget-exec'
import { dayKeyer, makePeriodCalendar, periodKeyer, salaryDays } from '@/lib/money-period'
import { makeCategoryResolver } from '@/lib/category-resolve'
import { withYourShare } from '@/lib/shares'
import type { BudgetRow, MoneyEntryRow } from '@/lib/dexie'

export const dynamic = 'force-dynamic'

const THRESHOLDS = [80, 100] as const

export async function POST(req: Request) {
  const { env } = getCloudflareContext()
  const cfEnv = env as { CRON_SECRET?: string; DB: D1Database; VAPID_PRIVATE_KEY?: string; VAPID_PUBLIC_KEY?: string }
  if (!isAuthorizedCron(req, cfEnv)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  }

  const db = createDb(cfEnv.DB)
  const now = new Date().toISOString()

  const budgets = await db.selectFrom('budgets').where('deleted_at', 'is', null).selectAll().execute()
  const byUser = new Map<string, typeof budgets>()
  for (const b of budgets) {
    const list = byUser.get(b.user_id) ?? []
    list.push(b)
    byUser.set(b.user_id, list)
  }

  const fxRates = await db.selectFrom('fx_rates').select(['date', 'target', 'rate']).execute()
  let alertsCreated = 0
  const usersToPush = new Set<string>()

  for (const [userId, userBudgets] of byUser) {
    // One user's bad data must not stop the alerts of everyone after them.
    try {
      const prefs = await db.selectFrom('user_prefs').where('user_id', '=', userId).selectAll().executeTakeFirst()
      const primary = prefs?.primary_currency ?? 'INR'
      const tz = prefs?.tz ?? 'Asia/Kolkata'
      const fxOverrides = parseFxOverrides(prefs?.fx_overrides)

      // The owner's money month: calendar, or payday to payday (matched to logged salaries).
      let salary: string[] = []
      if (prefs?.payday_month === 1) {
        const income = await db.selectFrom('money_entries')
          .where('user_id', '=', userId)
          .where('direction', '=', 'in')
          .where('deleted_at', 'is', null)
          .select(['direction', 'category_id', 'occurred_at', 'deleted_at', 'settles_person_id'])
          .execute()
        const cats = await db.selectFrom('categories').where('user_id', '=', userId).select(['id', 'name', 'kind']).execute()
        const resolve = makeCategoryResolver(cats.map(c => ({ id: c.id, name: c.name, icon: null, kind: c.kind })))
        salary = salaryDays(income as Parameters<typeof salaryDays>[0], resolve, dayKeyer(tz))
      }
      const periodOf = periodKeyer(makePeriodCalendar(prefs?.payday_month === 1 ? 'payday' : 'calendar', salary), tz)
      const monthKey = periodOf(now)

      const moneyRaw = await db.selectFrom('money_entries')
        .where('user_id', '=', userId)
        .where('direction', '=', 'out')
        .where('deleted_at', 'is', null)
        .selectAll()
        .execute() as unknown as MoneyEntryRow[]

      // Budgets count your share of a shared entry, not what others owe you.
      const shares = await db.selectFrom('expense_shares')
        .where('user_id', '=', userId)
        .where('deleted_at', 'is', null)
        .selectAll()
        .execute()
      const money = withYourShare(moneyRaw, shares)

      const toPrimary = (e: MoneyEntryRow): number => {
        if (e.currency === primary) return e.amount
        const conv = convertViaRates(e.amount, e.currency, primary, e.occurred_at, fxRates, fxOverrides)
        return conv ? conv.amount : e.amount
      }

      const progress = computeBudgetProgress(money, userBudgets as unknown as BudgetRow[], monthKey, tz, toPrimary, periodOf)

      const divisor = primary === 'JPY' ? 1 : 100
      for (const p of progress) {
        for (const threshold of THRESHOLDS) {
          if (p.pct < threshold) continue
          // The id carries the user: category ids are chosen by clients, so without
          // it one account's alert could suppress another's. The old id (no user)
          // is still checked, for this user only, so this month's alerts aren't repeated.
          const notifId = `budget-${userId}-${p.categoryId}-${monthKey}-${threshold}`
          const legacyId = `budget-${p.categoryId}-${monthKey}-${threshold}`
          const exists = await db.selectFrom('push_notifications')
            .where('user_id', '=', userId).where('id', 'in', [notifId, legacyId])
            .select('id').executeTakeFirst()
          if (exists) continue
          // This user's category only: another account's name must never appear in an alert.
          const cat = await db.selectFrom('categories').where('id', '=', p.categoryId).where('user_id', '=', userId).select('name').executeTakeFirst()
          await db.insertInto('push_notifications').values({
            id: notifId,
            user_id: userId,
            title: `Budget alert: ${cat?.name ?? 'category'} at ${p.pct}%`,
            body: `${(p.spent / divisor).toFixed(0)} of ${(p.limit / divisor).toFixed(0)} this month`,
            url: '/app?tab=money',
            created_at: now,
            read_at: null,
          }).execute()
          alertsCreated++
          usersToPush.add(userId)
        }
      }
    } catch (err) {
      console.error(`/api/cron/budgets: skipped user ${userId}:`, (err as Error)?.message ?? err)
    }
  }

  let usersPushed = 0
  for (const userId of usersToPush) {
    try {
      await sendPushToUser(db, vapidEnv(cfEnv), userId)
      usersPushed++
    } catch (err) {
      console.error(`/api/cron/budgets: sendPushToUser failed for ${userId}:`, err)
    }
  }

  return NextResponse.json({ alerts_created: alertsCreated, users_pushed: usersPushed })
}
