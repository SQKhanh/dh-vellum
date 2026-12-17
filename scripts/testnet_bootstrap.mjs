import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, webcrypto } from "node:crypto";
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  TESTNET_PASS,
  TESTNET_RPC,
  i128Sc,
  invokeSorobanOp,
  sendAndConfirm,
  sha256,
  structToScVal,
  u32Sc,
  u64Sc,
} from "./_stellar_cli.mjs";
import { seedShowcaseOperations, writeDeploymentManifest } from "./testnet_bootstrap_ops.mjs";

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);
const USDC_SAC = USDC_ASSET.contractId(TESTNET_PASS);
const REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
const CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";
const server = new rpc.Server(TESTNET_RPC);

function getOrCreateSponsor() {
  const m =
    existsSync(".env.local") &&
    readFileSync(".env.local", "utf8").match(/^TESTNET_SANDBOX_SECRET=(S[A-Z2-7]{55})$/m);
  if (m) {
    return Keypair.fromSecret(m[1]);
  }
  const kp = Keypair.random();
  writeFileSync(
    ".env.local",
    `# Auto-generated Testnet-only sandbox sponsor (gitignored)\nTESTNET_SANDBOX_SECRET=${kp.secret()}\n`,
    "utf8",
  );
  return kp;
}

const makeLane = (id, label, del, single, daily, maxTx, expiry, recips) =>
  structToScVal({
    config: structToScVal({
      auto_trip: xdr.ScVal.scvBool(true),
      daily_cap_usd_cents: i128Sc(daily),
      delegate: new Address(del).toScVal(),
      expires_at_ledger: u32Sc(expiry),
      frozen: xdr.ScVal.scvBool(false),
      label: xdr.ScVal.scvString(label),
      lane_id: u64Sc(id),
      max_tx_per_day: u32Sc(maxTx),
      single_tx_cap_usd_cents: i128Sc(single),
    }),
    recipients: xdr.ScVal.scvVec(recips.map((k) => new Address(k.publicKey()).toScVal())),
  });

