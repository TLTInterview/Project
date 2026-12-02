/**
 * npm run db:seed        -> creates the first Admin from ADMIN_EMAIL / ADMIN_PASSWORD (idempotent)
 * npm run db:seed:demo   -> also adds a demo Team Lead, Employees and a sample project
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, Priority } from '@prisma/client';
import bcrypt from 'bcryptjs';

const envFile = join(__dirname, '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const prisma = new PrismaClient();
const DEMO_PASSWORD = 'Demo!Pass2026';

async function upsertUser(email: string, name: string, role: 'ADMIN' | 'TEAM_LEAD' | 'EMPLOYEE', password: string, mustChange: boolean) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  return prisma.user.create({
    data: { email, name, role, passwordHash: await bcrypt.hash(password, 12), mustChangePassword: mustChange },
  });
}

async function main() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD to seed the first Admin.');
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters.');
  const admin = await upsertUser(email, 'System Admin', 'ADMIN', password, true);
  console.log(`Admin ready: ${admin.email}`);

  if (!process.argv.includes('--demo')) return;

  const lead = await upsertUser('lead@example.local', 'Ravi Menon', 'TEAM_LEAD', DEMO_PASSWORD, false);
  const lead2 = await upsertUser('lead2@example.local', 'Grace Okafor', 'TEAM_LEAD', DEMO_PASSWORD, false);
  const e1 = await upsertUser('anna@example.local', 'Anna Lindqvist', 'EMPLOYEE', DEMO_PASSWORD, false);
  const e2 = await upsertUser('kenji@example.local', 'Kenji Watanabe', 'EMPLOYEE', DEMO_PASSWORD, false);
  const e3 = await upsertUser('sofia@example.local', 'Sofia Alvarez', 'EMPLOYEE', DEMO_PASSWORD, false);

  if (await prisma.project.findUnique({ where: { code: 'PORTAL' } })) {
    console.log('Demo project already exists.');
    return;
  }

  const day = (offset: number) => {
    const d = new Date();
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset));
  };

  const project = await prisma.project.create({
    data: {
      code: 'PORTAL',
      name: 'Customer Portal Revamp',
      description: 'Rebuild the self-service customer portal with the new design system.',
      client: 'Customer Success',
      priority: 'HIGH',
      status: 'ACTIVE',
      startDate: day(-21),
      targetEndDate: day(40),
      tags: ['web', 'customer'],
      leadId: lead.id,
      members: { create: [{ userId: e1.id }, { userId: e2.id }, { userId: e3.id }] },
      columns: { create: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'].map((name, position) => ({ name, position })) },
    },
    include: { columns: { orderBy: { position: 'asc' } } },
  });

  const [backlog, todo, doing, review, done] = project.columns;
  const tasks: { title: string; col: typeof backlog; who?: string; pr: Priority; due?: number; est?: number; labels?: string[] }[] = [
    { title: 'Audit existing portal pages', col: done, who: e1.id, pr: 'MEDIUM', due: -10, est: 6, labels: ['research'] },
    { title: 'Set up design tokens', col: done, who: e2.id, pr: 'HIGH', due: -5, est: 8, labels: ['design'] },
    { title: 'Login and session handling', col: review, who: e2.id, pr: 'HIGH', due: 1, est: 12, labels: ['backend'] },
    { title: 'Account overview page', col: doing, who: e1.id, pr: 'HIGH', due: 3, est: 10, labels: ['frontend'] },
    { title: 'Invoice download endpoint', col: doing, who: e3.id, pr: 'MEDIUM', due: -1, est: 5, labels: ['backend'] },
    { title: 'Support ticket form', col: todo, who: e3.id, pr: 'MEDIUM', due: 9, est: 6, labels: ['frontend'] },
    { title: 'Accessibility review', col: todo, pr: 'LOW', due: 20, est: 4, labels: ['qa'] },
    { title: 'Usage analytics events', col: backlog, pr: 'LOW', est: 3 },
    { title: 'Dark mode exploration', col: backlog, pr: 'LOW' },
  ];
  let n = 0;
  for (const t of tasks) {
    n++;
    const task = await prisma.task.create({
      data: {
        projectId: project.id,
        number: n,
        columnId: t.col.id,
        position: n * 1024,
        title: t.title,
        assigneeId: t.who ?? null,
        reporterId: lead.id,
        priority: t.pr,
        labels: t.labels ?? [],
        dueDate: t.due === undefined ? null : day(t.due),
        estimateMinutes: t.est ? t.est * 60 : null,
      },
    });
    if (t.who && (t.col === done || t.col === review || t.col === doing)) {
      await prisma.timeEntry.create({ data: { taskId: task.id, userId: t.who, workDate: day(-1), minutes: 90 + n * 15, note: 'Progress' } });
    }
  }
  await prisma.project.update({ where: { id: project.id }, data: { taskCounter: n } });

  await prisma.project.create({
    data: {
      code: 'HRAPP',
      name: 'HR Leave Management',
      description: 'Internal leave request and approval workflow.',
      client: 'People Ops',
      priority: 'MEDIUM',
      status: 'PLANNING',
      startDate: day(7),
      targetEndDate: day(90),
      leadId: lead2.id,
      members: { create: [{ userId: e1.id }] },
      columns: { create: ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'].map((name, position) => ({ name, position })) },
    },
  });

  console.log(`Demo data created. Demo accounts use password ${DEMO_PASSWORD}:`);
  console.log('  lead@example.local (Team Lead), anna@example.local, kenji@example.local, sofia@example.local (Employees)');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
