import { randomBytes } from "node:crypto";
import {
  Address,
  Contract,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import {
  REDSTONE_ADAPTER_TESTNET,
  REFLECTOR_CEX_TESTNET,
  TESTNET_PASSPHRASE,
  USDC_SAC_TESTNET,
  XLM_SAC_TESTNET,
} from "@/adapters/constants";
import { encodeMuxedContractAddress, hexToBytes } from "@/adapters/crypto";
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
  cfoPasskeyPkHex?: string;
  proposerPublicKey: string;
  delegate1PublicKey: string;
  delegate2PublicKey: string;
  auditorPublicKey: string;
  depositorPublicKey?: string;
  vendor1PublicKey: string;
  vendor2PublicKey: string;
}

function assertValidInput(body: DeploySandboxInput): void {
  if (!/^[0-9a-fA-F]{64}$/.test(body.cfoPqPkHashHex || "")) {
    throw new HttpGuardError(400, "Invalid cfoPqPkHashHex format");
  }
  if (body.cfoPasskeyPkHex && !/^04[0-9a-fA-F]{128}$/.test(body.cfoPasskeyPkHex)) {
    throw new HttpGuardError(400, "Invalid secp256r1 uncompressed public key");
  }
  const keys = [
    body.proposerPublicKey,
    body.delegate1PublicKey,
    body.delegate2PublicKey,
    body.auditorPublicKey,
    body.vendor1PublicKey,
    body.vendor2PublicKey,
  ];
  if (body.depositorPublicKey) keys.push(body.depositorPublicKey);
  if (!keys.every((k) => typeof k === "string" && StrKey.isValidEd25519PublicKey(k))) {
    throw new HttpGuardError(400, "Invalid Stellar Ed25519 public key in request");
  }
  if (body.proposerPublicKey === body.auditorPublicKey) {
    throw new HttpGuardError(400, "Proposer and Auditor public keys must be distinct");
  }
  const delegates = new Set([body.delegate1PublicKey, body.delegate2PublicKey]);
  if (delegates.has(body.proposerPublicKey) || delegates.has(body.auditorPublicKey)) {
    throw new HttpGuardError(400, "Operational delegates must be distinct from Proposer and Auditor");
  }
}

export async function deployIsolatedSandboxServer(body: DeploySandboxInput): Promise<{
  ok: true;
  vaultId: string;
  txHash: string;
  seedTxHashes: string[];
}> {
  if (!deployment.factoryId) {
    throw new HttpGuardError(500, "VaultFactory address not configured");
  }
  assertValidInput(body);

  const sponsor = await getSandboxSponsor(1800);
  const accountsToCreate: Array<{ destination: string; startingBalance: string }> = [
    { destination: body.proposerPublicKey, startingBalance: "5" },
    { destination: body.delegate1PublicKey, startingBalance: "5" },
    { destination: body.delegate2PublicKey, startingBalance: "5" },
    { destination: body.vendor1PublicKey, startingBalance: "5" },
    { destination: body.vendor2PublicKey, startingBalance: "5" },
  ];
  if (body.depositorPublicKey) {
    accountsToCreate.push({ destination: body.depositorPublicKey, startingBalance: "150" });
  }
  await activateTestnetAccounts(accountsToCreate);

  const latestLedgerRes = await prepareTxWithSponsor(
    new Contract(deployment.factoryId).call("get_vault_count"),
  );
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

  const lanes = xdr.ScVal.scvVec([
    laneInitToScVal(
      {
        laneId: 101,
        label: "AI Compute",
        delegate: body.delegate1PublicKey,
        singleTxCapUsdCents: 1000,
        dailyCapUsdCents: 3000,
        maxTxPerDay: 5,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      [body.vendor1PublicKey],
    ),
    laneInitToScVal(
      {
        laneId: 102,
        label: "Operations",
        delegate: body.delegate2PublicKey,
        singleTxCapUsdCents: 2500,
        dailyCapUsdCents: 15000,
        maxTxPerDay: 10,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      [body.vendor1PublicKey, body.vendor2PublicKey],
    ),
    laneInitToScVal(
      {
        laneId: 103,
        label: "Vendor Pool",
        delegate: body.delegate2PublicKey,
        singleTxCapUsdCents: 5000,
        dailyCapUsdCents: 25000,
        maxTxPerDay: 10,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      [body.vendor2PublicKey],
    ),
  ]);

  const createOp = new Contract(deployment.factoryId).call(
    "create_vault",
    new Address(sponsor.publicKey()).toScVal(),
    xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
    xdr.ScVal.scvBytes(hexToBytes(body.cfoPqPkHashHex)),
    body.cfoPasskeyPkHex
      ? xdr.ScVal.scvBytes(hexToBytes(body.cfoPasskeyPkHex))
      : xdr.ScVal.scvVoid(),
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
  const deployTx = TransactionBuilder.fromXDR(
    prepDeploy.txXdrBase64,
    TESTNET_PASSPHRASE,
  ) as Transaction;
  const deployed = await submitAndConfirmTx(deployTx, true);
  const vaultId = String(deployed.returnValue);
  registerVerifiedVault(vaultId);

  // Seed Lane 101 (200 XLM) and Lane 102 (1,050 XLM > $100 so judges can test ML-DSA-65 > $100 proposals)
  const seedTxHashes: string[] = [];
  for (const [laneId, amount] of [
    [101, 2_000_000_000n],
    [102, 10_500_000_000n],
  ] as const) {
    const wAddr = encodeMuxedContractAddress(vaultId, laneId);
    const depOp = new Contract(vaultId).call(
      "deposit_to_lane",
      new Address(sponsor.publicKey()).toScVal(),
      new Address(wAddr).toScVal(),
      new Address(XLM_SAC_TESTNET).toScVal(),
      nativeToScVal(amount, { type: "i128" }),
    );
    const prepDep = await prepareTxWithSponsor(depOp);
    const depTx = TransactionBuilder.fromXDR(
      prepDep.txXdrBase64,
      TESTNET_PASSPHRASE,
    ) as Transaction;
    const depRes = await submitAndConfirmTx(depTx, true);
    seedTxHashes.push(depRes.hash);
  }

  return { ok: true, vaultId, txHash: deployed.hash, seedTxHashes };
}
