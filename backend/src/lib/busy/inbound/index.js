// Inbound Purchase integration entrypoint (Stage A, mock-first).
//
// SAFETY:
//   * FLAG OFF by default — build() returns { enabled:false } and constructs
//     nothing that runs. Not wired into server.js boot; importing has no effect.
//   * Mock synthetic connector only; no real vendor API, no credentials, no
//     network, no direct BUSY DB write, no outbound push (BUSY→MES only).
//   * Default connector is the synthetic MockPurchaseApiConnector.

const flags = require('./flags');
const { createPurchaseIngest, createMemoryStore } = require('./purchase-ingest');
const { createDbStore } = require('./store-db');
const createMockPurchaseApi = require('../adapters/mock-purchase-api');
const { selectInboundConnector } = require('../connector');

// Resolver from the master-mapping module: BUSY id → MES dhown_id, else null
// (unmapped → the pipeline routes to MANUAL_REVIEW; never auto-creates a master).
function mappingResolver(mapping) {
  return {
    party: (busyId) => mapping.getByBusyId('VENDOR', busyId),       // a purchase party is a vendor
    item: (busyId) => mapping.getByBusyId('ITEM', busyId),
    warehouse: (busyMc) => mapping.getByBusyId('WAREHOUSE', busyMc),
  };
}

function build(opts = {}) {
  const enabled = flags.isEnabled('inbound_purchase', opts.flags);
  if (!enabled) return { enabled: false };   // OFF by default → inert
  const connector = selectInboundConnector(opts.connectorOpts || {}); // default 'mock'
  const store = opts.pool ? createDbStore(opts.pool) : createMemoryStore();
  const resolver = opts.resolver || (opts.mapping ? mappingResolver(opts.mapping) : {});
  const ingest = createPurchaseIngest({ store, resolver, now: opts.now });
  return { enabled: true, connector, ingest };
}

module.exports = {
  build, flags, mappingResolver,
  createPurchaseIngest, createMemoryStore, createDbStore, createMockPurchaseApi,
};
