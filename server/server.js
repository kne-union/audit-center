
const audit = require('@kne/fastify-audit');
const { createAuditConnections, buildAuditOptions, compressResponses } = require('./libs/audit-config');

const fastify = require('fastify')({
  logger: true,
  // 只信任本机和内网代理转发的客户端 IP
  trustProxy: 'loopback,linklocal,uniquelocal',
  genReqId: audit.genReqId,
  querystringParser: str => require('qs').parse(str)
});

const fastifyEnv = require('@fastify/env');
const packageJson = require('./package.json');
const path = require('path');
const fs = require('fs');

const version = `v${packageJson.version.split('.')[0]}`;
// 部署包里根目录 package.json 才是应用版本；server 单独运行（如 Docker 镜像）时回退 server/package.json
const appPackageJson = fs.existsSync(path.join(__dirname, '../package.json')) ? require('../package.json') : packageJson;

const options = {
  name: 'project',
  prefix: `/api/${version}`,
  auditPrefix: `/api/${version}/audit`,
  taskCron: '*/1 * * * *',
  getUserModel: () => {
    return fastify.account.models.user;
  }
};



const createServer = () => {
  fastify.register(fastifyEnv, {
    dotenv: true,
    schema: require('./env.schema.json')
  });

  // 须在其它插件之前注册，否则收集不到先定义的路由；文档由 @kne/fastify-app-runtime 的 /open-api.json 输出
  fastify.register(require('@fastify/swagger'), {
    openapi: {
      info: { title: 'audit-center', version: appPackageJson.version }
    }
  });

  fastify.register(require('fastify-cron'));

  fastify.register(
    require('fastify-plugin')(async fastify => {
      const db = {
        dialect: fastify.config.DB_DIALECT,
        host: fastify.config.DB_HOST,
        port: fastify.config.DB_PORT,
        database: fastify.config.DB_DATABASE,
        username: fastify.config.DB_USERNAME,
        password: fastify.config.DB_PASSWORD
      };
      fastify.register(require('@kne/fastify-sequelize'), {
        db,
        connections: createAuditConnections(db, fastify.config),
        modelsGlobOptions: {
          syncOptions: {}
        },
        getUserModel: options.getUserModel
      });

      fastify.register(require('@kne/fastify-account'), {
        isTest: fastify.config.IS_TEST,
        prefix: `${options.prefix}`,
        getUserAuthenticate: () => fastify.oidc.authenticate.user,
        sendMessage: async ({ name, type, messageType, props }) => {
          if (messageType === 1 && type === 0) {
            await fastify.message.services.sendMessage({
              name,
              type: 0,
              code: 'REGISTERCODE',
              props: Object.assign({ appName: 'audit-center' }, props),
              options: {
                title: '注册验证码'
              }
            });
          }
          if (messageType === 1 && type === 5) {
            await fastify.message.services.sendMessage({
              name,
              type: 0,
              code: 'RESETPASSWORDCODE',
              props: Object.assign({ appName: 'audit-center' }, props, {
                url: `${fastify.config.ORIGIN}/account/reset-password/${props.token}${props.options?.referer ? `?referer=${props.options?.referer}` : ''}`
              }),
              options: {
                title: '重置密码'
              }
            });
          }
        }
      });

      fastify.register(require('@kne/fastify-message'), {
        isTest: fastify.config.IS_TEST,
        prefix: `${options.prefix}/message`,
        emailConfig: {
          host: fastify.config.ALISMTP_ENDPOINT,
          port: 465,
          secure: true,
          user: fastify.config.ALISMTP_USER,
          pass: fastify.config.ALISMTP_PASSWORD
        },
        templateDir: path.join(__dirname, './messageTemplate'),
        senders: {}
      });

      fastify.register(require('@kne/fastify-task'), {
        prefix: `${options.prefix}/task`,
        cronTime: options.taskCron,
        task: {
        }
      });

      // .env 里的值不一定写入 process.env（@fastify/env 7 起不再写入），fastify-oidc 的环境变量默认值可能读不到，需显式传入。
      // 切 central 只需改 AUTH_MODE / OIDC_* 环境变量，业务代码不变。
      // legacyToken:false = 不再兼容旧 X-User-Token，资源接口只接受 OIDC access_token（前端由 components-admin:Oidc 注入 Bearer）。
      fastify.register(require('@kne/fastify-oidc'), {
        mode: fastify.config.AUTH_MODE || 'standalone',
        selfClient: { clientName: '审计中心' },
        origin: fastify.config.ORIGIN,
        keyEncryptionSecret: fastify.config.OIDC_KEY_SECRET,
        legacyToken: false,
        // 未配置的项不传，避免 undefined 覆盖插件的环境变量默认值
        ...(fastify.config.OIDC_CLIENT_ID ? { clientId: fastify.config.OIDC_CLIENT_ID } : {}),
        ...(fastify.config.OIDC_AUDIENCE ? { audience: fastify.config.OIDC_AUDIENCE } : {}),
        ...(fastify.config.OIDC_ISSUER ? { issuer: fastify.config.OIDC_ISSUER } : {}),
        ...(fastify.config.OIDC_SERVICE_CLIENT_ID
          ? {
              serviceClient: {
                clientId: fastify.config.OIDC_SERVICE_CLIENT_ID,
                clientSecret: fastify.config.OIDC_SERVICE_CLIENT_SECRET
              }
            }
          : {})
      });
    })
  );

  fastify.register(
    require('fastify-plugin')(async fastify => {
      const { OSS_REGION, OSS_BUCKET, OSS_ACCESS_KEY_ID, OSS_ACCESS_KEY_SECRET, AUDIT_STORAGE_DIR } = fastify.config;
      const ossEnabled = !!(OSS_REGION && OSS_BUCKET && OSS_ACCESS_KEY_ID && OSS_ACCESS_KEY_SECRET);

      fastify.register(require('@kne/fastify-file-manager'), {
        prefix: `${options.prefix}/static`,
        root: path.resolve('./static')
      });

      if (ossEnabled) {
        fastify.register(require('@kne/fastify-aliyun'), {
          prefix: `${options.prefix}/aliyun`,
          // 本应用只用对象存储，语音接口仅管理员可访问
          createAuthenticate: () => [fastify.account.authenticate.user, fastify.account.authenticate.admin],
          oss: {
            baseDir: 'audit-center',
            region: OSS_REGION,
            accessKeyId: OSS_ACCESS_KEY_ID,
            accessKeySecret: OSS_ACCESS_KEY_SECRET,
            bucket: OSS_BUCKET
          }
        });
      }

      await fastify.register(
        audit,
        buildAuditOptions(fastify.config, {
          prefix: options.auditPrefix,
          release: appPackageJson.version,
          storage: ossEnabled ? { provider: 'oss', adapter: () => fastify.aliyun.services.oss } : AUDIT_STORAGE_DIR ? { provider: 'local', root: AUDIT_STORAGE_DIR } : null
        })
      );
    })
  );

  fastify.register(
    require('fastify-plugin')(async fastify => {
      fastify.register(require('@kne/fastify-namespace'), {
        options,
        name: options.name,
        modules: [
          ['controllers', path.resolve(__dirname, './libs/controllers')],
          [
            'models',
            await fastify.sequelize.addModels(path.resolve(__dirname, './libs/models'), {
              getUserModel: options.getUserModel
            })
          ],
          ['services', path.resolve(__dirname, './libs/services')]
        ]
      });
      // 内含 @kne/fastify-setting，须在 sync 之前注册
      await fastify.register(require('@kne/fastify-app-runtime'), {
        root: path.join(__dirname, './build'),
        packageJson: appPackageJson,
        setting: {
          prefix: `${options.prefix}/setting`
        },
        static: {
          manifestFiles: ['manifest.json']
        },
        // 接入租户端左菜单的菜单声明：编辑 server/menus.json，规范见《应用菜单集成规范》
        menus: {
          file: path.join(__dirname, './menus.json')
        }
      });
      await fastify.sequelize.sync();
    })
  );

  fastify.register(require('@kne/fastify-response-data-format'));
  // 须在响应包装之后执行
  fastify.addHook('onSend', compressResponses(options.auditPrefix));
};

module.exports = {
  fastify,
  createServer,
  start: () => {
    createServer();
    return fastify.then(() => {
      fastify.listen({ port: fastify.config.PORT, host: '0.0.0.0' }, (err, address) => {
        if (err) throw err;
        console.log(`Server is now listening on ${address}`);
      });
    });
  }
};
