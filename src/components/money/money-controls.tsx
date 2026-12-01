'use client'

import { useEffect, useId, useMemo } from 'react'
import { useCategories } from '@/hooks/use-categories'
import { useMoneyEntries } from '@/hooks/use-money-entries'
import type { MoneyEntryRow } from '@/lib/dexie'
import { followDateRange, selectedDateRange, type DateRangeOption, type MoneyFilter, type MoneySort } from '@/lib/money-filter-sort'
import { periodBoundsIso } from '@/lib/money-period'
import { useMoneyMonths } from '@/hooks/use-money-months'
import { FIELD_NATIVE_SELECT } from '@/components/shared/sort-control'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/components/ui/native-select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { QUIET_TOGGLE } from '@/components/shared/quiet-toggle'

const LABEL = 'text-[13px] font-semibold text-muted-foreground'

const SOURCE_LABEL: Record<MoneyEntryRow['source'], string> = {
  manual: 'Typed by hand', voice: 'Voice', receipt: 'Receipt photo', sms: 'SMS', email: 'Email', recurring: 'Recurring rule',
}

type Props = {
  userId: string
  filter: MoneyFilter
  sort: MoneySort
  onFilter: (filter: MoneyFilter) => void
  onSort: (sort: MoneySort) => void
}

export function MoneyControls({ userId, filter, sort, onFilter, onSort }: Props) {
  const allCats = useCategories(userId)
  const entries = useMoneyEntries(userId)

  const spendCats = useMemo(() => allCats.filter(c => c.kind === 'spend'), [allCats])
  const incomeCats = useMemo(() => allCats.filter(c => c.kind === 'income'), [allCats])

  const distinctTags = useMemo(() => {
    const tags = new Set<string>()
    entries.forEach(e => {
      ;(e.tags ?? []).forEach(tag => tags.add(tag))
    })
    return Array.from(tags).sort()
  }, [entries])

  const sources: Array<MoneyEntryRow['source'] | 'all'> = ['all', 'manual', 'voice', 'receipt', 'sms', 'email', 'recurring']

  // This and last money month (calendar or payday, in the owner's zone). Read the clock
  // inside useMemo (not the render body) to satisfy react-hooks/purity; a session that
  // spans a month change only affects which date-range option shows as selected.
  const months = useMoneyMonths(userId)
  const { currentMonthBounds, previousMonthBounds } = useMemo(() => {
    const key = months.periodOf(new Date().toISOString())
    return {
      currentMonthBounds: periodBoundsIso(months.cal, key, months.tz),
      previousMonthBounds: periodBoundsIso(months.cal, months.cal.shift(key, -1), months.tz),
    }
  }, [months])

  const handleDateRangeChange = (range: DateRangeOption) => {
    if (range === 'this-month') {
      onFilter({ ...filter, from: currentMonthBounds.from, to: currentMonthBounds.to, range })
    } else if (range === 'last-month') {
      onFilter({ ...filter, from: previousMonthBounds.from, to: previousMonthBounds.to, range })
    } else {
      onFilter({ ...filter, from: null, to: null, range: null })
    }
  }

  // A chosen month follows its bounds when they move, instead of keeping the old dates.
  useEffect(() => {
    const next = followDateRange(filter, currentMonthBounds, previousMonthBounds)
    if (next) onFilter(next)
  }, [filter, currentMonthBounds, previousMonthBounds, onFilter])

  const currentDateRange = selectedDateRange(filter, currentMonthBounds, previousMonthBounds)

  const uid = useId()
  const field = (key: string, label: string, control: (id: string) => React.ReactNode) => {
    const id = `${uid}-${key}`
    return (
      <Field className="gap-2">
        <FieldLabel htmlFor={id} className={LABEL}>{label}</FieldLabel>
        {control(id)}
      </Field>
    )
  }

  const direction = filter.direction ?? 'all'

  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {field('category', 'Category', id => (
        <NativeSelect
          id={id}
          value={filter.categoryName ?? ''}
          onChange={e => onFilter({ ...filter, categoryName: e.target.value === '' ? null : e.target.value === '__UNCATEGORIZED__' ? 'Uncategorized' : e.target.value })}
          className={FIELD_NATIVE_SELECT}
        >
          <NativeSelectOption value="">All categories</NativeSelectOption>
          <NativeSelectOption value="__UNCATEGORIZED__">Uncategorized</NativeSelectOption>
          {spendCats.length > 0 && (
            <NativeSelectOptGroup label="Spend">
              {spendCats.map(c => <NativeSelectOption key={c.id} value={c.name}>{c.name}</NativeSelectOption>)}
            </NativeSelectOptGroup>
          )}
          {incomeCats.length > 0 && (
            <NativeSelectOptGroup label="Income">
              {incomeCats.map(c => <NativeSelectOption key={c.id} value={c.name}>{c.name}</NativeSelectOption>)}
            </NativeSelectOptGroup>
          )}
        </NativeSelect>
      ))}

      {field('when', 'When', id => (
        <NativeSelect id={id} value={currentDateRange} onChange={e => handleDateRangeChange(e.target.value as DateRangeOption)} className={FIELD_NATIVE_SELECT}>
          <NativeSelectOption value="all">All time</NativeSelectOption>
          <NativeSelectOption value="this-month">This month</NativeSelectOption>
          <NativeSelectOption value="last-month">Last month</NativeSelectOption>
        </NativeSelect>
      ))}

      {field('source', 'Came from', id => (
        <NativeSelect
          id={id}
          value={filter.source ?? ''}
          onChange={e => onFilter({ ...filter, source: e.target.value === '' ? null : (e.target.value as MoneyEntryRow['source']) })}
          className={FIELD_NATIVE_SELECT}
        >
          <NativeSelectOption value="">Anywhere</NativeSelectOption>
          {sources.filter(s => s !== 'all').map(s => <NativeSelectOption key={s} value={s}>{SOURCE_LABEL[s as MoneyEntryRow['source']]}</NativeSelectOption>)}
        </NativeSelect>
      ))}

      {field('tag', 'Tag', id => (
        <NativeSelect id={id} value={filter.tag ?? ''} onChange={e => onFilter({ ...filter, tag: e.target.value === '' ? null : e.target.value })} className={FIELD_NATIVE_SELECT}>
          <NativeSelectOption value="">Any tag</NativeSelectOption>
          {distinctTags.map(tag => <NativeSelectOption key={tag} value={tag}>{tag}</NativeSelectOption>)}
        </NativeSelect>
      ))}

      <FieldSet className="gap-0">
        <FieldLegend variant="label" className={`mb-0 ${LABEL}`}>Type</FieldLegend>
        <ToggleGroup
          aria-label="Type"
          spacing={5}
          value={[direction]}
          onValueChange={v => { const d = v[0] as 'all' | 'out' | 'in' | undefined; if (d) onFilter({ ...filter, direction: d === 'all' ? null : d }) }}
          className="rounded-none"
        >
          {([['all', 'All'], ['out', 'Spent'], ['in', 'Earned']] as const).map(([d, label]) => (
            <ToggleGroupItem key={d} value={d} className={QUIET_TOGGLE}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </FieldSet>

      {field('sort', 'Sort', id => (
        <NativeSelect id={id} value={sort} onChange={e => onSort(e.target.value as MoneySort)} className={FIELD_NATIVE_SELECT}>
          <NativeSelectOption value="date-desc">Newest first</NativeSelectOption>
          <NativeSelectOption value="date-asc">Oldest first</NativeSelectOption>
          <NativeSelectOption value="amount-desc">Largest first</NativeSelectOption>
          <NativeSelectOption value="amount-asc">Smallest first</NativeSelectOption>
        </NativeSelect>
      ))}
    </div>
  )
}
