const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { expect } = require('chai');
const { createAuditConnections, compressResponses } = require('../libs/audit-config');

const prefix = '/api/v1/audit';

describe('审计中心', function () {
  this.timeout(30000);
  let fastify;
  let dir;
  const log = console.log;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-center-'));
    Object.assign(process.env, { DB_DIALECT: 'sqlite', DB_HOST: path.join(dir, 'data.db'), IS_TEST: 'true', AUTH_MODE: 'standalone', OIDC_KEY_SECRET: 'test-only-secret-0123456789abcdef' });
    delete process.env.DB_TABLE_PREFIX;
    console.log = () => {};
    const server = require('../server');
    server.createServer();
    fastify = server.fastify;
    fastify.log.level = 'silent';
    await fastify.ready();
    await fastify.audit.ready;
  });

  after(async () => {
    if (fastify) await fastify.close();
    console.log = log;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('数据库选择', () => {
    const db = { dialect: 'postgres', database: 'main' };
    const base = { AUDIT_DB_DIALECT: 'postgres' };
    expect(createAuditConnections(db, base).audit.db.database).to.equal('main');
    expect(createAuditConnections(db, { ...base, DB_TABLE_PREFIX: 't_x_' })).to.deep.equal({});
    expect(createAuditConnections(db, { ...base, DB_TABLE_PREFIX: 't_x_', AUDIT_DB_DATABASE: 'own' }).audit.db.database).to.equal('own');
  });

  it('以独立审计库模式启动，管理接口需要登录', async () => {
    expect(fastify.audit.runtime.state.status).to.equal('ready');
    expect(fastify.audit.runtime.mode).to.equal('dedicated');
    const body = (await fastify.inject(`${prefix}/app/list`)).json();
    expect(body.code).to.not.equal(0);
    expect(body.data).to.equal(undefined);
  });

  it('接收服务端上报，浏览器接口压缩返回', async () => {
    const { app, secret } = await fastify.audit.services.app.create({ app: 'demo' });
    const res = await fastify.inject({
      method: 'POST',
      url: `${prefix}/server/ingest`,
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json', 'content-encoding': 'gzip', 'accept-encoding': 'gzip' },
      payload: zlib.gzipSync(JSON.stringify({ calls: [{ route: '/api/x', statusCode: 200 }] }))
    });
    expect(res.json().data).to.include({ accepted: 1 });

    const config = await fastify.inject({ url: `${prefix}/client-config?clientKey=${app.clientKey}`, headers: { 'accept-encoding': 'gzip, br' } });
    expect(config.headers['content-encoding']).to.equal('gzip');
    expect(config.headers['access-control-allow-origin']).to.equal('*');
    expect(JSON.parse(zlib.gunzipSync(config.rawPayload)).data.enabled).to.equal(true);
  });

  it('其他接口不压缩', async () => {
    expect(await compressResponses(prefix)({ url: '/api/v1/user', headers: { 'accept-encoding': 'gzip' } }, {}, '{}')).to.equal('{}');
  });
});
