import { AsyncLocalStorage } from 'node:async_hooks';

// Only the authenticated workspace interceptor sets this value. Workers,
// public review links and non-Mali installations retain their own scoping.
const brand = new AsyncLocalStorage<string>();

export function inBrand<T>(profileId: string, work: () => T): T {
  return brand.run(profileId, work);
}

export function brandFilter() {
  const profileId = brand.getStore();
  return profileId ? { profileId } : {};
}

export function brandPostFilter() {
  const profileId = brand.getStore();
  return profileId ? { profileId, integration: { profileId } } : {};
}

export function brandConnect() {
  const id = brand.getStore();
  return id ? { profile: { connect: { id } } } : {};
}

export function postRelationFilter() {
  return brand.getStore() ? { post: brandPostFilter() } : {};
}

export function integrationRelationFilter() {
  return brand.getStore() ? { integration: brandFilter() } : {};
}

export function customerBrandFilter() {
  const profileId = brand.getStore();
  return profileId ? { integrations: { some: { profileId, deletedAt: null } } } : {};
}
