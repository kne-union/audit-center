import { createWithRemoteLoader } from '@kne/remote-loader';
import { LogoutOutlined, PartitionOutlined, SafetyCertificateOutlined, UserOutlined, UserSwitchOutlined } from '@ant-design/icons';

import SystemLayout from '@kne/system-layout';
import '@kne/system-layout/dist/index.css';

import { Outlet } from 'react-router-dom';
import withLocale from './withLocale';
import { useIntl } from '@kne/react-intl';

const Layout = createWithRemoteLoader({
  modules: ['components-admin:Tenant@Authenticate', 'components-admin:Account@useLogout', 'components-core:Icon', 'components-admin:Oidc@appUrl', 'components-core:Global@SetGlobal']
})(
  withLocale(({ remoteModules, baseUrl, children }) => {
    const [Authenticate, useLogout, Icon, appUrl, SetGlobal] = remoteModules;
    const logout = useLogout();
    const { formatMessage } = useIntl();

    return (
      <Authenticate>
        {({ global }) => {
          const { tenantUserInfo, tenant } = global;
          return (
            <SetGlobal globalKey="tenant" value={tenant}>
              <SetGlobal globalKey="userInfo" value={{ tenantUserInfo, tenant }}>
                <SystemLayout
                  logo={{ id: tenant?.logo }}
                  userInfo={tenantUserInfo}
                  background={'linear-gradient(180deg, #E8DCDF, #E1D1E3, #DED7EF, #D5E0F1)'}
                  menu={{
                    base: baseUrl,
                    items: [
                      {
                        path: '/',
                        label: formatMessage({ id: 'TenantMenuDashboard' }),
                        toolbar: true,
                        icon: ({ active }) => (active ? <Icon type="a-home_fill" fontClassName="coach" /> : <Icon type="home_unfill" fontClassName="coach" />)
                      },
                      {
                        path: '/sample',
                        label: formatMessage({ id: 'TenantMenuSample' }),
                        toolbar: true,
                        icon: ({ active }) => (active ? <Icon type="assignment_fill" fontClassName="coach" /> : <Icon type="assignment_unfill" fontClassName="coach" />)
                      },
                      {
                        group: 'tenantSetting',
                        groupLabel: formatMessage({ id: 'TenantMenuSetting' }),
                        label: formatMessage({ id: 'TenantMenuCompany' }),
                        path: '/setting/company',
                        icon: { type: 'gongsi' }
                      },
                      {
                        group: 'tenantSetting',
                        groupLabel: formatMessage({ id: 'TenantMenuSetting' }),
                        label: formatMessage({ id: 'TenantMenuGroup' }),
                        path: '/setting/org',
                        icon: <PartitionOutlined />
                      },
                      {
                        group: 'tenantSetting',
                        groupLabel: formatMessage({ id: 'TenantMenuSetting' }),
                        label: formatMessage({ id: 'TenantMenuUser' }),
                        path: '/setting/user',
                        icon: <UserOutlined />
                      },
                      {
                        group: 'tenantSetting',
                        groupLabel: formatMessage({ id: 'TenantMenuSetting' }),
                        label: formatMessage({ id: 'TenantMenuPermission' }),
                        path: '/setting/permission',
                        icon: <SafetyCertificateOutlined />
                      },
                      {
                        group: 'account',
                        groupLabel: formatMessage({ id: 'TenantMenuAccount' }),
                        label: formatMessage({ id: 'TenantMenuSwitchTenant' }),
                        icon: <UserSwitchOutlined />,
                        onClick: () => {
                          window.location.href = appUrl.page('/login-tenant');
                        }
                      },
                      {
                        group: 'account',
                        groupLabel: formatMessage({ id: 'TenantMenuAccount' }),
                        label: formatMessage({ id: 'TenantMenuLogout' }),
                        icon: <LogoutOutlined />,
                        onClick: logout
                      }
                    ]
                  }}
                >
                  {children || <Outlet />}
                </SystemLayout>
              </SetGlobal>
            </SetGlobal>
          );
        }}
      </Authenticate>
    );
  })
);

export default Layout;
