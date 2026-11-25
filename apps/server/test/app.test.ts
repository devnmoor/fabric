import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client, createTestApp, type TestApp } from './helpers.js';

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(() => t.close());

describe('app', () => {
  it('reports health', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, database: { ok: true } });
  });

  it('blocks state-changing requests from other websites', async () => {
    const c = new Client(t.app);
    const res = await c.request(
      'POST',
      '/api/auth/signup',
      { username: 'evil', password: 'xxxxxxxxxx' },
      { origin: 'https://evil.example' },
    );
    expect(res.statusCode).toBe(403);
    const same = await c.request(
      'POST',
      '/api/auth/signup',
      { username: 'good', password: 'xxxxxxxxxx' },
      { origin: 'http://localhost:80', host: 'localhost:80' },
    );
    expect(same.statusCode).toBe(201);
  });

  it('only accepts JSON bodies', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'username=a&password=b',
    });
    expect(res.statusCode).toBe(415);
  });

  it('serves the web app with client-side routing and caching headers', async () => {
    const page = await t.app.inject({ method: 'GET', url: '/projects/123' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<div id="root">');
    expect(page.headers['cache-control']).toBe('no-cache');
    const asset = await t.app.inject({ method: 'GET', url: '/assets/app-123.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toContain('immutable');
    expect(page.headers['content-security-policy']).toContain("default-src 'self'");
    const api = await t.app.inject({ method: 'GET', url: '/api/nope' });
    expect(api.statusCode).toBe(404);
    expect(api.json().error.code).toBe('not_found');
  });
});

describe('static files', () => {
  it('returns 404 (not the app) for missing files', async () => {
    const t2 = await createTestApp();
    const res = await t2.app.inject({ method: 'GET', url: '/assets/missing-abc.js' });
    expect(res.statusCode).toBe(404);
    await t2.close();
  });
});

describe('home page', () => {
  it('serves index.html at /', async () => {
    const t2 = await createTestApp();
    const res = await t2.app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<div id="root">');
    await t2.close();
  });
});
