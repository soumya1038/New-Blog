import { expect, it } from 'vitest';
import { buildHomeTabs, buildMarketplaceTabs, isMarketNavPath, isProfileNavPath } from './navTabs';

it('returns exact home, buyer marketplace, and seller marketplace tab sets', () => {
  expect(buildHomeTabs().map((t) => [t.label, t.to])).toEqual([
    ['Home', '/home'],
    ['Market', '/marketplace'],
    ['Create', '/create'],
    ['Chat', '/chat'],
    ['Profile', '/profile'],
  ]);

  expect(buildMarketplaceTabs({ _id: 'b-1', username: 'buyer', isSeller: false }, '/marketplace').map((t) => [t.label, t.to])).toEqual([
    ['Home', '/home'],
    ['Browse', '/marketplace'],
    ['Cart', '/checkout'],
    ['Orders', '/my-orders'],
    ['Profile', '/profile'],
  ]);

  expect(buildMarketplaceTabs({ _id: 's-1', username: 'shop', isSeller: true }, '/marketplace').map((t) => [t.label, t.to])).toEqual([
    ['Browse', '/marketplace'],
    ['My Store', '/store/shop'],
    ['Cart', '/checkout'],
    ['Orders', '/my-orders'],
    ['Profile', '/profile'],
  ]);

  expect(buildMarketplaceTabs({ _id: 's-1', username: 'shop', isSeller: true }, '/store/other').map((t) => [t.label, t.to])).toEqual([
    ['Browse', '/marketplace'],
    ['My Store', '/store/shop'],
    ['Cart', '/checkout'],
    ['Orders', '/my-orders'],
    ['Profile', '/profile'],
  ]);

  expect(buildMarketplaceTabs({ _id: 's-1', username: 'shop', isSeller: true }, '/store/shop').map((t) => [t.label, t.to])).toEqual([
    ['Browse', '/marketplace'],
    ['My Store', '/store/shop'],
    ['Add', '/seller/add-product'],
    ['Dashboard', '/seller/dashboard'],
    ['Earnings', '/seller/earnings'],
  ]);

  expect(buildMarketplaceTabs({ _id: 's-1', username: 'shop', isSeller: true }, '/seller/dashboard').map((t) => [t.label, t.to])).toEqual([
    ['Browse', '/marketplace'],
    ['My Store', '/store/shop'],
    ['Add', '/seller/add-product'],
    ['Dashboard', '/seller/dashboard'],
    ['Earnings', '/seller/earnings'],
  ]);
});

it('identifies marketplace navigation routes for shared HomeNavbar rollout', () => {
  expect(isMarketNavPath('/marketplace')).toBe(true);
  expect(isMarketNavPath('/marketplace/some-product')).toBe(true);
  expect(isMarketNavPath('/my-orders')).toBe(true);
  expect(isMarketNavPath('/order/123')).toBe(true);
  expect(isMarketNavPath('/order/123/success')).toBe(true);
  expect(isMarketNavPath('/home')).toBe(false);
  expect(isMarketNavPath('/news')).toBe(false);
  expect(isMarketNavPath('/about')).toBe(false);
  expect(isProfileNavPath('/profile')).toBe(true);
  expect(isProfileNavPath('/profile/manage')).toBe(true);
  expect(isProfileNavPath('/profile/settings')).toBe(true);
  expect(isProfileNavPath('/user/123')).toBe(false);
});
