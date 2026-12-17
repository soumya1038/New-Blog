import { storeRedirectAfterLogin } from './authRedirects';

export const isRegisteredUser = (user) =>
  Boolean(user && !user.isGuest && user.role !== 'guest');

export const isSellerUser = (user = {}) =>
  Boolean(
    user?.isSeller ||
    user?.role === 'seller' ||
    user?.seller?.approved ||
    user?.seller?.status === 'approved' ||
    user?.sellerStatus === 'approved'
  );

export const getCurrentInternalPath = () => {
  if (typeof window === 'undefined') return '/home';
  return `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;
};

export const requestLoginRequired = ({
  message = 'Login to continue.',
  redirectTo,
} = {}) => {
  if (typeof window === 'undefined') return;

  const safeRedirect = storeRedirectAfterLogin(redirectTo || getCurrentInternalPath());
  window.dispatchEvent(new CustomEvent('lekhon:auth-required', {
    detail: {
      message,
      redirectTo: safeRedirect,
    },
  }));
};
