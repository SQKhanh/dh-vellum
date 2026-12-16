import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes, webcrypto } from "node:crypto";
import {
  Address,
  Asset,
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
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);
const USDC_SAC = USDC_ASSET.contractId(PASS);
const REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3";
const CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";

const P256_ORDER =
  0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_HALF_ORDER = P256_ORDER >> 1n;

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

function toBase64Url(bytes) {
  return Buffer.from(bytes).toString("base64url");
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

function normalizeLowSP256(sig64) {
  const s = BigInt("0x" + Buffer.from(sig64.slice(32, 64)).toString("hex"));
  if (s <= P256_HALF_ORDER) return Uint8Array.from(sig64);
  const lowS = (P256_ORDER - s).toString(16).padStart(64, "0");
  return Uint8Array.from(Buffer.concat([sig64.slice(0, 32), Buffer.from(lowS, "hex")]));
}

async function sendAndConfirm(tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") throw new Error("sendTransaction error: " + JSON.stringify(sent));
  for (let i = 0; i < 40; i++) {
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
  const validUntil = latest.sequence + 120;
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

async function signGovMlDsa(vaultId, nonce, expLedger, actionScVal, pqKp) {
  const netId = sha256(Buffer.from(PASS));
  const pre = Buffer.concat([
    Buffer.from("vellum:gov:v1"),
    Buffer.from(netId),
    new Address(vaultId).toScVal().toXDR(),
    u64Be(nonce),
    u32Be(expLedger),
    actionScVal.toXDR(),
  ]);
  return Uint8Array.from(
    ml_dsa65.sign(sha256(pre), pqKp.secretKey, { context: new TextEncoder().encode("vellum:v1") }),
  );
}

async function main() {
  const sponsorKp = getOrCreateSponsor();
  const depositorKp = Keypair.random();
  const proposerKp = Keypair.random();
  const delegate1Kp = Keypair.random();
  const delegate2Kp = Keypair.random();
  const auditorKp = Keypair.random();
  const cosignerKp = Keypair.random();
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
    [cosignerKp, "5"],
    [vendor1Kp, "8"],
    [vendor2Kp, "8"],
  ]) {
    actBuilder.addOperation(
      Operation.createAccount({ destination: kp.publicKey(), startingBalance: bal }),
    );
  }
  const actTx = actBuilder.setTimeout(90).build();
  actTx.sign(sponsorKp);
  await sendAndConfirm(actTx);

  // Add Circle Testnet USDC trustlines for depositor & vendors + swap Friendbot XLM -> 100 USDC via SDEX!
  const depAcct = await server.getAccount(depositorKp.publicKey());
  const usdcPrepBuilder = new TransactionBuilder(depAcct, { fee: "100000", networkPassphrase: PASS })
    .addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: depositorKp.publicKey() }))
    .addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: vendor1Kp.publicKey() }))
    .addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: vendor2Kp.publicKey() }))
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
    );
  const usdcPrepTx = usdcPrepBuilder.setTimeout(90).build();
  usdcPrepTx.sign(depositorKp, vendor1Kp, vendor2Kp);
  const swapRes = await sendAndConfirm(usdcPrepTx);
  console.log("Activated 6 role/vendor accounts + swapped XLM -> 100 Circle Testnet USDC via SDEX:", swapRes.hash);

  const pqKp = ml_dsa65.keygen(randomBytes(32));
  const pqPkHash = sha256(pqKp.publicKey);
  const p256Kp = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const p256Raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", p256Kp.publicKey));
  const rpIdHash = sha256(Buffer.from("dh-vellum.vercel.app"));

  // 1. Upload VellumVault V4 WASM
  const vaultWasm = Uint8Array.from(
    readFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm"),
  );
  const upVault = await invoke(sponsorKp, Operation.uploadContractWasm({ wasm: vaultWasm }));
  const vaultWasmHash = Uint8Array.from(upVault.retval);
  console.log("Uploaded VellumVault V4 WASM:", Buffer.from(vaultWasmHash).toString("hex"), "TX:", upVault.hash);

  // 2. Upload & deploy VaultFactory V4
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
  console.log("Deployed VaultFactory V4:", factoryId, "TX:", deployFactory.hash);

  // 3. Deploy Showcase VellumVault V4 (Weighted M-of-N quorum=2, strict FIDO2 rpIdHash + UV=true!)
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
      xdr.ScVal.scvBytes(rpIdHash),
      xdr.ScVal.scvBool(true),
      nativeToScVal(2, { type: "u32" }),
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
  console.log("Deployed Showcase VellumVault V4:", showcaseVaultId, "TX:", deployShowcase.hash);

  const vault = new Contract(showcaseVaultId);
  const seedTxHashes = {
    swapSdexCircleUsdc: swapRes.hash,
    uploadVaultWasm: upVault.hash,
    deployVaultFactory: deployFactory.hash,
    deployShowcaseVault: deployShowcase.hash,
  };

  // 3b. Register Hardware Address CFO Co-Signer (w=1) for Weighted M-of-N (gov_nonce = 0)
  const cosignerHash = sha256(new Address(cosignerKp.publicKey()).toScVal().toXDR());
  const addSignerAct = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("UpsertCfoSigner"),
    structToScVal({
      active: xdr.ScVal.scvBool(true),
      addr: new Address(cosignerKp.publicKey()).toScVal(),
      kind: nativeToScVal(3, { type: "u32" }),
      signer_hash: xdr.ScVal.scvBytes(cosignerHash),
      weight: nativeToScVal(1, { type: "u32" }),
    }),
  ]);
  const l0 = await server.getLatestLedger();
  const s0Sig = await signGovMlDsa(showcaseVaultId, 0, l0.sequence + 150, addSignerAct, pqKp);
  const addCosignerRes = await invoke(
    sponsorKp,
    vault.call("govern", nativeToScVal(0n, { type: "u64" }), nativeToScVal(l0.sequence + 150, { type: "u32" }), addSignerAct, xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)), xdr.ScVal.scvBytes(s0Sig)),
  );
  seedTxHashes.govAddCosigner = addCosignerRes.hash;
  console.log("govAddCosigner TX:", addCosignerRes.hash);

  // 4. Deposit both XLM AND Official Circle Testnet USDC into CAP-84 W... Lanes
  for (const [id, asset, amt, key] of [
    [101, XLM_SAC, 3_000_000_000n, "depositLane101"],
    [102, XLM_SAC, 22_000_000_000n, "depositLane102"],
    [103, XLM_SAC, 2_000_000_000n, "depositLane103"],
    [101, USDC_SAC, 250_000_000n, "depositUsdcLane101"],
    [102, USDC_SAC, 600_000_000n, "depositUsdcLane102"],
  ]) {
    const res = await invoke(
      sponsorKp,
      vault.call(
        "deposit_to_lane",
        new Address(depositorKp.publicKey()).toScVal(),
        new Address(encodeMuxed(showcaseVaultId, id)).toScVal(),
        new Address(asset).toScVal(),
        nativeToScVal(amt, { type: "i128" }),
      ),
      [depositorKp],
    );
    seedTxHashes[key] = res.hash;
    console.log(key, "TX:", res.hash);
  }

  // 5. Inter-Lane Treasury Rebalance (gov_nonce = 1): shift 10 Circle USDC from #102 -> #101
  const l1 = await server.getLatestLedger();
  const rebAct = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("RebalanceLanes"),
    nativeToScVal(102n, { type: "u64" }),
    nativeToScVal(101n, { type: "u64" }),
    new Address(USDC_SAC).toScVal(),
    nativeToScVal(100_000_000n, { type: "i128" }),
  ]);
  const rebSig = await signGovMlDsa(showcaseVaultId, 1, l1.sequence + 150, rebAct, pqKp);
  const rebRes = await invoke(
    sponsorKp,
    vault.call(
      "rebalance_lanes",
      nativeToScVal(1n, { type: "u64" }),
      nativeToScVal(l1.sequence + 150, { type: "u32" }),
      nativeToScVal(102n, { type: "u64" }),
      nativeToScVal(101n, { type: "u64" }),
      new Address(USDC_SAC).toScVal(),
      nativeToScVal(100_000_000n, { type: "i128" }),
      xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)),
      xdr.ScVal.scvBytes(rebSig),
    ),
  );
  seedTxHashes.rebalanceUsdc = rebRes.hash;
  console.log("rebalanceUsdc TX:", rebRes.hash);

  // 6. Multi-Asset Combined Daily Cap Fast-Path Spends on Lane 101: 40 XLM + 5 Circle USDC
  const meta1 = sha256(Buffer.from('{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01","memo":"CI Runners","vendor":"Vendor 1"}'));
  const fastXlm = await invoke(
    sponsorKp,
    vault.call("delegate_fast_transfer", nativeToScVal(101n, { type: "u64" }), new Address(XLM_SAC).toScVal(), new Address(vendor1Kp.publicKey()).toScVal(), nativeToScVal(400_000_000n, { type: "i128" }), xdr.ScVal.scvBytes(meta1)),
    [delegate1Kp],
  );
  seedTxHashes.fastTransfer = fastXlm.hash;
  console.log("fastTransfer (XLM) TX:", fastXlm.hash, fastXlm.retval);

  const metaUsdc = sha256(Buffer.from('{"amount":"5","asset":"USDC","department":"Engineering","invoiceRef":"ENG-2026-02","memo":"Cloud API Bill","vendor":"Vendor 1"}'));
  const fastUsdc = await invoke(
    sponsorKp,
    vault.call("delegate_fast_transfer", nativeToScVal(101n, { type: "u64" }), new Address(USDC_SAC).toScVal(), new Address(vendor1Kp.publicKey()).toScVal(), nativeToScVal(50_000_000n, { type: "i128" }), xdr.ScVal.scvBytes(metaUsdc)),
    [delegate1Kp],
  );
  seedTxHashes.fastTransferUsdc = fastUsdc.hash;
  console.log("fastTransferUsdc TX:", fastUsdc.hash, fastUsdc.retval);

  // 7. Auto-Trip Guard (#103) + CFO ML-DSA-65 Unfreeze (gov_nonce = 2)
  const incRes = await invoke(
    sponsorKp,
    vault.call("delegate_fast_transfer", nativeToScVal(103n, { type: "u64" }), new Address(XLM_SAC).toScVal(), new Address(vendor2Kp.publicKey()).toScVal(), nativeToScVal(200_000_000n, { type: "i128" }), xdr.ScVal.scvBytes(meta1)),
    [delegate1Kp],
  );
  seedTxHashes.incidentGuard = incRes.hash;
  console.log("incidentGuard TX:", incRes.hash, incRes.retval);

  const lGov = await server.getLatestLedger();
  const unfreezeAct = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("SetLaneFrozen"),
    nativeToScVal(103n, { type: "u64" }),
    xdr.ScVal.scvBool(false),
  ]);
  const govSig = await signGovMlDsa(showcaseVaultId, 2, lGov.sequence + 150, unfreezeAct, pqKp);
  const govRes = await invoke(
    sponsorKp,
    vault.call("govern", nativeToScVal(2n, { type: "u64" }), nativeToScVal(lGov.sequence + 150, { type: "u32" }), unfreezeAct, xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)), xdr.ScVal.scvBytes(govSig)),
  );
  seedTxHashes.governUnfreeze103 = govRes.hash;
  console.log("governUnfreeze103 TX:", govRes.hash);

  // 8. Weighted M-of-N Proposal #0 (20 Circle USDC <= $100): Strict WebAuthn (w=1) + AddressSigner (w=1) = 2/2!
  const meta2 = sha256(Buffer.from('{"amount":"20","asset":"USDC","department":"Operations","invoiceRef":"OPS-2026-09","memo":"Security Audit Settlement","vendor":"Vendor 2"}'));
  const prop0 = await invoke(
    sponsorKp,
    vault.call("propose_transfer", nativeToScVal(102n, { type: "u64" }), new Address(USDC_SAC).toScVal(), new Address(vendor2Kp.publicKey()).toScVal(), nativeToScVal(200_000_000n, { type: "i128" }), xdr.ScVal.scvBytes(meta2)),
    [proposerKp],
  );
  seedTxHashes.propose0 = prop0.hash;
  console.log("propose0 (20 Circle USDC) TX:", prop0.hash);

  const l2 = await server.getLatestLedger();
  const expL0 = l2.sequence + 150;
  const appDigest = sha256(
    Buffer.concat([Buffer.from("vellum:approve:v1"), Buffer.from(sha256(Buffer.from(PASS))), new Address(showcaseVaultId).toScVal().toXDR(), u64Be(0), u32Be(expL0)]),
  );
  const clientJson = Buffer.from(
    JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(appDigest), origin: "https://dh-vellum.vercel.app" }),
  );
  const authData = Buffer.concat([Buffer.from(rpIdHash), Buffer.from([0x05, 0, 0, 0, 1])]);
  const waMsg = Buffer.concat([authData, Buffer.from(sha256(clientJson))]);
  const rawWaSig = new Uint8Array(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, p256Kp.privateKey, waMsg));
  const waSig = normalizeLowSP256(rawWaSig);
  const appWa0 = await invoke(
    sponsorKp,
    vault.call(
      "approve_proposal",
      nativeToScVal(0n, { type: "u64" }),
      nativeToScVal(expL0, { type: "u32" }),
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("WebAuthn"), xdr.ScVal.scvBytes(p256Raw), xdr.ScVal.scvBytes(authData), xdr.ScVal.scvBytes(clientJson), xdr.ScVal.scvBytes(waSig)]),
    ),
  );
  seedTxHashes.approveWebAuthn0 = appWa0.hash;
  console.log("approveWebAuthn0 (w=1/2) TX:", appWa0.hash, "execAfter:", appWa0.retval);

  const appAddr0 = await invoke(
    sponsorKp,
    vault.call(
      "approve_proposal",
      nativeToScVal(0n, { type: "u64" }),
      nativeToScVal(expL0, { type: "u32" }),
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AddressSigner"), new Address(cosignerKp.publicKey()).toScVal()]),
    ),
    [cosignerKp],
  );
  seedTxHashes.approveCosigner0 = appAddr0.hash;
  console.log("approveCosigner0 (w=2/2 quorum reached!) TX:", appAddr0.hash, "execAfter:", appAddr0.retval);

  // 9. Atomic Batch Payroll #0 (Mixed XLM + Circle USDC across Lane 101 + Lane 102, > $100 -> ML-DSA-65 w=2)
  const batchMeta = sha256(Buffer.from('{"batchRef":"PAY-2026-Q4","items":3}'));
  const makeBatchItem = (laneId, asset, dest, amt) =>
    structToScVal({
      amount: nativeToScVal(amt, { type: "i128" }),
      asset: new Address(asset).toScVal(),
      lane_id: nativeToScVal(BigInt(laneId), { type: "u64" }),
      to: new Address(dest).toScVal(),
    });
  const batchProp = await invoke(
    sponsorKp,
    vault.call(
      "create_batch_proposal",
      xdr.ScVal.scvVec([
        makeBatchItem(101, XLM_SAC, vendor1Kp.publicKey(), 400_000_000n),
        makeBatchItem(101, USDC_SAC, vendor1Kp.publicKey(), 100_000_000n),
        makeBatchItem(102, XLM_SAC, vendor2Kp.publicKey(), 9_000_000_000n),
      ]),
      xdr.ScVal.scvBytes(batchMeta),
    ),
    [proposerKp],
  );
  seedTxHashes.createBatch0 = batchProp.hash;
  console.log("createBatch0 TX:", batchProp.hash, "id:", batchProp.retval);

  const l3 = await server.getLatestLedger();
  const expB0 = l3.sequence + 150;
  const bDigest = sha256(
    Buffer.concat([Buffer.from("vellum:batch_approve:v1"), Buffer.from(sha256(Buffer.from(PASS))), new Address(showcaseVaultId).toScVal().toXDR(), u64Be(0), u32Be(expB0)]),
  );
  const bPqSig = Uint8Array.from(
    ml_dsa65.sign(bDigest, pqKp.secretKey, { context: new TextEncoder().encode("vellum:v1") }),
  );
  const appBatch0 = await invoke(
    sponsorKp,
    vault.call(
      "approve_batch_proposal",
      nativeToScVal(0n, { type: "u64" }),
      nativeToScVal(expB0, { type: "u32" }),
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("MlDsa65"), xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)), xdr.ScVal.scvBytes(bPqSig)]),
    ),
  );
  seedTxHashes.approveBatchPq0 = appBatch0.hash;
  console.log("approveBatchPq0 TX:", appBatch0.hash, "execAfter:", appBatch0.retval);

  console.log("Waiting 48s for 45s Timelock on both Proposal #0 (USDC) and Atomic Batch #0...");
  await new Promise((r) => setTimeout(r, 48_000));

  const exec0 = await invoke(sponsorKp, vault.call("execute_proposal", nativeToScVal(0n, { type: "u64" })));
  seedTxHashes.execute0 = exec0.hash;
  console.log("execute0 (Circle USDC settled) TX:", exec0.hash);

  const execB0 = await invoke(sponsorKp, vault.call("execute_batch_proposal", nativeToScVal(0n, { type: "u64" })));
  seedTxHashes.executeBatch0 = execB0.hash;
  console.log("executeBatch0 (Atomic mixed XLM+USDC payroll settled) TX:", execB0.hash);

  // 10. Pending Proposal #1 (950 XLM -> > $100 requiring ML-DSA-65)
  const meta3 = sha256(Buffer.from('{"amount":"950","asset":"XLM","department":"Operations","invoiceRef":"OPS-2026-10","memo":"Annual GPU Reservation","vendor":"Vendor 1"}'));
  const prop1 = await invoke(
    sponsorKp,
    vault.call("propose_transfer", nativeToScVal(102n, { type: "u64" }), new Address(XLM_SAC).toScVal(), new Address(vendor1Kp.publicKey()).toScVal(), nativeToScVal(9_500_000_000n, { type: "i128" }), xdr.ScVal.scvBytes(meta3)),
    [proposerKp],
  );
  seedTxHashes.proposePending1 = prop1.hash;
  console.log("proposePending1 TX:", prop1.hash);

  const outJson = {
    network: "testnet",
    rpcUrl: RPC_URL,
    vaultWasmHash: Buffer.from(vaultWasmHash).toString("hex"),
    vaultWasmBytes: vaultWasm.length,
    factoryId,
    showcaseVaultId,
    showcasePqPublicKeyHex: Buffer.from(pqKp.publicKey).toString("hex"),
    xlmSac: XLM_SAC,
    usdcSac: USDC_SAC,
    usdcIssuer: USDC_ISSUER,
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
  console.log("Saved V4 src/config/testnet-deployment.json!");
}

main().catch((err) => {
  console.error("Bootstrap FAILED:", err);
  process.exit(1);
});
