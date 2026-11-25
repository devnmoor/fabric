import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTutorial } from '@fabric/core';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

describe('classes', () => {
  it('lets a teacher create a class, students join, and the teacher follow progress', async () => {
    const teacher = new Client(t.app);
    await teacher.signup('ms_frizzle', 'teacher');
    const created = await teacher.post('/api/classes', { name: 'Period 3' });
    expect(created.statusCode).toBe(201);
    const cls = created.json().class;
    expect(cls.joinCode).toMatch(/^[A-Z2-9]{8}$/);

    const student = new Client(t.app);
    const s = await student.signup('arnold');
    const joined = await student.post('/api/classes/join', {
      joinCode: cls.joinCode.toLowerCase(),
    });
    expect(joined.statusCode).toBe(200);
    expect(joined.json().class).toMatchObject({ name: 'Period 3', teacher: 'ms_frizzle' });
    // Joining twice is fine.
    expect((await student.post('/api/classes/join', { joinCode: cls.joinCode })).statusCode).toBe(
      200,
    );

    const blink = getTutorial('blink')!;
    const passed = await student.post('/api/progress/blink', { project: blink.solution() });
    expect(passed.json().passed).toBe(true);
    const privateProject = (
      await student.post('/api/projects', { title: 'Homework', data: blink.solution() })
    ).json().project;

    const list = (await teacher.get('/api/classes')).json();
    expect(list.teaching).toHaveLength(1);
    expect(list.teaching[0].memberCount).toBe(1);

    const detail = (await teacher.get(`/api/classes/${cls.id}`)).json();
    expect(detail.role).toBe('teacher');
    expect(detail.members).toHaveLength(1);
    expect(detail.members[0]).toMatchObject({
      username: 'arnold',
      completedTutorials: ['blink'],
      projectCount: 1,
    });

    const projects = (await teacher.get(`/api/classes/${cls.id}/members/${s.id}/projects`)).json()
      .items;
    expect(projects.map((p: { title: string }) => p.title)).toEqual(['Homework']);
    // Teachers can open their students' private projects (read-only).
    const opened = await teacher.get(`/api/projects/${privateProject.id}`);
    expect(opened.statusCode).toBe(200);
    expect(opened.json().project.canEdit).toBe(false);

    const studentView = (await student.get(`/api/classes/${cls.id}`)).json();
    expect(studentView).toMatchObject({ role: 'student', class: { name: 'Period 3' } });
    expect(studentView.members).toBeUndefined();
    expect(studentView.class.joinCode).toBeUndefined();

    // Leaving the class ends the teacher's access.
    expect((await student.delete(`/api/classes/${cls.id}/members/${s.id}`)).statusCode).toBe(204);
    expect((await teacher.get(`/api/projects/${privateProject.id}`)).statusCode).toBe(404);
  });

  it('only lets teachers create classes and manage their own', async () => {
    const student = new Client(t.app);
    await student.signup('kid');
    expect((await student.post('/api/classes', { name: 'Mine' })).statusCode).toBe(403);
    expect((await student.post('/api/classes/join', { joinCode: 'ZZZZZZZZ' })).statusCode).toBe(
      404,
    );
    expect((await student.post('/api/classes/join', { joinCode: 'nope' })).statusCode).toBe(400);

    const teacher = new Client(t.app);
    await teacher.signup('teach', 'teacher');
    const cls = (await teacher.post('/api/classes', { name: 'A' })).json().class;
    const otherTeacher = new Client(t.app);
    await otherTeacher.signup('teach2', 'teacher');
    expect((await otherTeacher.get(`/api/classes/${cls.id}`)).statusCode).toBe(404);
    expect((await otherTeacher.delete(`/api/classes/${cls.id}`)).statusCode).toBe(403);
    expect((await teacher.post('/api/classes/join', { joinCode: cls.joinCode })).statusCode).toBe(
      400,
    );
    expect((await teacher.delete(`/api/classes/${cls.id}`)).statusCode).toBe(204);
  });
});
