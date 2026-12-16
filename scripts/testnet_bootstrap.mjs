import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const RPC_URL = "https://soroban-testnet.stellar.org";
const PASS = Networks.TESTNET;
const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
const REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
const CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";

const server = new rpc.Server(RPC_URL);

function structToScVal(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );
}

function encodeMuxed(contractId, laneId) {
  const raw = StrKey.decodeContract(contractId);
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(laneId));
  return StrKey.encodeMuxedContract(Uint8Array.from(Buffer.concat([raw, b])));
}

function sha256(buf) {
  return Uint8Array.from(createHash("sha256").update(buf).digest());
}

function u64Be(v) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v));
  return b;
}

function u32Be(v) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v >>> 0);
  return b;
}

async function sendAndConfirm(tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("sendTransaction error: " + JSON.stringify(sent));
  for (let i = 0; i < 35; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") {
      return { hash: sent.hash, retval: g.returnValue ? scValToNative(g.returnValue) : null };
    }
    if (g.status === "FAILED") throw new Error(`TX ${sent.hash} FAILED`);
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error(`TX ${sent.hash} timeout`);
}

async function invoke(sponsorKp, op, extraAuthSigners = []) {
  const [acct, latest] = await Promise.all([
    server.getAccount(sponsorKp.publicKey()),
    server.getLatestLedger(),
  ]);
  const built = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: PASS })
    .addOperation(op)
    .setTimeout(90)
    .build();
  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error("Sim error: " + sim.error);
  }
  let assembled = rpc.assembleTransaction(built, sim).build();
  const validUntil = latest.sequence + 100;
  if (extraAuthSigners.length > 0 && assembled.operations[0]?.type === "invokeHostFunction") {
    const invokeOp = assembled.operations[0];
    const auths = invokeOp.auth ?? [];
    if (auths.length > 0) {
      const signedAuths = await Promise.all(
        auths.map(async (e) => {
          let cur = e;
          for (const kp of extraAuthSigners) {
            try {
              cur = await authorizeEntry(cur, kp, validUntil, PASS);
            } catch {
              // ignore non-matching entry
            }
          }
          return cur;
        }),
      );
      const env = assembled.toEnvelope();
      const sorobanData =
        env.type === "envelopeTypeTx" && env.value.tx.ext.type === "sorobanData"
          ? env.value.tx.ext.value
          : undefined;
      const cloned = TransactionBuilder.cloneFrom(assembled, { networkPassphrase: PASS, sorobanData });
      cloned.clearOperations();
      cloned.addOperation(
        Operation.invokeHostFunction({
          source: invokeOp.source,
          func: invokeOp.func,
          auth: signedAuths,
        }),
      );
      assembled = cloned.build();
    }
  }
  assembled.sign(sponsorKp);
  return sendAndConfirm(assembled);
}

function getOrCreateSponsor() {
  const envPath = ".env.local";
  if (existsSync(envPath)) {
    const txt = readFileSync(envPath, "utf8");
    const m = txt.match(/^TESTNET_SANDBOX_SECRET=(S[A-Z2-7]{55})$/m);
    if (m) return Keypair.fromSecret(m[1]);
  }
  const kp = Keypair.random();
  writeFileSync(
    envPath,
    `# Auto-generated Testnet-only sandbox sponsor (gitignored)\nTESTNET_SANDBOX_SECRET=${kp.secret()}\n`,
    "utf8",
  );
  return kp;
}

async function fund(pub) {
  const res = await fetch(`https://friendbot.stellar.org?addr=${pub}`);
  if (!res.ok) throw new Error(`Friendbot failed for ${pub}`);
}

