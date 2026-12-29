
const fastify = require('fastify')({
  logger: true,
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
  taskCron: '*/1 * * * *',
  getUserModel: () => {
    return fastify.account.models.user;
  },
  getTenantModels: () => {
    return {
      tenant: fastify.tenant.models.tenant,
      tenantUser: fastify.tenant.models.tenantUser,
      tenantOrg: fastify.tenant.models.tenantOrg
    };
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
      fastify.register(require('@kne/fastify-sequelize'), {
        db: {
          dialect: fastify.config.DB_DIALECT,
          host: fastify.config.DB_HOST,
          port: fastify.config.DB_PORT,
          database: fastify.config.DB_DATABASE,
          username: fastify.config.DB_USERNAME,
          password: fastify.config.DB_PASSWORD
        },
        modelsGlobOptions: {
          syncOptions: {}
        },
        getUserModel: options.getUserModel,
        getTenantModels: options.getTenantModels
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

      fastify.register(require('@kne/fastify-tenant'), {
        prefix: `${options.prefix}/tenant`,
        getUserModel: options.getUserModel,
        permissionsProfile: path.resolve(__dirname, './libs/permissions.js'),
        onPermissionChange: payload => fastify.oidc.onPermissionChange(payload)
      });

      // .env 里的值不一定写入 process.env（@fastify/env 7 起不再写入），fastify-oidc 的环境变量默认值可能读不到，需显式传入。
      // 切 central 只需改 AUTH_MODE / OIDC_* 环境变量，业务代码不变。
      // legacyToken:false = 不再兼容旧 X-User-Token，资源接口只接受 OIDC access_token（前端由 components-admin:Oidc 注入 Bearer）。
      fastify.register(require('@kne/fastify-oidc'), {
        mode: fastify.config.AUTH_MODE || 'standalone',
        selfClient: { clientName: 'Audit-center' },
        origin: fastify.config.ORIGIN,
        keyEncryptionSecret: fastify.config.OIDC_KEY_SECRET,
        legacyToken: false,
        // 部署到应用中心时宿主注入 OIDC_APP_CODE 等；带本地租户数据，以 independent 模式托管宿主同步过来的租户
        tenant: () => fastify.tenant,
        app: { tenantMode: 'independent' },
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
      fastify.register(require('@kne/fastify-file-manager'), {
        prefix: `${options.prefix}/static`,
        root: path.resolve('./static')
      });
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
