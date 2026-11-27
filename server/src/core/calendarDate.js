import { z } from 'zod';

export const calendarDate = z.string().date('Ngày không hợp lệ, dùng định dạng YYYY-MM-DD.');

export function isCalendarDate(value) {
  return calendarDate.safeParse(value).success;
}
