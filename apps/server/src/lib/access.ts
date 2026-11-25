import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/index.js';
import { classes, classMembers, type Project, type User } from '../db/schema.js';

/** True when `teacher` teaches a class that `studentId` is in. */
export async function teachesStudent(
  db: Database,
  teacher: User,
  studentId: string,
): Promise<boolean> {
  if (teacher.role !== 'teacher') return false;
  const rows = await db
    .select({ id: classes.id })
    .from(classes)
    .innerJoin(classMembers, eq(classMembers.classId, classes.id))
    .where(and(eq(classes.teacherId, teacher.id), eq(classMembers.userId, studentId)))
    .limit(1);
  return rows.length > 0;
}

/** Who can see a project: its owner, anyone if it's shared, and the owner's teachers. */
export async function canViewProject(
  db: Database,
  user: User | null,
  project: Project,
): Promise<boolean> {
  if (project.isPublic) return true;
  if (!user) return false;
  if (project.ownerId === user.id) return true;
  return teachesStudent(db, user, project.ownerId);
}
