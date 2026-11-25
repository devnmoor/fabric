import type { User } from '../db/schema.js';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: User['role'];
  createdAt: string;
}

export function publicUser(user: User): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

export interface Author {
  username: string;
  displayName: string;
}
