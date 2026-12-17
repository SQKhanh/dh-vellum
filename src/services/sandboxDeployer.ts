import { createHash, randomBytes } from "node:crypto";
import {
  Address,
  Asset,
  Contract,
  Operation,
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
  USDC_ISSUER_TESTNET,
  USDC_SAC_TESTNET,
  XLM_SAC_TESTNET,
} from "@/adapters/constants";
import { hexToBytes } from "@/adapters/crypto";
import { getRpcServer } from "@/adapters/stellarRpc";
import { laneInitToScVal, oracleCfgToScVal } from "@/adapters/xdrCodec";
import deployment from "@/config/testnet-deployment.json";
import { HttpGuardError } from "./rateLimiter";
import { registerVerifiedVault } from "./relayValidator";
import {
  assertValidDeployInput,
  type DeploySandboxInput,
  type WizardLaneSpec,
} from "./sandboxDeployValidation";
import {
  fetchAccountBalances,
  getSandboxSponsor,
  prepareTxWithSponsor,
  submitAndConfirmTx,
} from "./serverSponsor";

export { assertValidDeployInput, type DeploySandboxInput, type WizardLaneSpec };

export async function deployIsolatedSandboxServer(
  rawBody: DeploySandboxInput,
  trustedRpId = "localhost",
) {
  if (!deployment.factoryId) {
    throw new HttpGuardError(500, "VaultFactory address not configured");
  }
  const body = assertValidDeployInput(rawBody);
  const sponsor = await getSandboxSponsor(2300);
  const srv = getRpcServer();
  const [, latest, bal] = await Promise.all([
    srv.getAccount(sponsor.publicKey()),
    srv.getLatestLedger(),
    fetchAccountBalances(sponsor.publicKey()),
  ]);
  const accts: Array<[string, string]> = [
    [body.proposerPublicKey, "5"],
    [body.delegate1PublicKey, "5"],
    [body.delegate2PublicKey, "5"],
    [body.vendor1PublicKey, "8"],
    [body.vendor2PublicKey, "8"],
    ...(body.depositorPublicKey ? [[body.depositorPublicKey, "150"] as [string, string]] : []),
    ...(body.cosignerPublicKey ? [[body.cosignerPublicKey, "5"] as [string, string]] : []),
  ];
  const needSwap = bal.usdc < 15;
  const usdcAsset = new Asset("USDC", USDC_ISSUER_TESTNET);

  const submitClassic = async (withUsdcSwap: boolean) => {
    const b = new TransactionBuilder(await srv.getAccount(sponsor.publicKey()), {
      fee: "100000",
      networkPassphrase: TESTNET_PASSPHRASE,
    });
    for (const [destination, startingBalance] of accts) {
      b.addOperation(Operation.createAccount({ destination, startingBalance }));
    }
    if (withUsdcSwap && !bal.hasUsdcTrust) {
      b.addOperation(Operation.changeTrust({ asset: usdcAsset, source: sponsor.publicKey() }));
    }
    if (withUsdcSwap && needSwap) {
      b.addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: "500",
          destination: sponsor.publicKey(),
          destAsset: usdcAsset,
          destAmount: "15.0000000",
          path: [],
          source: sponsor.publicKey(),
        }),
      );
    }
    const tx = b.setTimeout(90).build();
    tx.sign(sponsor);
    await submitAndConfirmTx(tx, false);
  };

  let usdcReady = !needSwap;
  if (needSwap) {
    try {
      await submitClassic(true);
      usdcReady = true;
    } catch {
      await submitClassic(false);
      usdcReady = false;
    }
  } else {
    await submitClassic(false);
  }

  const expiry = latest.sequence + 50_000;
  const x402M = deployment.showcaseLanes?.[2]?.recipients?.[0];
  const l103Recips = [body.vendor1PublicKey, body.vendor2PublicKey];
  if (x402M && StrKey.isValidEd25519PublicKey(x402M) && !l103Recips.includes(x402M)) {
    l103Recips.push(x402M);
  }
  const spec = (idx: number, fbLabel: string, fbSingle: number, fbDaily: number, fbMax: number) => {
    const s = body.laneSpecs?.[idx];
    if (!s) {
      return {
        label: fbLabel,
        singleTxCapUsdCents: fbSingle,
        dailyCapUsdCents: fbDaily,
        maxTxPerDay: fbMax,
      };
    }
    const singleTxCapUsdCents = Math.min(50_000_000, Math.max(100, Math.round(s.singleTxCapUsdCents)));
    const dailyCapUsdCents = Math.min(
      200_000_000,
      Math.max(singleTxCapUsdCents, Math.round(s.dailyCapUsdCents)),
    );
    return {
      label: s.label.replace(/[^a-zA-Z0-9 _-]/g, "").trim().slice(0, 28) || fbLabel,
      singleTxCapUsdCents,
      dailyCapUsdCents,
      maxTxPerDay: Math.min(100, Math.max(1, Math.round(s.maxTxPerDay))),
    };
  };

  const lanes = xdr.ScVal.scvVec([
    laneInitToScVal(
      {
        laneId: 101,
        ...spec(0, "Engineering", 1000, 3000, 5),
        delegate: body.delegate1PublicKey,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      [body.vendor1PublicKey],
    ),
    laneInitToScVal(
      {
        laneId: 102,
        ...spec(1, "Operations", 2500, 15000, 10),
        delegate: body.delegate2PublicKey,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      [body.vendor1PublicKey, body.vendor2PublicKey],
    ),
    laneInitToScVal(
      {
        laneId: 103,
        ...spec(2, "AI Compute", 5000, 25000, 10),
        delegate: body.delegate2PublicKey,
        expiresAtLedger: expiry,
        autoTrip: true,
        frozen: false,
      },
      l103Recips,
    ),
  ]);
  const deposits: Array<[bigint, string, bigint]> = [
    [101n, XLM_SAC_TESTNET, 2_000_000_000n],
    [102n, XLM_SAC_TESTNET, 8_000_000_000n],
    [103n, XLM_SAC_TESTNET, 2_500_000_000n],
    ...(usdcReady
      ? [
          [101n, USDC_SAC_TESTNET, 50_000_000n] as [bigint, string, bigint],
          [102n, USDC_SAC_TESTNET, 100_000_000n] as [bigint, string, bigint],
        ]
      : []),
  ];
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

  const rpHash = Uint8Array.from(createHash("sha256").update(trustedRpId).digest());
  const prep = await prepareTxWithSponsor(
    new Contract(deployment.factoryId).call(
      "create_and_fund_vault",
      new Address(sponsor.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
      xdr.ScVal.scvBytes(hexToBytes(body.cfoPqPkHashHex)),
      body.cfoPasskeyPkHex
        ? xdr.ScVal.scvBytes(hexToBytes(body.cfoPasskeyPkHex))
        : xdr.ScVal.scvVoid(),
      xdr.ScVal.scvBytes(rpHash),
      xdr.ScVal.scvBool(false),
      nativeToScVal(Math.min(3, Math.max(1, Math.round(body.quorumThreshold ?? 1))), { type: "u32" }),
      new Address(body.proposerPublicKey).toScVal(),
      new Address(body.auditorPublicKey).toScVal(),
      new Address(XLM_SAC_TESTNET).toScVal(),
      new Address(USDC_SAC_TESTNET).toScVal(),
      ocfg,
      nativeToScVal(BigInt(Math.min(86_400, Math.max(30, Math.round(body.timelockSecs ?? 45)))), {
        type: "u64",
      }),
      nativeToScVal(
        BigInt(Math.min(10_000_000, Math.max(100, Math.round(body.pqOnlyUsdCents ?? 10_000)))),
        { type: "i128" },
      ),
      lanes,
      xdr.ScVal.scvVec(
        deposits.map(([l, a, amt]) =>
          xdr.ScVal.scvVec([
            nativeToScVal(l, { type: "u64" }),
            new Address(a).toScVal(),
            nativeToScVal(amt, { type: "i128" }),
          ]),
        ),
      ),
    ),
    undefined,
    sponsor,
  );
  const deployed = await submitAndConfirmTx(
    TransactionBuilder.fromXDR(prep.txXdrBase64, TESTNET_PASSPHRASE) as Transaction,
    true,
    sponsor,
  );
  const vaultId = String(deployed.returnValue);
  registerVerifiedVault(vaultId);
  return {
    ok: true as const,
    vaultId,
    txHash: deployed.hash,
    seedTxHashes: [deployed.hash],
    usdcSeeded: usdcReady,
  };
}
