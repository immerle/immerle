export interface AdminLink {
  href: string;
  icon: string;
  titleKey: string;
  subtitleKey: string;
  /** When set, hidden unless the instance advertises this. */
  requires?: 'dynamicProviders' | 'runtimeSettings' | 'libraryAdmin' | 'internetRadio' | 'federation';
}

/** Admin management destinations, shared by the admin home grid and the desktop admin sidebar. */
export const ADMIN_LINKS: AdminLink[] = [
  { href: '/admin/users', icon: 'people', titleKey: 'home.admin.link.users.title', subtitleKey: 'home.admin.link.users.subtitle' },
  { href: '/admin/scan', icon: 'refresh-circle', titleKey: 'home.admin.link.library.title', subtitleKey: 'home.admin.link.library.subtitle' },
  {
    href: '/admin/providers',
    icon: 'cube',
    titleKey: 'home.admin.link.providers.title',
    subtitleKey: 'home.admin.link.providers.subtitle',
    requires: 'dynamicProviders',
  },
  {
    href: '/admin/radio',
    icon: 'radio',
    titleKey: 'home.admin.link.radio.title',
    subtitleKey: 'home.admin.link.radio.subtitle',
    requires: 'internetRadio',
  },
  {
    href: '/admin/federation',
    icon: 'git-network',
    titleKey: 'home.admin.link.federation.title',
    subtitleKey: 'home.admin.link.federation.subtitle',
    requires: 'federation',
  },
  {
    href: '/admin/settings',
    icon: 'options',
    titleKey: 'home.admin.link.settings.title',
    subtitleKey: 'home.admin.link.settings.subtitle',
    requires: 'runtimeSettings',
  },
  {
    href: '/admin/logs',
    icon: 'terminal',
    titleKey: 'home.admin.link.logs.title',
    subtitleKey: 'home.admin.link.logs.subtitle',
  },
];
