import { createHash, randomBytes } from "node:crypto";
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  REDSTONE_ADAPTER_TESTNET,
  REFLECTOR_CEX_TESTNET,
  TESTNET_PASSPHRASE,
  USDC_ISSUER_TESTNET,
  USDC_SAC_TESTNET,
  XLM_SAC_TESTNET,
} from "@/adapters/constants";
import { encodeMuxedContractAddress, hexToBytes } from "@/adapters/crypto";
import { getRpcServer } from "@/adapters/stellarRpc";
import { laneInitToScVal, oracleCfgToScVal } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";
import { registerVerifiedVault } from "./relayValidator";
import {
  activateTestnetAccounts,
  getSandboxSponsor,
  prepareTxWithSponsor,
  submitAndConfirmTx,
} from "./serverSponsor";

export interface DeploySandboxInput {
  cfoPqPkHashHex: string;
  cfoPasskeyPkHex: string | null;
  proposerPublicKey: string;
  delegate1PublicKey: string;
  delegate2PublicKey: string;
  auditorPublicKey: string;
  depositorPublicKey?: string;
  cosignerPublicKey?: string;
  vendor1PublicKey: string;
  vendor2PublicKey: string;
}

function assertValidInput(body: DeploySandboxInput): void {
  if (!/^[0-9a-fA-F]{64}$/.test(body.cfoPqPkHashHex || "")) {
    throw new HttpGuardError(400, "Invalid CFO ML-DSA-65 SHA-256 digest");
  }
  if (body.cfoPasskeyPkHex !== null && !/^04[0-9a-fA-F]{128}$/.test(body.cfoPasskeyPkHex || "")) {
    throw new HttpGuardError(400, "Invalid P-256 uncompressed public key");
  }
  const addrs = [
    body.proposerPublicKey,
    body.delegate1PublicKey,
    body.delegate2PublicKey,
    body.auditorPublicKey,
    body.vendor1PublicKey,
    body.vendor2PublicKey,
  ];
  if (body.depositorPublicKey) addrs.push(body.depositorPublicKey);
  if (body.cosignerPublicKey) addrs.push(body.cosignerPublicKey);
  if (addrs.some((a) => !StrKey.isValidEd25519PublicKey(a))) {
    throw new HttpGuardError(400, "Invalid Stellar public key in role configuration");
  }
  if (body.proposerPublicKey === body.auditorPublicKey) {
    throw new HttpGuardError(400, "Proposer and Auditor public keys must be distinct");
  }
  const delegates = new Set([body.delegate1PublicKey, body.delegate2PublicKey]);
  if (delegates.has(body.proposerPublicKey) || delegates.has(body.auditorPublicKey)) {
    throw new HttpGuardError(400, "Operational delegates must be distinct from Proposer and Auditor");
  }
}

async function acquireCircleUsdcForSandbox(sponsor: Keypair): Promise<boolean> {
  // Swaps a small amount of Testnet XLM for Circle Testnet USDC on SDEX so sponsor can fund USDC lanes cleanly.
  const usdc = new Asset("USDC", USDC_ISSUER_TESTNET);
  try {
    const server = getRpcServer();
    const acct = await server.getAccount(sponsor.publicKey());
    const tx = new TransactionBuilder(acct, { fee: "100000", networkPassphrase: TESTNET_PASSPHRASE })
      .addOperation(Operation.changeTrust({ asset: usdc, source: sponsor.publicKey() }))
      .addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: "500",
          destination: sponsor.publicKey(),
          destAsset: usdc,
          destAmount: "15.0000000",
          path: [],
          source: sponsor.publicKey(),
        }),
      )
      .setTimeout(60)
      .build();
    tx.sign(sponsor);
    await submitAndConfirmTx(tx, false);
    return true;
  } catch {
    return false;
  }
}