async function main() {
  const sponsorKp = getOrCreateSponsor();
  const [depositorKp, proposerKp, d1Kp, d2Kp, auditorKp, cosignerKp, v1Kp, v2Kp] = Array.from(
    { length: 8 },
    () => Keypair.random(),
  );
  console.log("Funding sponsor & depositor via Friendbot, activating 6 accounts + SDEX USDC...");
  await fetch(`https://friendbot.stellar.org?addr=${sponsorKp.publicKey()}`).catch(() => {});
  const fbDep = await fetch(`https://friendbot.stellar.org?addr=${depositorKp.publicKey()}`);
  if (!fbDep.ok) {
    throw new Error(`Friendbot failed for ${depositorKp.publicKey()}`);
  }

  const actB = new TransactionBuilder(await server.getAccount(sponsorKp.publicKey()), {
    fee: "100000",
    networkPassphrase: TESTNET_PASS,
  });
  const fundedTargets = [
    [proposerKp, "5"],
    [d1Kp, "5"],
    [d2Kp, "5"],
    [cosignerKp, "5"],
    [v1Kp, "8"],
    [v2Kp, "8"],
  ];
  for (const [kp, bal] of fundedTargets) {
    actB.addOperation(Operation.createAccount({ destination: kp.publicKey(), startingBalance: bal }));
  }
  const actTx = actB.setTimeout(90).build();
  actTx.sign(sponsorKp);
  await sendAndConfirm(server, actTx);

  const swapB = new TransactionBuilder(await server.getAccount(depositorKp.publicKey()), {
    fee: "100000",
    networkPassphrase: TESTNET_PASS,
  });
  for (const k of [depositorKp, v1Kp, v2Kp]) {
    swapB.addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: k.publicKey() }));
  }
  const swapTx = swapB
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "2500",
        destination: depositorKp.publicKey(),
        destAsset: USDC_ASSET,
        destAmount: "100.0000000",
        path: [],
        source: depositorKp.publicKey(),
      }),
    )
    .setTimeout(90)
    .build();
  swapTx.sign(depositorKp, v1Kp, v2Kp);
  const swapRes = await sendAndConfirm(server, swapTx);

  const pqKp = ml_dsa65.keygen(randomBytes(32));
  const p256Kp = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pqPkHash = sha256(pqKp.publicKey);
  const p256Raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", p256Kp.publicKey));
  const rpIdHash = sha256(Buffer.from("dh-vellum.vercel.app"));
  const vaultWasm = Uint8Array.from(
    readFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm"),
  );
  const upVault = await invokeSorobanOp(
    server,
    sponsorKp,
    Operation.uploadContractWasm({ wasm: vaultWasm }),
  );
  const vaultWasmHash = Uint8Array.from(upVault.retval);
  const factoryWasm = Uint8Array.from(
    readFileSync("contracts/vault-factory/target/wasm32v1-none/release/vault_factory.wasm"),
  );
  const upFactory = await invokeSorobanOp(
    server,
    sponsorKp,
    Operation.uploadContractWasm({ wasm: factoryWasm }),
  );
  const deployFactory = await invokeSorobanOp(
    server,
    sponsorKp,
    Operation.createCustomContract({
      address: new Address(sponsorKp.publicKey()),
      wasmHash: Uint8Array.from(upFactory.retval),
      salt: Uint8Array.from(randomBytes(32)),
      constructorArgs: [
        new Address(sponsorKp.publicKey()).toScVal(),
        xdr.ScVal.scvBytes(vaultWasmHash),
      ],
    }),
  );
  const factoryId = String(deployFactory.retval);
  console.log("Deployed V5 Factory:", factoryId, "Vault WASM:", vaultWasm.length, "B");

  const expiry = (await server.getLatestLedger()).sequence + 500_000;
  const ocfg = structToScVal({
    max_deviation_bps: u32Sc(200),
    max_redstone_age_secs: u64Sc(3600),
    max_reflector_age_secs: u64Sc(1800),
    max_usdc_micro: i128Sc(101_500_000),
    min_usdc_micro: i128Sc(98_500_000),
    redstone: new Address(REDSTONE_ADAPTER).toScVal(),
    reflector: new Address(REFLECTOR_CEX).toScVal(),
    strict_dual_oracle: xdr.ScVal.scvBool(false),
  });
  const lanesScVal = xdr.ScVal.scvVec([
    makeLane(101, "Engineering", d1Kp.publicKey(), 1500, 5000, 5, expiry, [v1Kp]),
    makeLane(102, "Operations", d2Kp.publicKey(), 2500, 15000, 10, expiry, [v1Kp, v2Kp]),
    makeLane(103, "AI Compute", d1Kp.publicKey(), 1000, 4000, 8, expiry, [v1Kp]),
  ]);
  const depositSeeds = [
    [101, XLM_SAC, 3_000_000_000n],
    [102, XLM_SAC, 22_000_000_000n],
    [103, XLM_SAC, 2_000_000_000n],
    [101, USDC_SAC, 250_000_000n],
    [102, USDC_SAC, 600_000_000n],
    [103, USDC_SAC, 100_000_000n],
  ];
  const initialDeposits = xdr.ScVal.scvVec(
    depositSeeds.map(([lid, a, amt]) => xdr.ScVal.scvVec([u64Sc(lid), new Address(a).toScVal(), i128Sc(amt)])),
  );

  const deployShowcase = await invokeSorobanOp(
    server,
    sponsorKp,
    new Contract(factoryId).call(
      "create_and_fund_vault",
      new Address(depositorKp.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
      xdr.ScVal.scvBytes(pqPkHash),
      xdr.ScVal.scvBytes(p256Raw),
      xdr.ScVal.scvBytes(rpIdHash),
      xdr.ScVal.scvBool(true),
      u32Sc(2),
      new Address(proposerKp.publicKey()).toScVal(),
      new Address(auditorKp.publicKey()).toScVal(),
      new Address(XLM_SAC).toScVal(),
      new Address(USDC_SAC).toScVal(),
      ocfg,
      u64Sc(45),
      i128Sc(10_000),
      lanesScVal,
      initialDeposits,
    ),
    [depositorKp],
  );
  const showcaseVaultId = String(deployShowcase.retval);
  console.log("Deployed & funded V5 Showcase:", showcaseVaultId, "TX:", deployShowcase.hash);

  const txs = await seedShowcaseOperations({
    server,
    sponsorKp,
    showcaseVaultId,
    proposerKp,
    d1Kp,
    cosignerKp,
    v1Kp,
    v2Kp,
    pqKp,
    p256Kp,
    p256Raw,
    rpIdHash,
    XLM_SAC,
    USDC_SAC,
  });

  writeDeploymentManifest({
    vaultWasmHash,
    vaultWasmBytes: vaultWasm.length,
    factoryId,
    showcaseVaultId,
    pqPk: pqKp.publicKey,
    XLM_SAC,
    USDC_SAC,
    USDC_ISSUER,
    REFLECTOR_CEX,
    REDSTONE_ADAPTER,
    CHAINLINK_PROXY,
    v1Pk: v1Kp.publicKey(),
    v2Pk: v2Kp.publicKey(),
    swapRes,
    upVault,
    deployFactory,
    deployShowcase,
    txs,
  });
  console.log("Saved V5 src/config/testnet-deployment.json!");
}

main().catch((err) => {
  console.error("Bootstrap FAILED:", err);
  process.exit(1);
});
