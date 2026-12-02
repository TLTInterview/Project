import { existsSync } from 'node:fs';
import { join } from 'node:path';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`Environment variable ${name} must be a positive integer, got "${raw}"`);
  return value;
}

function bool(name: string): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return false;
  if (raw !== 'true' && raw !== 'false') throw new Error(`Environment variable ${name} must be "true" or "false", got "${raw}"`);
  return raw === 'true';
}

required('DATABASE_URL');

export const config = {
  port: int('PORT', 3000),
  cookieSecure: bool('COOKIE_SECURE'),
  trustProxy: bool('TRUST_PROXY'),
  sessionIdleMinutes: int('SESSION_IDLE_MINUTES', 30),
  sessionMaxHours: int('SESSION_MAX_HOURS', 12),
  maxFailedLogins: int('MAX_FAILED_LOGINS', 5),
  lockoutMinutes: int('LOCKOUT_MINUTES', 15),
  /** Running timers older than this are flagged in the UI for correction. */
  timerFlagHours: int('TIMER_FLAG_HOURS', 10),
};

export const SESSION_COOKIE = 'pm_session';
