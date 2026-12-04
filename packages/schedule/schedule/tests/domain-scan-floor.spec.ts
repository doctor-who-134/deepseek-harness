/**
 * The backward scan in `latestDueOccurrence` must stay bounded by the committed
 * target's local date: when tzdata resolves nothing (every candidate local time
 * nonexistent), the daily and weekly resolvers still answer with the saved
 * target instead of scanning past it forever. The records here are direct
 * fixtures because the mocked resolver cannot also support rule creation.
 */

import { describe, expect, it, vi } from 'vitest'
import type { DailyScheduleRecord, WeeklyScheduleRecord } from '../src/types.ts'

vi.mock('@deepseek-ai/dsh-util-time', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@deepseek-ai/dsh-util-time')>()
  return { ...actual, resolveLocalInstant: () => undefined }
})

const { resolveDailyOccurrence, resolveWeeklyOccurrence, ScheduleId } = await import('../src/domain.ts')

describe('occurrence scan floors at the committed target', () => {
  it('answers a daily decision with the saved target when tzdata resolves nothing', () => {
    const record: DailyScheduleRecord = Object.freeze({
      id: ScheduleId('daily'), kind: 'daily', title: 'Daily reminder', prompt: 'Daily reminder',
      time: '23:00:00.000', timeZone: 'Asia/Shanghai', scheduledAt: '9999-12-29T15:00:00.000Z',
    })
    const resolved = resolveDailyOccurrence(record, Date.parse('9999-12-30T15:00:00.001Z'))
    expect(resolved.occurrenceAt).toBe(record.scheduledAt)
  })

  it('answers a weekly decision with the saved target when tzdata resolves nothing', () => {
    const record: WeeklyScheduleRecord = Object.freeze({
      id: ScheduleId('weekly'), kind: 'weekly', title: 'Weekly reminder', prompt: 'Weekly reminder',
      time: '23:00:00.000', timeZone: 'Asia/Shanghai', weekdays: [3], scheduledAt: '9999-12-23T15:00:00.000Z',
    })
    const resolved = resolveWeeklyOccurrence(record, Date.parse('9999-12-30T15:00:00.001Z'))
    expect(resolved.occurrenceAt).toBe(record.scheduledAt)
  })
})
