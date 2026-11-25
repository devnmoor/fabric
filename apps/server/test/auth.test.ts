import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

describe('auth', () => {
  it('signs up, remembers the session, and logs out', async () => {
    const c = new Client(t.app);
    const res = await c.post('/api/auth/signup', {
      username: 'Ada_L',
      password: 'analytical engine',
      displayName: 'Ada',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({
      username: 'ada_l',
      displayName: 'Ada',
      role: 'student',
    });
    expect(res.headers['set-cookie']).toMatch(/HttpOnly/);
    expect((await c.get('/api/auth/me')).json().user.username).toBe('ada_l');
    expect((await c.post('/api/auth/logout')).statusCode).toBe(204);
    expect((await c.get('/api/auth/me')).json().user).toBeNull();
  });

  it('rejects bad input with a readable message', async () => {
    const c = new Client(t.app);
    const short = await c.post('/api/auth/signup', {
      username: 'ab',
      password: 'long enough password',
    });
    expect(short.statusCode).toBe(400);
    expect(short.json().error.message).toMatch(/at least 3 characters/);
    const weak = await c.post('/api/auth/signup', { username: 'abc', password: 'short' });
    expect(weak.json().error.message).toMatch(/at least 8 characters/);
    const bad = await c.post('/api/auth/signup', {
      username: 'a b c',
      password: 'long enough password',
    });
    expect(bad.json().error.message).toMatch(/letters, numbers/);
  });

  it('does not allow duplicate usernames (case-insensitive)', async () => {
    await new Client(t.app).signup('grace');
    const res = await new Client(t.app).post('/api/auth/signup', {
      username: 'GRACE',
      password: 'another password',
    });
    expect(res.statusCode).toBe(409);
  });

  it('logs in with the right password only', async () => {
    await new Client(t.app).signup('linus');
    const c = new Client(t.app);
    const wrong = await c.post('/api/auth/login', {
      username: 'linus',
      password: 'nope nope nope',
    });
    expect(wrong.statusCode).toBe(401);
    const unknown = await c.post('/api/auth/login', {
      username: 'nobody',
      password: 'nope nope nope',
    });
    expect(unknown.statusCode).toBe(401);
    const ok = await c.post('/api/auth/login', {
      username: 'LINUS',
      password: 'correct horse battery',
    });
    expect(ok.statusCode).toBe(200);
    expect((await c.get('/api/auth/me')).json().user.username).toBe('linus');
  });

  it('changes the password and logs out other sessions', async () => {
    const a = new Client(t.app);
    await a.signup('margaret');
    const b = new Client(t.app);
    await b.post('/api/auth/login', { username: 'margaret', password: 'correct horse battery' });
    const noCurrent = await a.patch('/api/auth/me', { newPassword: 'apollo guidance' });
    expect(noCurrent.statusCode).toBe(400);
    const res = await a.patch('/api/auth/me', {
      displayName: 'Margaret H.',
      currentPassword: 'correct horse battery',
      newPassword: 'apollo guidance',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.displayName).toBe('Margaret H.');
    expect((await a.get('/api/auth/me')).json().user).not.toBeNull();
    expect((await b.get('/api/auth/me')).json().user).toBeNull();
    const login = await new Client(t.app).post('/api/auth/login', {
      username: 'margaret',
      password: 'apollo guidance',
    });
    expect(login.statusCode).toBe(200);
  });

  it('deletes the account and its projects', async () => {
    const c = new Client(t.app);
    await c.signup('temp');
    const project = (await c.post('/api/projects', { title: 'Bye' })).json().project;
    expect((await c.delete('/api/auth/me', { password: 'wrong password!' })).statusCode).toBe(400);
    expect((await c.delete('/api/auth/me', { password: 'correct horse battery' })).statusCode).toBe(
      204,
    );
    expect((await c.get('/api/auth/me')).json().user).toBeNull();
    const other = new Client(t.app);
    await other.signup('other');
    expect((await other.get(`/api/projects/${project.id}`)).statusCode).toBe(404);
  });
});
