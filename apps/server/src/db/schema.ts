import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import type { FabricProject } from '@fabric/core';

export const ROLES = ['student', 'teacher'] as const;
export type Role = (typeof ROLES)[number];

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    /** Lower-case, unique. Shown publicly. */
    username: text('username').notNull().unique(),
    displayName: text('display_name').notNull(),
    email: text('email').unique(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').$type<Role>().notNull().default('student'),
    /** Set for student accounts a teacher created; that teacher may reset the password. */
    managedById: uuid('managed_by_id').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [check('users_role_check', sql`${t.role} in ('student', 'teacher')`)],
);

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the session token (the token itself only lives in the user's cookie). */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    data: jsonb('data').$type<FabricProject>().notNull(),
    /** Goes up by one on every content change; clients send it back to detect conflicting edits. */
    revision: integer('revision').notNull().default(1),
    board: text('board').notNull(),
    isPublic: boolean('is_public').notNull().default(false),
    remixOfId: uuid('remix_of_id').references((): AnyPgColumn => projects.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    sharedAt: timestamp('shared_at', { withTimezone: true }),
  },
  (t) => [
    index('projects_owner_idx').on(t.ownerId, t.updatedAt),
    index('projects_public_idx').on(t.isPublic, t.sharedAt),
    index('projects_remix_idx').on(t.remixOfId),
  ],
);

export const classes = pgTable(
  'classes',
  {
    id: uuid('id').primaryKey(),
    teacherId: uuid('teacher_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    joinCode: text('join_code').notNull().unique(),
    createdAt: createdAt(),
  },
  (t) => [index('classes_teacher_idx').on(t.teacherId)],
);

export const classMembers = pgTable(
  'class_members',
  {
    classId: uuid('class_id')
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.classId, t.userId] }),
    index('class_members_user_idx').on(t.userId),
  ],
);

export const tutorialProgress = pgTable(
  'tutorial_progress',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tutorialId: text('tutorial_id').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tutorialId] })],
);

export type User = typeof users.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type ClassRow = typeof classes.$inferSelect;