async function main() {
  const sponsorKp = getOrCreateSponsor();
  const depositorKp = Keypair.random();
  const proposerKp = Keypair.random();
  const delegate1Kp = Keypair.random();
  const delegate2Kp = Keypair.random();
  const auditorKp = Keypair.random();
  const vendor1Kp = Keypair.random();
  const vendor2Kp = Keypair.random();

  console.log("Funding sponsor & depositor via Friendbot, activating role/vendor accounts...");
  await fund(sponsorKp.publicKey()).catch(() => {});
  await fund(depositorKp.publicKey());
  const spAcct = await server.getAccount(sponsorKp.publicKey());
  const actBuilder = new TransactionBuilder(spAcct, { fee: "100000", networkPassphrase: PASS });
  for (const [kp, bal] of [
    [proposerKp, "5"],
    [delegate1Kp, "5"],
    [delegate2Kp, "5"],
    [vendor1Kp, "5"],
    [vendor2Kp, "5"],
  ]) {
    actBuilder.addOperation(
      Operation.createAccount({ destination: kp.publicKey(), startingBalance: bal }),
    );
  }
  const actTx = actBuilder.setTimeout(90).build();
  actTx.sign(sponsorKp);
  await sendAndConfirm(actTx);
  console.log("Activated 6 Testnet role & vendor accounts cleanly.");

  // Ephemeral PQ + P256 keys for Showcase Vault (discarded after seeding so showcase cannot be tampered)
  const pqKp = ml_dsa65.keygen(randomBytes(32));
  const pqPkHash = sha256(pqKp.publicKey);
  const p256Kp = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const p256Raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", p256Kp.publicKey));

  // 1. Upload VellumVault WASM
  const vaultWasm = Uint8Array.from(
    readFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm"),
  );
  const upVault = await invoke(sponsorKp, Operation.uploadContractWasm({ wasm: vaultWasm }));
  const vaultWasmHash = Uint8Array.from(upVault.retval);
  console.log("Uploaded VellumVault WASM:", Buffer.from(vaultWasmHash).toString("hex"), "TX:", upVault.hash);

  // 2. Upload & deploy VaultFactory
  const factoryWasm = Uint8Array.from(
    readFileSync("contracts/vault-factory/target/wasm32v1-none/release/vault_factory.wasm"),
  );
  const upFactory = await invoke(sponsorKp, Operation.uploadContractWasm({ wasm: factoryWasm }));
  const factoryWasmHash = Uint8Array.from(upFactory.retval);
  const deployFactory = await invoke(
    sponsorKp,
    Operation.createCustomContract({
      address: new Address(sponsorKp.publicKey()),
      wasmHash: factoryWasmHash,
      salt: Uint8Array.from(randomBytes(32)),
      constructorArgs: [
        new Address(sponsorKp.publicKey()).toScVal(),
        xdr.ScVal.scvBytes(vaultWasmHash),
      ],
    }),
  );
  const factoryId = String(deployFactory.retval);
  console.log("Deployed VaultFactory:", factoryId, "TX:", deployFactory.hash);

  // 3. Deploy Reference Showcase Vault via VaultFactory
  const latest = await server.getLatestLedger();
  const expiry = latest.sequence + 500_000;
  const ocfg = structToScVal({
    reflector: new Address(REFLECTOR_CEX).toScVal(),
    redstone: new Address(REDSTONE_ADAPTER).toScVal(),
    max_reflector_age_secs: nativeToScVal(1800n, { type: "u64" }),
    max_redstone_age_secs: nativeToScVal(3600n, { type: "u64" }),
    max_deviation_bps: nativeToScVal(200, { type: "u32" }),
    min_usdc_micro: nativeToScVal(98_500_000n, { type: "i128" }),
    max_usdc_micro: nativeToScVal(101_500_000n, { type: "i128" }),
    strict_dual_oracle: xdr.ScVal.scvBool(false),
  });

  const makeLane = (id, label, delegateKp, singleCents, dailyCents, maxTx, recipients) =>
    structToScVal({
      config: structToScVal({
        lane_id: nativeToScVal(BigInt(id), { type: "u64" }),
        label: xdr.ScVal.scvString(label),
        delegate: new Address(delegateKp.publicKey()).toScVal(),
        single_tx_cap_usd_cents: nativeToScVal(BigInt(singleCents), { type: "i128" }),
        daily_cap_usd_cents: nativeToScVal(BigInt(dailyCents), { type: "i128" }),
        max_tx_per_day: nativeToScVal(maxTx, { type: "u32" }),
        expires_at_ledger: nativeToScVal(expiry, { type: "u32" }),
        auto_trip: xdr.ScVal.scvBool(true),
        frozen: xdr.ScVal.scvBool(false),
      }),
      recipients: xdr.ScVal.scvVec(recipients.map((k) => new Address(k.publicKey()).toScVal())),
    });

  const lanesScVal = xdr.ScVal.scvVec([
    makeLane(101, "Engineering", delegate1Kp, 1500, 5000, 5, [vendor1Kp]),
    makeLane(102, "Operations", delegate2Kp, 2500, 15000, 10, [vendor1Kp, vendor2Kp]),
    makeLane(103, "AI Compute", delegate1Kp, 1000, 4000, 8, [vendor1Kp]),
  ]);

  const deployShowcase = await invoke(
    sponsorKp,
    new Contract(factoryId).call(
      "create_vault",
      new Address(sponsorKp.publicKey()).toScVal(),
      xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))),
      xdr.ScVal.scvBytes(pqPkHash),
      xdr.ScVal.scvBytes(p256Raw),
      new Address(proposerKp.publicKey()).toScVal(),
      new Address(auditorKp.publicKey()).toScVal(),
      new Address(XLM_SAC).toScVal(),
      new Address(USDC_SAC).toScVal(),
      ocfg,
      nativeToScVal(45n, { type: "u64" }),
      nativeToScVal(10_000n, { type: "i128" }),
      lanesScVal,
    ),
  );
  const showcaseVaultId = String(deployShowcase.retval);
  console.log("Deployed Showcase VellumVault:", showcaseVaultId, "TX:", deployShowcase.hash);

  const vault = new Contract(showcaseVaultId);
  const seedTxHashes = {
    uploadVaultWasm: upVault.hash,
    deployVaultFactory: deployFactory.hash,
    deployShowcaseVault: deployShowcase.hash,
  };

  // 4. Deposit into 3 CAP-84 W... Lanes
  for (const [id, amt, key] of [
    [101, 3_000_000_000n, "depositLane101"],
    [102, 15_000_000_000n, "depositLane102"],
    [103, 2_000_000_000n, "depositLane103"],
  ]) {
    const res = await invoke(
      sponsorKp,
      vault.call(
        "deposit_to_lane",
        new Address(depositorKp.publicKey()).toScVal(),
        new Address(encodeMuxed(showcaseVaultId, id)).toScVal(),
        new Address(XLM_SAC).toScVal(),
        nativeToScVal(amt, { type: "i128" }),
      ),
      [depositorKp],
    );
    seedTxHashes[key] = res.hash;
    console.log(key, "TX:", res.hash);
  }

  // 5. Fast-Path Spend from Lane 101 (40 XLM)
  const meta1 = sha256(Buffer.from('{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01","memo":"CI Runners","vendor":"Vendor 1"}'));
  const fastRes = await invoke(
    sponsorKp,
    vault.call(
      "delegate_fast_transfer",
      nativeToScVal(101n, { type: "u64" }),
      new Address(XLM_SAC).toScVal(),
      new Address(vendor1Kp.publicKey()).toScVal(),
      nativeToScVal(400_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(meta1),
    ),
    [delegate1Kp],
  );
  seedTxHashes.fastTransfer = fastRes.hash;
  console.log("fastTransfer TX:", fastRes.hash, fastRes.retval);

  // 6. Locked Auto-Trip Policy Guard ([H-2]) on Lane 103 -> CFO ML-DSA-65 SetLaneFrozen(103, false) restores Lane 103!
  const incRes = await invoke(
    sponsorKp,
    vault.call(
      "delegate_fast_transfer",
      nativeToScVal(103n, { type: "u64" }),
      new Address(XLM_SAC).toScVal(),
      new Address(vendor2Kp.publicKey()).toScVal(),
      nativeToScVal(200_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(meta1),
    ),
    [delegate1Kp],
  );
  seedTxHashes.incidentGuard = incRes.hash;
  console.log("incidentGuard TX:", incRes.hash, incRes.retval);

  const lGov = await server.getLatestLedger();
  const govExp = lGov.sequence + 150;
  const govAct = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("SetLaneFrozen"),
    nativeToScVal(103n, { type: "u64" }),
    xdr.ScVal.scvBool(false),
  ]);
  const netIdGov = sha256(Buffer.from(PASS));
  const govPre = Buffer.concat([
    Buffer.from("vellum:gov:v1"),
    Buffer.from(netIdGov),
    new Address(showcaseVaultId).toScVal().toXDR(),
    u64Be(0),
    u32Be(govExp),
    govAct.toXDR(),
  ]);
  const govSig = Uint8Array.from(
    ml_dsa65.sign(sha256(govPre), pqKp.secretKey, { context: new TextEncoder().encode("vellum:v1") }),
  );
  const govRes = await invoke(
    sponsorKp,
    vault.call(
      "govern",
      nativeToScVal(0n, { type: "u64" }),
      nativeToScVal(govExp, { type: "u32" }),
      govAct,
      xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)),
      xdr.ScVal.scvBytes(govSig),
    ),
  );
  seedTxHashes.governUnfreeze103 = govRes.hash;
  console.log("governUnfreeze103 TX:", govRes.hash);

  // 7. Proposal #0 -> CFO ML-DSA-65 Approval -> Wait 48s Timelock -> Execute!
  const meta2 = sha256(Buffer.from('{"amount":"150","asset":"XLM","department":"Operations","invoiceRef":"OPS-2026-09","memo":"Cloud Infra Q4","vendor":"Vendor 2"}'));
  const prop0 = await invoke(
    sponsorKp,
    vault.call(
      "propose_transfer",
      nativeToScVal(102n, { type: "u64" }),
      new Address(XLM_SAC).toScVal(),
      new Address(vendor2Kp.publicKey()).toScVal(),
      nativeToScVal(1_500_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(meta2),
    ),
    [proposerKp],
  );
  seedTxHashes.propose0 = prop0.hash;
  console.log("propose0 TX:", prop0.hash, "id:", prop0.retval);

  const l2 = await server.getLatestLedger();
  const expLedger = l2.sequence + 150;
  const netId = sha256(Buffer.from(PASS));
  const appPre = Buffer.concat([
    Buffer.from("vellum:approve:v1"),
    Buffer.from(netId),
    new Address(showcaseVaultId).toScVal().toXDR(),
    u64Be(0),
    u32Be(expLedger),
  ]);
  const appDigest = sha256(appPre);
  const pqSig = Uint8Array.from(
    ml_dsa65.sign(appDigest, pqKp.secretKey, { context: new TextEncoder().encode("vellum:v1") }),
  );
  const app0 = await invoke(
    sponsorKp,
    vault.call(
      "approve_proposal",
      nativeToScVal(0n, { type: "u64" }),
      nativeToScVal(expLedger, { type: "u32" }),
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("MlDsa65"),
        xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)),
        xdr.ScVal.scvBytes(pqSig),
      ]),
    ),
  );
  seedTxHashes.approvePq0 = app0.hash;
  console.log("approvePq0 TX:", app0.hash, "execAfter:", app0.retval);

  console.log("Waiting 48s for 45s Timelock to expire...");
  await new Promise((r) => setTimeout(r, 48_000));
  const exec0 = await invoke(
    sponsorKp,
    vault.call("execute_proposal", nativeToScVal(0n, { type: "u64" })),
  );
  seedTxHashes.execute0 = exec0.hash;
  console.log("execute0 TX:", exec0.hash);

  // 8. Proposal #1 left Pending for Queue inspection (950 XLM -> >$100 ML-DSA-65 required, <= 1350 XLM remaining balance)
  const meta3 = sha256(Buffer.from('{"amount":"950","asset":"XLM","department":"Operations","invoiceRef":"OPS-2026-10","memo":"Annual GPU Reservation","vendor":"Vendor 1"}'));
  const prop1 = await invoke(
    sponsorKp,
    vault.call(
      "propose_transfer",
      nativeToScVal(102n, { type: "u64" }),
      new Address(XLM_SAC).toScVal(),
      new Address(vendor1Kp.publicKey()).toScVal(),
      nativeToScVal(9_500_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(meta3),
    ),
    [proposerKp],
  );
  seedTxHashes.proposePending1 = prop1.hash;
  console.log("proposePending1 TX:", prop1.hash);

  const outJson = {
    network: "testnet",
    rpcUrl: RPC_URL,
    vaultWasmHash: Buffer.from(vaultWasmHash).toString("hex"),
    factoryId,
    showcaseVaultId,
    xlmSac: XLM_SAC,
    usdcSac: USDC_SAC,
    reflectorCex: REFLECTOR_CEX,
    redstoneAdapter: REDSTONE_ADAPTER,
    chainlinkProxy: CHAINLINK_PROXY,
    showcaseLanes: [
      { laneId: 101, label: "Engineering", muxedAddress: encodeMuxed(showcaseVaultId, 101), recipients: [vendor1Kp.publicKey()] },
      { laneId: 102, label: "Operations", muxedAddress: encodeMuxed(showcaseVaultId, 102), recipients: [vendor1Kp.publicKey(), vendor2Kp.publicKey()] },
      { laneId: 103, label: "AI Compute", muxedAddress: encodeMuxed(showcaseVaultId, 103), recipients: [vendor1Kp.publicKey()] },
    ],
    seedTxHashes,
  };
  writeFileSync("src/config/testnet-deployment.json", JSON.stringify(outJson, null, 2), "utf8");
  console.log("Saved src/config/testnet-deployment.json!");
}

main().catch((err) => {
  console.error("Bootstrap FAILED:", err);
  process.exit(1);
});
