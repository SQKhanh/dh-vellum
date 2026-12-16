export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const SIM_READONLY_ACCOUNT =
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export const XLM_SAC_TESTNET =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const USDC_SAC_TESTNET =
  "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const USDC_ISSUER_TESTNET =
  "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export const REFLECTOR_CEX_TESTNET =
  "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
export const REDSTONE_ADAPTER_TESTNET =
  "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
export const CHAINLINK_PROXY_TESTNET =
  "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";

export const CHAINLINK_FEED_IDS: ReadonlyArray<{ pair: string; dataIdHex: string }> = [
  {
    pair: "BTC/USD",
    dataIdHex: "01a0b4d920000332000000000000000000000000000000000000000000000000",
  },
  {
    pair: "ETH/USD",
    dataIdHex: "01d585327c000332000000000000000000000000000000000000000000000000",
  },
  {
    pair: "USDC/USD",
    dataIdHex: "01a80ff216000332000000000000000000000000000000000000000000000000",
  },
];

export const VELLUM_AUTH_CONTEXT = "vellum:v1";
export const VELLUM_GOV_DOMAIN = "vellum:gov:v1";
export const VELLUM_APPROVE_DOMAIN = "vellum:approve:v1";
export const VELLUM_BATCH_APPROVE_DOMAIN = "vellum:batch_approve:v1";

export function explorerContractUrl(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}
