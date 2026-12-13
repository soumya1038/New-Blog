const LOGIN_INTRO_STORAGE_KEY = 'showLoginIntro';
const LOGIN_INTRO_EVENT = 'lekhon:login-intro-requested';

export const requestLoginIntro = () => {
  sessionStorage.setItem(LOGIN_INTRO_STORAGE_KEY, 'true');
  window.dispatchEvent(new Event(LOGIN_INTRO_EVENT));
};

export const cancelLoginIntro = () => {
  sessionStorage.removeItem(LOGIN_INTRO_STORAGE_KEY);
};

export const consumeLoginIntroRequest = () => {
  if (sessionStorage.getItem(LOGIN_INTRO_STORAGE_KEY) !== 'true') return false;
  sessionStorage.removeItem(LOGIN_INTRO_STORAGE_KEY);
  return true;
};
