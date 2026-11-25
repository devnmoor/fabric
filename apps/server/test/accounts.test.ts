import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getTutorial } from '@fabric/core';
import { projects } from '../src/db/schema.js';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const blink = () => getTutorial('blink')!.solution();

describe('saving projects safely', () => {
  it('detects edits made somewhere else and can still overwrite on purpose', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    const { project } = (await c.post('/api/projects', { title: 'A', data: blink() })).json();
    expect(project.revision).toBe(1);

    // Tab 1 saves, based on revision 1.
    const first = await c.patch(`/api/projects/${project.id}`, { title: 'B', baseRevision: 1 });
    expect(first.statusCode).toBe(200);
    expect(first.json().project.revision).toBe(2);

    // Tab 2 still thinks it has revision 1: conflict, with the current copy attached.
    const stale = await c.patch(`/api/projects/${project.id}`, { title: 'C', baseRevision: 1 });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('conflict');
    expect(stale.json().error.details.project).toMatchObject({ title: 'B', revision: 2 });

    // Overwriting without a base revision always works.
    const forced = await c.patch(`/api/projects/${project.id}`, { title: 'C' });
    expect(forced.json().project).toMatchObject({ title: 'C', revision: 3 });

    // Sharing isn't a content change and never conflicts.
    const shared = await c.patch(`/api/projects/${project.id}`, {
      isPublic: true,
      baseRevision: 1,
    });
    expect(shared.json().project).toMatchObject({ isPublic: true, revision: 3 });
  });

  it('saves HDL files and designs, and upgrades projects saved in the old format', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    const data = {
      ...blink(),
      top: { kind: 'hdl', module: 'main' },
      files: [{ name: 'main.sv', content: 'module main(output logic [7:0] led);\nendmodule\n' }],
    };
    const { project } = (await c.post('/api/projects', { title: 'HDL', data })).json();
    const loaded = (await c.get(`/api/projects/${project.id}`)).json().project;
    expect(loaded.data.files).toEqual(data.files);
    expect(loaded.data.top).toEqual({ kind: 'hdl', module: 'main' });

    const bad = await c.patch(`/api/projects/${project.id}`, {
      data: { ...data, files: [{ name: 'main.txt', content: '' }] },
    });
    expect(bad.statusCode).toBe(400);

    // A project stored as version 1 comes back as version 2.
    const v1 = { version: 1, workspace: blink().workspace, variableBits: {}, board: 'icestick' };
    await t.database.db
      .update(projects)
      .set({ data: v1 as never })
      .where(eq(projects.id, project.id));
    const upgraded = (await c.get(`/api/projects/${project.id}`)).json().project.data;
    expect(upgraded).toMatchObject({ version: 2, board: 'icestick', files: [], fsms: [] });
    expect((await c.post('/api/projects', { data: v1 })).statusCode).toBe(201);
  });

  it('duplicates your own projects only', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    const { project } = (await c.post('/api/projects', { title: 'Mine', data: blink() })).json();
    const copy = await c.post(`/api/projects/${project.id}/duplicate`);
    expect(copy.statusCode).toBe(201);
    expect(copy.json().project).toMatchObject({ title: 'Mine (copy)', remixOf: null });

    const other = new Client(t.app);
    await other.signup('someone');
    expect((await other.post(`/api/projects/${project.id}/duplicate`)).statusCode).toBe(403);
  });
});

describe('teacher-managed student accounts', () => {
  it('creates accounts, lets students log in, and resets their passwords', async () => {
    const teacher = new Client(t.app);
    await teacher.signup('teach', 'teacher');
    const cls = (await teacher.post('/api/classes', { name: 'Lab' })).json().class;

    const res = await teacher.post(`/api/classes/${cls.id}/students`, {
      students: [{ displayName: 'Ada Lovelace' }, { displayName: 'Alan Turing' }],
    });
    expect(res.statusCode).toBe(201);
    const [ada] = res.json().students;
    expect(ada.username).toMatch(/^adalovelace\d+$/);
    expect(ada.password).toMatch(/^[a-z2-9]{10}$/);

    const student = new Client(t.app);
    const login = await student.post('/api/auth/login', {
      username: ada.username,
      password: ada.password,
    });
    expect(login.statusCode).toBe(200);

    const detail = (await teacher.get(`/api/classes/${cls.id}`)).json();
    expect(detail.members).toHaveLength(2);
    expect(detail.members.every((m: { managed: boolean }) => m.managed)).toBe(true);

    const reset = await teacher.post(`/api/classes/${cls.id}/members/${ada.id}/password`);
    expect(reset.statusCode).toBe(200);
    const { password } = reset.json();
    expect(password).not.toBe(ada.password);
    // The old session is gone and the new password works.
    expect((await student.get('/api/auth/me')).json().user).toBeNull();
    const again = await student.post('/api/auth/login', { username: ada.username, password });
    expect(again.statusCode).toBe(200);
  });

  it("doesn't let teachers take over accounts they didn't create", async () => {
    const teacher = new Client(t.app);
    await teacher.signup('teach', 'teacher');
    const cls = (await teacher.post('/api/classes', { name: 'Lab' })).json().class;
    const student = new Client(t.app);
    const s = await student.signup('selfmade');
    await student.post('/api/classes/join', { joinCode: cls.joinCode });
    const reset = await teacher.post(`/api/classes/${cls.id}/members/${s.id}/password`);
    expect(reset.statusCode).toBe(403);

    // Students can't create accounts.
    expect(
      (
        await student.post(`/api/classes/${cls.id}/students`, {
          students: [{ displayName: 'X' }],
        })
      ).statusCode,
    ).toBe(403);
  });
});
