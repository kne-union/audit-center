const zlib = require('zlib');
const { promisify } = require('util');
const audit = require('@kne/fastify-audit');

const gzip = promisify(zlib.gzip);

const withStorage = db => (db.dialect === 'sqlite' ? Object.assign({}, db, { storage: db.host }) : db);

// 审计数据使用单独的连接。未配置 AUDIT_DB_* 时连接应用库；
// 应用库若是应用中心的共享库（注入了 DB_TABLE_PREFIX），不另建连接，按共库模式限制采集和容量
const createAuditConnections = (db, config) => {
  const { AUDIT_DB_DIALECT, AUDIT_DB_HOST, AUDIT_DB_PORT, AUDIT_DB_DATABASE, AUDIT_DB_USERNAME, AUDIT_DB_PASSWORD, DB_TABLE_PREFIX } = config;
  if (AUDIT_DB_DATABASE || (AUDIT_DB_DIALECT === 'sqlite' && AUDIT_DB_HOST)) {
    const target = { dialect: AUDIT_DB_DIALECT, host: AUDIT_DB_HOST, port: AUDIT_DB_PORT, database: AUDIT_DB_DATABASE, username: AUDIT_DB_USERNAME, password: AUDIT_DB_PASSWORD };
    return { audit: audit.createConnectionConfig(withStorage(target), { prefix: 't_', forcePrefix: false }) };
  }
  if (DB_TABLE_PREFIX && DB_TABLE_PREFIX.trim()) return {};
  return { audit: audit.createConnectionConfig(withStorage(db)) };
};

const buildAuditOptions = (config, { prefix, release, storage }) => ({
  app: 'audit-center',
  env: config.ENV,
  release,
  prefix,
  center: true,
  allowSharedDb: config.AUDIT_ALLOW_SHARED_DB,
  timezoneOffset: config.AUDIT_TIMEZONE_OFFSET,
  storage,
  handleSignals: true
});

// 应用中心网关会改写明文 JSON 里以 /api/ 开头的字符串，压缩后可保持审计内容原样。
// 服务端上报的响应不含这类内容，不压缩
const compressResponses = prefix => async (request, reply, payload) => {
  const url = request.url;
  if (!url.startsWith(`${prefix}/`) || url.startsWith(`${prefix}/server/`) || typeof payload !== 'string' || !/\bgzip\b/.test(request.headers['accept-encoding'] || '')) return payload;
  const body = await gzip(payload);
  reply.header('content-encoding', 'gzip');
  reply.header('vary', 'accept-encoding');
  return body;
};

module.exports = { createAuditConnections, buildAuditOptions, compressResponses };
