import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTutorial, MAX_PROJECT_BYTES } from '@fabric/core';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

const blink = () => getTutorial('blink')!.solution();

describe('projects', () => {
  it('creates, lists, updates and deletes projects', async () => {
    const c = new Client(t.app);
    await c.signup('maker');
    expect((await c.get('/api/projects')).statusCode).toBe(200);
    const created = await c.post('/api/projects', { title: 'Blinky', data: blink() });
    expect(created.statusCode).toBe(201);
    const project = created.json().project;
    expect(project).toMatchObject({
      title: 'Blinky',
      board: 'icebreaker',
      isPublic: false,
      canEdit: true,
    });

    const list = (await c.get('/api/projects')).json().items;
    expect(list.map((p: { title: string }) => p.title)).toEqual(['Blinky']);

    const updated = await c.patch(`/api/projects/${project.id}`, {
      title: 'Blinky 2',
      data: { ...blink(), board: 'icestick' },
    });
    expect(updated.json().project).toMatchObject({ title: 'Blinky 2', board: 'icestick' });

    expect((await c.delete(`/api/projects/${project.id}`)).statusCode).toBe(204);
    expect((await c.get(`/api/projects/${project.id}`)).statusCode).toBe(404);
  });

  it('starts new projects empty and requires login', async () => {
    const anon = new Client(t.app);
    expect((await anon.post('/api/projects', { title: 'x' })).statusCode).toBe(401);
    const c = new Client(t.app);
    await c.signup('newbie');
    const p = (await c.post('/api/projects', {})).json().project;
    expect(p.title).toBe('Untitled project');
    expect(p.data.version).toBe(1);
  });

  it('rejects data that is not a Fabric project, or too big', async () => {
    const c = new Client(t.app);
    await c.signup('hacker');
    expect((await c.post('/api/projects', { data: { hello: 'world' } })).statusCode).toBe(400);
    const huge = {
      ...blink(),
      workspace: { ...blink().workspace, padding: 'x'.repeat(MAX_PROJECT_BYTES) },
    };
    const res = await c.post('/api/projects', { data: huge });
    expect([413, 400]).toContain(res.statusCode);
  });

  it('keeps private projects private and lets only the owner edit', async () => {
    const owner = new Client(t.app);
    await owner.signup('owner');
    const p = (await owner.post('/api/projects', { title: 'Secret', data: blink() })).json()
      .project;
    const other = new Client(t.app);
    await other.signup('snoop');
    expect((await other.get(`/api/projects/${p.id}`)).statusCode).toBe(404);
    expect((await new Client(t.app).get(`/api/projects/${p.id}`)).statusCode).toBe(404);
    expect((await other.patch(`/api/projects/${p.id}`, { title: 'Mine now' })).statusCode).toBe(
      403,
    );
    expect((await other.delete(`/api/projects/${p.id}`)).statusCode).toBe(403);
    expect((await other.post(`/api/projects/${p.id}/remix`)).statusCode).toBe(404);
  });

  it('shares projects to the gallery and lets others remix them', async () => {
    const owner = new Client(t.app);
    await owner.signup('sharer');
    const p = (await owner.post('/api/projects', { title: 'Traffic light', data: blink() })).json()
      .project;
    await owner.patch(`/api/projects/${p.id}`, {
      isPublic: true,
      description: 'Red, yellow, green',
    });

    const anon = new Client(t.app);
    const view = await anon.get(`/api/projects/${p.id}`);
    expect(view.statusCode).toBe(200);
    expect(view.json().project).toMatchObject({ canEdit: false, owner: { username: 'sharer' } });

    const gallery = (await anon.get('/api/gallery')).json();
    expect(gallery.items).toHaveLength(1);
    expect(gallery.items[0]).toMatchObject({
      title: 'Traffic light',
      author: { username: 'sharer' },
      remixCount: 0,
    });

    const fan = new Client(t.app);
    await fan.signup('fan');
    const remix = await fan.post(`/api/projects/${p.id}/remix`);
    expect(remix.statusCode).toBe(201);
    expect(remix.json().project).toMatchObject({
      title: 'Traffic light remix',
      canEdit: true,
      remixOf: { id: p.id, owner: 'sharer' },
    });
    expect((await anon.get(`/api/projects/${p.id}`)).json().project.remixCount).toBe(1);

    const profile = (await anon.get('/api/users/sharer')).json();
    expect(profile.user.username).toBe('sharer');
    expect(profile.projects).toHaveLength(1);
  });

  it('searches and paginates the gallery', async () => {
    const c = new Client(t.app);
    await c.signup('prolific');
    for (let i = 0; i < 5; i++) {
      const p = (await c.post('/api/projects', { title: `Counter ${i}`, data: blink() })).json()
        .project;
      await c.patch(`/api/projects/${p.id}`, { isPublic: true });
    }
    const odd = (await c.post('/api/projects', { title: '100% fun_stuff', data: blink() })).json()
      .project;
    await c.patch(`/api/projects/${odd.id}`, { isPublic: true });

    const first = (await c.get('/api/gallery?limit=4')).json();
    expect(first.items).toHaveLength(4);
    expect(first.nextCursor).toBeTruthy();
    const second = (
      await c.get(`/api/gallery?limit=4&cursor=${encodeURIComponent(first.nextCursor)}`)
    ).json();
    expect(second.items).toHaveLength(2);
    expect(second.nextCursor).toBeNull();
    const ids = new Set([...first.items, ...second.items].map((p: { id: string }) => p.id));
    expect(ids.size).toBe(6);

    expect((await c.get('/api/gallery?q=counter')).json().items).toHaveLength(5);
    expect((await c.get('/api/gallery?q=100%25')).json().items).toHaveLength(1);
    expect((await c.get('/api/gallery?q=fun_')).json().items).toHaveLength(1);
    expect((await c.get('/api/gallery?cursor=garbage')).statusCode).toBe(400);
  });
});
