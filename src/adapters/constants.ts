export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export const MAINNET_RPC_URL = "https://mainnet.sorobanrpc.com";
export const MAINNET_HORIZON_URL = "https://horizon.stellar.org";
export const MAINNET_PASSPHRASE = "Public Global Stellar Network ; September 2015";

export const rpcConfigFor = (network: "testnet" | "mainnet") =>
  network === "mainnet"
    ? { rpcUrl: MAINNET_RPC_URL, horizonUrl: MAINNET_HORIZON_URL, passphrase: MAINNET_PASSPHRASE }
    : { rpcUrl: TESTNET_RPC_URL, horizonUrl: TESTNET_HORIZON_URL, passphrase: TESTNET_PASSPHRASE };

export const SIM_READONLY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
export const XLM_SAC_TESTNET = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
export const USDC_SAC_TESTNET = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const USDC_ISSUER_TESTNET = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const USDC_ISSUER_MAINNET = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
export const EURC_ISSUER_MAINNET = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
export const usdcIssuerFor = (network: "testnet" | "mainnet") =>
  network === "mainnet" ? USDC_ISSUER_MAINNET : USDC_ISSUER_TESTNET;
export const eurcIssuerFor = (_network: "testnet" | "mainnet") => EURC_ISSUER_MAINNET;

export const REFLECTOR_CEX_TESTNET = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
export const REDSTONE_ADAPTER_TESTNET = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
export const CHAINLINK_PROXY_TESTNET = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";

export const CHAINLINK_FEED_IDS: ReadonlyArray<{ pair: string; dataIdHex: string }> = [
  { pair: "BTC/USD", dataIdHex: "01a0b4d920000332000000000000000000000000000000000000000000000000" },
  { pair: "ETH/USD", dataIdHex: "01d585327c000332000000000000000000000000000000000000000000000000" },
  { pair: "USDC/USD", dataIdHex: "01a80ff216000332000000000000000000000000000000000000000000000000" },
];

export const VELLUM_AUTH_CONTEXT = "vellum:v1";
export const VELLUM_GOV_DOMAIN = "vellum:gov:v1";
export const VELLUM_APPROVE_DOMAIN = "vellum:approve:v1";

export const explorerContractUrl = (contractId: string, network: "testnet" | "mainnet" = "testnet") =>
  `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/contract/${contractId}`;
export const explorerTxUrl = (txHash: string, network: "testnet" | "mainnet" = "testnet") =>
  `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/tx/${txHash}`;