export async function deployIsolatedSandboxServer(
  body: DeploySandboxInput,
  trustedRpId = "localhost",
): Promise<{ ok: true; vaultId: string; txHash: string; seedTxHashes: string[]; usdcSeeded: boolean }> {
  if (!deployment.factoryId) throw new HttpGuardError(500, "VaultFactory address not configured");
  assertValidInput(body);

  const sponsor = await getSandboxSponsor(2300);
  const accountsToCreate: Array<{ destination: string; startingBalance: string }> = [
    { destination: body.proposerPublicKey, startingBalance: "5" },
    { destination: body.delegate1PublicKey, startingBalance: "5" },
    { destination: body.delegate2PublicKey, startingBalance: "5" },
    { destination: body.vendor1PublicKey, startingBalance: "8" },
    { destination: body.vendor2PublicKey, startingBalance: "8" },
  ];
  if (body.depositorPublicKey) accountsToCreate.push({ destination: body.depositorPublicKey, startingBalance: "150" });
  if (body.cosignerPublicKey) accountsToCreate.push({ destination: body.cosignerPublicKey, startingBalance: "5" });

  await activateTestnetAccounts(accountsToCreate, sponsor);
  const usdcReady = await acquireCircleUsdcForSandbox(sponsor);

  const latestLedgerRes = await prepareTxWithSponsor(new Contract(deployment.factoryId).call("get_vault_count"));
  const expiry = latestLedgerRes.latestLedger + 50_000;
  const ocfg = oracleCfgToScVal({
    reflector: REFLECTOR_CEX_TESTNET,
    redstone: REDSTONE_ADAPTER_TESTNET,
    maxReflectorAgeSecs: 1800,
    maxRedstoneAgeSecs: 3600,
    maxDeviationBps: 200,
    minUsdcMicro: 98_500_000,
    maxUsdcMicro: 101_500_000,
    strictDualOracle: false,
  });

  const x402Merchant = deployment.showcaseLanes?.[2]?.recipients?.[0];
  const lane103Recipients = [body.vendor1PublicKey, body.vendor2PublicKey];
  if (
    x402Merchant &&
    StrKey.isValidEd25519PublicKey(x402Merchant) &&
    !lane103Recipients.includes(x402Merchant)
  ) {
    lane103Recipients.push(x402Merchant);
  }

  const lanes = xdr.ScVal.scvVec([
    laneInitToScVal(
      { laneId: 101, label: "Engineering", delegate: body.delegate1PublicKey, singleTxCapUsdCents: 1000, dailyCapUsdCents: 3000, maxTxPerDay: 5, expiresAtLedger: expiry, autoTrip: true, frozen: false },
      [body.vendor1PublicKey],
    ),
    laneInitToScVal(
      { laneId: 102, label: "Operations", delegate: body.delegate2PublicKey, singleTxCapUsdCents: 2500, dailyCapUsdCents: 15000, maxTxPerDay: 10, expiresAtLedger: expiry, autoTrip: true, frozen: false },
      [body.vendor1PublicKey, body.vendor2PublicKey],
    ),
    laneInitToScVal(
      { laneId: 103, label: "AI Compute", delegate: body.delegate2PublicKey, singleTxCapUsdCents: 5000, dailyCapUsdCents: 25000, maxTxPerDay: 10, expiresAtLedger: expiry, autoTrip: true, frozen: false },
      lane103Recipients,
    ),
  ]);

  const rpIdHash = Uint8Array.from(createHash("sha256").update(trustedRpId).digest());
  const createOp = new Contract(deployment.factoryId).call(
    "create_vault",
    new Address(sponsor.publicKey()).toScVal(),
    xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
    xdr.ScVal.scvBytes(hexToBytes(body.cfoPqPkHashHex)),
    body.cfoPasskeyPkHex ? xdr.ScVal.scvBytes(hexToBytes(body.cfoPasskeyPkHex)) : xdr.ScVal.scvVoid(),
    xdr.ScVal.scvBytes(rpIdHash),
    xdr.ScVal.scvBool(false),
    nativeToScVal(1, { type: "u32" }),
    new Address(body.proposerPublicKey).toScVal(),
    new Address(body.auditorPublicKey).toScVal(),
    new Address(XLM_SAC_TESTNET).toScVal(),
    new Address(USDC_SAC_TESTNET).toScVal(),
    ocfg,
    nativeToScVal(45n, { type: "u64" }),
    nativeToScVal(10_000n, { type: "i128" }),
    lanes,
  );

  const prepDeploy = await prepareTxWithSponsor(createOp);
  const deployed = await submitAndConfirmTx(
    TransactionBuilder.fromXDR(prepDeploy.txXdrBase64, TESTNET_PASSPHRASE) as Transaction,
    true,
  );
  const vaultId = String(deployed.returnValue);
  registerVerifiedVault(vaultId);

  const deposits: Array<[number, string, bigint]> = [
    [101, XLM_SAC_TESTNET, 2_000_000_000n],
    [102, XLM_SAC_TESTNET, 8_000_000_000n],
    [103, XLM_SAC_TESTNET, 2_500_000_000n],
  ];
  if (usdcReady) {
    deposits.push(
      [101, USDC_SAC_TESTNET, 50_000_000n],
      [102, USDC_SAC_TESTNET, 100_000_000n],
    );
  }
  const seedTxHashes: string[] = [];
  for (const [laneId, assetAddr, amount] of deposits) {
    const depOp = new Contract(vaultId).call(
      "deposit_to_lane",
      new Address(sponsor.publicKey()).toScVal(),
      new Address(encodeMuxedContractAddress(vaultId, laneId)).toScVal(),
      new Address(assetAddr).toScVal(),
      nativeToScVal(amount, { type: "i128" }),
    );
    const prepDep = await prepareTxWithSponsor(depOp);
    const depRes = await submitAndConfirmTx(
      TransactionBuilder.fromXDR(prepDep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction,
      true,
    );
    seedTxHashes.push(depRes.hash);
  }
  void authorizeEntry;
  return { ok: true, vaultId, txHash: deployed.hash, seedTxHashes, usdcSeeded: usdcReady };
}
