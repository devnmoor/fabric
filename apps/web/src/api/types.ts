import type { BoardId, Diagnostic, FabricProject } from '@fabric/core';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: 'student' | 'teacher';
  createdAt: string;
}

export interface ProjectSummary {
  id: string;
  title: string;
  board: BoardId;
  isPublic: boolean;
  updatedAt: string;
  createdAt?: string;
}

export interface ProjectDetails {
  id: string;
  title: string;
  description: string;
  board: BoardId;
  isPublic: boolean;
  data: FabricProject;
  /** Increases on every content change; sent back as `baseRevision` to detect conflicts. */
  revision: number;
  owner: { username: string; displayName: string };
  canEdit: boolean;
  remixOf: { id: string; title: string; owner: string | null } | null;
  remixCount: number;
  createdAt: string;
  updatedAt: string;
  sharedAt: string | null;
}

export interface ProjectCard {
  id: string;
  title: string;
  description: string;
  board: BoardId;
  sharedAt: string | null;
  author: { username: string; displayName: string };
  remixCount: number;
}

export interface Utilization {
  name: string;
  used: number;
  available: number;
}

export type BuildResponse =
  | {
      ok: true;
      board: BoardId;
      filename: string;
      bitstream: string;
      logic: Utilization;
      utilization: Utilization[];
      fmaxMhz: number | null;
      clockMhz: number;
      timingMet: boolean;
      warnings: string[];
      durationMs: number;
      diagnostics: Diagnostic[];
      flashCommands: { tool: string; command: string; url: string }[];
    }
  | { ok: false; board: BoardId; error: string; log: string; diagnostics: Diagnostic[] };

export interface ClassSummary {
  id: string;
  name: string;
  joinCode: string;
  memberCount: number;
  createdAt: string;
}

export interface EnrolledClass {
  id: string;
  name: string;
  teacher: string;
  joinedAt: string;
}

export interface ClassMember {
  id: string;
  username: string;
  displayName: string;
  joinedAt: string;
  completedTutorials: string[];
  /** The teacher created this account and can reset its password. */
  managed: boolean;
  projectCount: number;
}

export type ClassDetails =
  | {
      role: 'teacher';
      class: { id: string; name: string; teacher: string; joinCode: string; createdAt: string };
      members: ClassMember[];
    }
  | { role: 'student'; class: { id: string; name: string; teacher: string } };
