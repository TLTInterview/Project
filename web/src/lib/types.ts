export type Role = 'ADMIN' | 'TEAM_LEAD' | 'EMPLOYEE';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED';
export type Health = 'ON_TRACK' | 'AT_RISK' | 'DELAYED' | 'DONE';

export interface Me {
  id: string;
  email: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
  sessionIdleMinutes?: number;
  timerFlagHours?: number;
}

export interface Person {
  id: string;
  name: string;
  email?: string;
  isActive?: boolean;
}

export interface ProjectStats {
  total: number;
  done: number;
  open: number;
  overdue: number;
  progress: number;
}

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  client: string;
  priority: Priority;
  status: ProjectStatus;
  startDate: string | null;
  targetEndDate: string | null;
  tags: string[];
  leadId: string;
  lead: Person;
  updatedAt: string;
  _count: { members: number };
  stats: ProjectStats;
  health: Health;
}

export interface Column {
  id: string;
  projectId: string;
  name: string;
  position: number;
  wipLimit: number | null;
}

export interface ProjectDetail extends Omit<ProjectSummary, '_count'> {
  members: (Person & { addedAt: string })[];
  columns: Column[];
  permissions: { canManage: boolean; isAdmin: boolean };
}

export interface Task {
  id: string;
  projectId: string;
  number: number;
  columnId: string;
  position: number;
  title: string;
  description: string;
  assigneeId: string | null;
  reporterId: string;
  priority: Priority;
  labels: string[];
  dueDate: string | null;
  estimateMinutes: number | null;
  needsAssignee: boolean;
  createdAt: string;
  updatedAt: string;
  assignee: Person | null;
  commentCount: number;
  loggedMinutes: number;
}

export interface TaskDetail extends Omit<Task, 'commentCount' | 'loggedMinutes'> {
  project: { id: string; code: string; name: string };
  column: { id: string; name: string };
  reporter: Person;
  permissions: { canDelete: boolean };
}

export interface Comment {
  id: string;
  taskId: string;
  authorId: string;
  parentId: string | null;
  body: string;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  author: Person;
}

export interface TimeEntry {
  id: string;
  taskId: string;
  userId: string;
  workDate: string;
  minutes: number;
  startedAt: string | null;
  endedAt: string | null;
  isRunning: boolean;
  note: string;
  createdAt: string;
  user?: { id: string; name: string };
  task?: { id: string; number: number; title: string; projectId: string; project: { code: string; name: string } };
  canEdit?: boolean;
}

export interface TaskTime {
  estimateMinutes: number | null;
  loggedMinutes: number;
  byUser: { user: { id: string; name: string }; minutes: number }[];
  entries: TimeEntry[];
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export interface Activity {
  id: string;
  entityType: string;
  entityId: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; name: string };
}

export interface AdminUser extends Person {
  email: string;
  role: Role;
  isActive: boolean;
  lockedUntil: string | null;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  _count: { ledProjects: number; memberships: number };
}
