import { BadRequestException } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';

/** Parse untrusted input against a schema; throws 400 with field-level issues. */
export function parse<T extends ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new BadRequestException({
      message: result.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '),
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}

export const zDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a date in YYYY-MM-DD format')
  .transform((s) => new Date(`${s}T00:00:00.000Z`));

export const zPriority = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export const zPassword = z.string().min(10, 'Password must be at least 10 characters').max(200);
export const zLabels = z.array(z.string().trim().min(1).max(40)).max(20);

/** Today's date at UTC midnight, matching how @db.Date columns are stored. */
export function todayUtc(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}
