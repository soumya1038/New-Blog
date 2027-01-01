import { isRegisteredUser, isSellerUser } from './authRequired';

export const HOME_TAB_MATCHES = ['/home', '/news', '/blog', '/article', '/shorts', '/short-blogs'];
export const MARKETPLACE_TAB_MATCHES = [
  '/marketplace',
  '/store',
  '/become-seller',
  '/seller',
  '/checkout',
  '/my-orders',
  '/order',
];
export const MARKET_NAV_PATHS = ['/marketplace', '/my-orders', '/order'];
export const PROFILE_NAV_PATHS = ['/profile'];

export const normalizeNavPath = (pathname) => (pathname || '/').replace(/\/+$/, '') || '/';

export const pathMatches = (pathname, prefixes) =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

export const isMarketNavPath = (pathname) => pathMatches(normalizeNavPath(pathname), MARKET_NAV_PATHS);

export const isProfileNavPath = (pathname) => pathMatches(normalizeNavPath(pathname), PROFILE_NAV_PATHS);

export const buildHomeTabs = () => [
  {
    label: 'Home',
    ariaLabel: 'Open home workspace',
    to: '/home',
    iconKey: 'home',
    matches: HOME_TAB_MATCHES,
  },
  {
    label: 'Market',
    ariaLabel: 'Open marketplace',
    to: '/marketplace',
    iconKey: 'store',
    matches: MARKETPLACE_TAB_MATCHES,
  },
  {
    label: 'Create',
    ariaLabel: 'Create content',
    to: '/create',
    iconKey: 'create',
    matches: ['/create', '/edit', '/drafts'],
    primary: true,
    requiresAuth: true,
    authMessage: 'Login to create and manage your posts.',
  },
  {
    label: 'Chat',
    ariaLabel: 'Open chat',
    to: '/chat',
    iconKey: 'chat',
    matches: ['/chat', '/join-group'],
    requiresAuth: true,
    authMessage: 'Login to open chat.',
  },
  {
    label: 'Profile',
    ariaLabel: 'Open profile',
    to: '/profile',
    iconKey: 'profile',
    matches: ['/profile', '/user', '/notifications', '/admin'],
    requiresAuth: true,
    authMessage: 'Login to access your profile.',
  },
];

export const isSellerStoreContext = (user, pathname = '') => {
  if (!isRegisteredUser(user) || !isSellerUser(user)) return false;
  const normalized = normalizeNavPath(pathname);
  if (pathMatches(normalized, ['/seller'])) return true;
  const username = user?.username ? encodeURIComponent(user.username) : '';
  if (!username) return false;
  return normalized.toLowerCase() === `/store/${username.toLowerCase()}`;
};

export const buildMarketplaceTabs = (user, pathname = '') => {
  const username = user?.username ? encodeURIComponent(user.username) : '';
  const hasSellerAccess = isRegisteredUser(user) && isSellerUser(user);
  const myStorePath = username ? `/store/${username}` : '/seller/dashboard';

  if (hasSellerAccess && isSellerStoreContext(user, pathname)) {
    return [
      {
        label: 'Browse',
        ariaLabel: 'Browse marketplace products',
        to: '/marketplace',
        iconKey: 'store',
        matches: ['/marketplace'],
      },
      {
        label: 'My Store',
        ariaLabel: 'Open seller store',
        to: myStorePath,
        iconKey: 'my-store',
        matches: username ? [`/store/${username}`] : [],
      },
      {
        label: 'Add',
        ariaLabel: 'Add marketplace product',
        to: '/seller/add-product',
        iconKey: 'create',
        matches: ['/seller/add-product', '/seller/edit-product'],
        primary: true,
      },
      {
        label: 'Dashboard',
        ariaLabel: 'Open seller dashboard',
        to: '/seller/dashboard',
        iconKey: 'dashboard',
        matches: ['/seller/dashboard'],
      },
      {
        label: 'Earnings',
        ariaLabel: 'Open seller earnings',
        to: '/seller/earnings',
        iconKey: 'earnings',
        matches: ['/seller/earnings'],
      },
    ];
  }

  if (hasSellerAccess) {
    return [
      {
        label: 'Browse',
        ariaLabel: 'Browse marketplace products',
        to: '/marketplace',
        iconKey: 'store',
        matches: ['/marketplace'],
      },
      {
        label: 'My Store',
        ariaLabel: 'Open seller store',
        to: myStorePath,
        iconKey: 'my-store',
        matches: username ? [`/store/${username}`] : [],
      },
      {
        label: 'Cart',
        ariaLabel: 'Open checkout cart',
        to: '/checkout',
        iconKey: 'cart',
        matches: ['/checkout'],
      },
      {
        label: 'Orders',
        ariaLabel: 'Open my orders',
        to: '/my-orders',
        iconKey: 'orders',
        matches: ['/my-orders', '/order'],
        requiresAuth: true,
        authMessage: 'Login to view your orders.',
      },
      {
        label: 'Profile',
        ariaLabel: 'Open profile',
        to: '/profile',
        iconKey: 'profile',
        matches: ['/profile', '/user', '/notifications'],
        requiresAuth: true,
        authMessage: 'Login to access your profile.',
      },
    ];
  }

  return [
    {
      label: 'Home',
      ariaLabel: 'Open home workspace',
      to: '/home',
      iconKey: 'home',
      matches: ['/home'],
    },
    {
      label: 'Browse',
      ariaLabel: 'Browse marketplace products',
      to: '/marketplace',
      iconKey: 'store',
      matches: ['/marketplace'],
    },
    {
      label: 'Cart',
      ariaLabel: 'Open checkout cart',
      to: '/checkout',
      iconKey: 'cart',
      matches: ['/checkout'],
    },
    {
      label: 'Orders',
      ariaLabel: 'Open my orders',
      to: '/my-orders',
      iconKey: 'orders',
      matches: ['/my-orders', '/order'],
      requiresAuth: true,
      authMessage: 'Login to view your orders.',
    },
    {
      label: 'Profile',
      ariaLabel: 'Open profile',
      to: '/profile',
      iconKey: 'profile',
      matches: ['/profile', '/user', '/notifications'],
      requiresAuth: true,
      authMessage: 'Login to access your profile.',
    },
  ];
};
