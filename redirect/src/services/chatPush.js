import { PushNotifications } from '@capacitor/push-notifications';
import api from './api';
import chatSyncService from './chatSync';
import { getChatDeviceId } from '../utils/chatDevice';
import { isNativeApp } from '../utils/nativeApp';

const base64UrlBytes = value => {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, character => character.charCodeAt(0));
};

export const getChatPushStatus = async () => {
  let subscribed = false;
  try {
    const { data } = await api.get('/chat-push/configuration', { headers: { 'X-Chat-Device-ID': getChatDeviceId() } });
    subscribed = data.subscribed === true;
  } catch (_) { /* The feature may be disabled server-side. */ }
  if (isNativeApp()) {
    const permissions = await PushNotifications.checkPermissions();
    return { supported: true, permission: permissions.receive, subscribed };
  }
  return { supported: Boolean(window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window), permission: globalThis.Notification?.permission || 'default', subscribed };
};

const registerNative = async () => {
  const permission = await PushNotifications.requestPermissions();
  if (permission.receive !== 'granted') throw new Error('Notification permission was not granted');
  return new Promise((resolve, reject) => {
    let settled = false;
    const handles = [];
    const cleanup = () => handles.forEach(handle => handle?.remove?.());
    const timeout = setTimeout(() => { if (!settled) { settled = true; cleanup(); reject(new Error('Push registration timed out')); } }, 15000);
    const finish = callback => value => { if (settled) return; settled = true; clearTimeout(timeout); cleanup(); callback(value); };
    PushNotifications.addListener('registration', finish(async token => {
      try { await api.put('/chat-push/subscription', { deviceId: getChatDeviceId(), provider: 'fcm', token: token.value }); resolve({ provider: 'fcm' }); } catch (error) { reject(error); }
    })).then(handle => handles.push(handle));
    PushNotifications.addListener('registrationError', finish(error => reject(new Error(error?.error || 'Push registration failed')))).then(handle => handles.push(handle));
    PushNotifications.register();
  });
};

const registerWeb = async () => {
  const { data: configuration } = await api.get('/chat-push/configuration');
  if (!configuration.webPushPublicKey) throw new Error('Web Push is not configured on the server');
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notification permission was not granted');
  const registration = await navigator.serviceWorker.register('/service-worker.js');
  const existing = await registration.pushManager.getSubscription();
  const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlBytes(configuration.webPushPublicKey) });
  await api.put('/chat-push/subscription', { deviceId: getChatDeviceId(), provider: 'webpush', subscription: subscription.toJSON() });
  return { provider: 'webpush' };
};

export const enableChatPush = async () => {
  await chatSyncService.registerDevice();
  return isNativeApp() ? registerNative() : registerWeb();
};

export const disableChatPush = async () => {
  if (!isNativeApp() && 'serviceWorker' in navigator) {
    const registration = await navigator.serviceWorker.getRegistration('/service-worker.js');
    const subscription = await registration?.pushManager?.getSubscription();
    await subscription?.unsubscribe();
  }
  await api.delete('/chat-push/subscription', { data: { deviceId: getChatDeviceId() } });
};

export const setChatBadge = async count => {
  try {
    if (count > 0) await navigator.setAppBadge?.(Math.min(99, Number(count) || 0));
    else await navigator.clearAppBadge?.();
  } catch (_) { /* Badging is best-effort and never blocks chat. */ }
};

export const attachNativePushActions = onAction => {
  if (!isNativeApp()) return () => {};
  let handle;
  PushNotifications.addListener('pushNotificationActionPerformed', action => onAction?.({ ...(action.notification?.data || {}), action: action.actionId || 'open' })).then(value => { handle = value; });
  return () => handle?.remove?.();
};
