import type { SubAccountLane, VaultState } from "./types";

export const makeMockLane = (o: Partial<SubAccountLane> = {}): SubAccountLane => ({
  laneId: 101, label: "Engineering",
  muxedAddress: "WBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWAAAAAAAAAAAMWQXS",
  delegate: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  singleTxCapUsdCents: 1000, dailyCapUsdCents: 2500, dailySpentUsdCents: 500, dailyTxCount: 1, maxTxPerDay: 5,
  expiresAtLedger: 9999999, autoTrip: true, frozen: false,
  xlmBalanceStroops: "5000000000", usdcBalanceStroops: "100000000",
  allowedRecipients: ["GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O"],
  ...o,
});

export const makeMockVaultState = (o: Partial<VaultState> = {}): VaultState => ({
  vaultId: "CBRG226YSXKWM4GQTW3AOMHFVQSC6WUDQS5UDZ5K42MDUIO5PXRGWC73",
  isShowcase: true,
  config: {
    cfoPqPkHashHex: "ab".repeat(32), cfoPasskeyPkHex: null, webauthnRpIdHashHex: null, requireWebauthnUv: false,
    quorumThreshold: 1, proposer: "GDQR2CIUGCA7G3VLO3B67ZILC5WWX6JKMUGLTQ3HLFAKI3RTUMTQQKFB",
    auditor: "GBUVJQSK6Q32KYNIFZLQEADUHTQKB3GWBAWMDDJPIKJN2O2OVWWALL3O",
    xlmSac: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    usdcSac: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
    timelockSecs: 45, pqOnlyUsdCents: 10_000, globalFrozen: false,
  },
  oracleCfg: {
    reflector: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
    redstone: "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3",
    maxReflectorAgeSecs: 1800, maxRedstoneAgeSecs: 3600, maxDeviationBps: 200,
    minUsdcMicro: 98_500_000, maxUsdcMicro: 101_500_000, strictDualOracle: false,
  },
  govNonce: 2, lastTtlBumpLedger: 100,
  totalAllocXlmStroops: "5000000000", totalAllocUsdcStroops: "100000000",
  sacXlmStroops: "5000000000", sacUsdcStroops: "100000000",
  unallocatedXlmStroops: "0", unallocatedUsdcStroops: "0",
  cfoSigners: [{ signerHashHex: "ab".repeat(32), kind: "ML-DSA-65", kindCode: 1, weight: 2, active: true, addr: null }],
  lanes: [makeMockLane()], disbursements: [], incidents: [],
  xlmOracle: { asset: "XLM", reflectorMicro: 12_000_000, reflectorTs: 1000, redstoneMicro: 12_000_000, redstoneTs: 1000, spreadBps: 0, conservativeMicro: 12_000_000, mode: "DUAL_OK", errorCode: null },
  usdcOracle: { asset: "USDC", reflectorMicro: 100_000_000, reflectorTs: 1000, redstoneMicro: 100_000_000, redstoneTs: 1000, spreadBps: 0, conservativeMicro: 100_000_000, mode: "DUAL_OK", errorCode: null },
  chainlinkRefs: [], ledger: { sequence: 5000, closeTimeSec: 1_765_000_000, closeTimeMs: "1765000000000", protocolVersion: 30, oldestLedger: 1 },
  ttlEntries: [], recentEvents: [], seedTxHashes: {},
  ...o,
});
