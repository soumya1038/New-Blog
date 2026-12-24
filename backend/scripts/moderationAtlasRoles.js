// Convert the same permission policy used by the storage preflight to Atlas Admin API resources.
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');
const storage = require('../services/moderationStorage');

function hostCollections() {
  const models = path.resolve(__dirname, '../models');
  const protectedNames = new Set(
    [
      ...Object.values(require('../models/catalogFoundation')),
      ...Object.values(require('../models/marketplaceModeration')),
    ].map((model) => model.collection.name)
  );
  for (const name of fs.readdirSync(models)) {
    if (name.endsWith('.js')) require(path.join(models, name));
  }
  return [...new Set(Object.values(mongoose.models).map((m) => m.collection.name))]
    .filter((name) => !protectedNames.has(name))
    .sort();
}

// The deployment account provisions collections and indexes. A runtime
// process must never acquire DDL permissions to repair a missing grant.
const record = ['find', 'insert', 'update'];
const releaseGrants = {
  couponholds: [...record, 'remove'],
  financialevents: record,
  offercampaigns: record,
  offercampaignconsents: record,
  offercampaignsellerrevisions: record,
  offerreconciliations: record,
  offerreviewevents: ['find', 'insert'],
  adPreviewCampaigns: ['find'],
  adPreviewSellers: ['find'],
};

// Explicit opt-in for the development simulator. No verification writes,
// read access to history or ability to mutate analytics and balances.
const simulationGrants = {
  adPreviewCampaigns: record,
  adSimHistory: ['insert'],
  adSimImpressions: ['find'],
  adSimClicks: ['find'],
  adSimLedger: ['find'],
  adSimOrders: ['find'],
};

function hostGrants(db, { developmentSimulation = false } = {}) {
  const grants = developmentSimulation === true ? { ...releaseGrants, ...simulationGrants } : releaseGrants;
  const collections = hostCollections();
  if (!['products', 'users', 'orders', 'notifications'].every((name) => collections.includes(name))) {
    throw new Error('Incomplete application model list.');
  }
  return [
    ...[...new Set([...collections, ...Object.keys(grants)])].map((collection) => ({
      resource: { db, collection },
      actions: grants[collection] ??
          ['find', 'insert', 'update', 'remove', 'createCollection', 'listIndexes', 'createIndex'],
    })),
    { resource: { db, collection: 'counters' }, actions: ['find', 'insert', 'update'] },
    // Database size monitor. No database-wide document or schema writes.
    { resource: { db, collection: '' }, actions: ['listCollections', 'dbStats', 'collStats'] },
  ];
}

function atlasRoles(db, prefix, options) {
  if (!/^[A-Za-z0-9_-]+$/.test(db) || !/^[A-Za-z0-9_-]{1,38}$/.test(prefix))
    throw new Error('Invalid role namespace.');
  return Object.fromEntries(
    ['setup', 'runtime', 'registrar'].map((kind) => {
      const grants = storage.privileges(db, kind);
      if (kind === 'runtime') grants.push(...hostGrants(db, options));
      const byAction = new Map();
      for (const { resource, actions } of grants) {
        for (const action of actions) {
          if (!resource.collection && !['dbStats', 'listCollections', 'collStats'].includes(action))
            throw new Error('Unsafe database-wide grant.');
          const key = action.replace(/[A-Z]/g, (c) => '_' + c).toUpperCase();
          if (!byAction.has(key)) byAction.set(key, []);
          byAction.get(key).push({ ...resource, cluster: false });
        }
      }
      return [
        kind,
        {
          roleName: prefix + '_' + kind,
          inheritedRoles: [],
          actions: [...byAction].map(([action, resources]) => ({ action, resources })),
        },
      ];
    })
  );
}

module.exports = { hostCollections, hostGrants, atlasRoles, releaseGrants };
