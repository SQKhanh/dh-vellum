import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, webcrypto } from "node:crypto";
import { Address, Asset, Contract, Keypair, Operation, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { TESTNET_PASS, TESTNET_RPC, buildApprovalPreimage, encodeMuxed, govActionV5, i128Sc, invokeSorobanOp, sendAndConfirm, sha256, shaHex, signGovMlDsa, structToScVal, toBase64Url, u32Sc, u64Sc } from "./_stellar_cli.mjs";

const [XLM_SAC, USDC_ISSUER] = ["CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"];
const USDC_ASSET = new Asset("USDC", USDC_ISSUER);
const USDC_SAC = USDC_ASSET.contractId(TESTNET_PASS);
const [REFLECTOR_CEX, REDSTONE_ADAPTER, CHAINLINK_PROXY] = ["CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63", "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3", "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"];
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const server = new rpc.Server(TESTNET_RPC);

const normalizeLowS = (sig64) => {
  const s = BigInt("0x" + Buffer.from(sig64.slice(32, 64)).toString("hex"));
  return s <= (P256_N >> 1n) ? Uint8Array.from(sig64) : Uint8Array.from(Buffer.concat([sig64.slice(0, 32), Buffer.from((P256_N - s).toString(16).padStart(64, "0"), "hex")]));
};

function getOrCreateSponsor() {
  const m = existsSync(".env.local") && readFileSync(".env.local", "utf8").match(/^TESTNET_SANDBOX_SECRET=(S[A-Z2-7]{55})$/m);
  if (m) return Keypair.fromSecret(m[1]);
  const kp = Keypair.random();
  writeFileSync(".env.local", `# Auto-generated Testnet-only sandbox sponsor (gitignored)\nTESTNET_SANDBOX_SECRET=${kp.secret()}\n`, "utf8");
  return kp;
}

const makeLane = (id, label, del, single, daily, maxTx, expiry, recips) => structToScVal({
  config: structToScVal({ auto_trip: xdr.ScVal.scvBool(true), daily_cap_usd_cents: i128Sc(daily), delegate: new Address(del).toScVal(), expires_at_ledger: u32Sc(expiry), frozen: xdr.ScVal.scvBool(false), label: xdr.ScVal.scvString(label), lane_id: u64Sc(id), max_tx_per_day: u32Sc(maxTx), single_tx_cap_usd_cents: i128Sc(single) }),
  recipients: xdr.ScVal.scvVec(recips.map((k) => new Address(k.publicKey()).toScVal())),
});
const itemScVal = (laneId, asset, dest, amt) => structToScVal({ amount: i128Sc(amt), asset: new Address(asset).toScVal(), lane_id: u64Sc(laneId), to: new Address(dest).toScVal() });

async function main() {
  const sponsorKp = getOrCreateSponsor();
  const [depositorKp, proposerKp, d1Kp, d2Kp, auditorKp, cosignerKp, v1Kp, v2Kp] = Array.from({ length: 8 }, () => Keypair.random());
  console.log("Funding sponsor & depositor via Friendbot, activating 6 accounts + SDEX USDC...");
  await fetch(`https://friendbot.stellar.org?addr=${sponsorKp.publicKey()}`).catch(() => {});
  if (!(await fetch(`https://friendbot.stellar.org?addr=${depositorKp.publicKey()}`)).ok) throw new Error(`Friendbot failed for ${depositorKp.publicKey()}`);

  const actB = new TransactionBuilder(await server.getAccount(sponsorKp.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASS });
  for (const [kp, bal] of [[proposerKp, "5"], [d1Kp, "5"], [d2Kp, "5"], [cosignerKp, "5"], [v1Kp, "8"], [v2Kp, "8"]]) actB.addOperation(Operation.createAccount({ destination: kp.publicKey(), startingBalance: bal }));
  const actTx = actB.setTimeout(90).build(); actTx.sign(sponsorKp);
  await sendAndConfirm(server, actTx);

  const swapB = new TransactionBuilder(await server.getAccount(depositorKp.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASS });
  for (const k of [depositorKp, v1Kp, v2Kp]) swapB.addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: k.publicKey() }));
  const swapTx = swapB.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "2500", destination: depositorKp.publicKey(), destAsset: USDC_ASSET, destAmount: "100.0000000", path: [], source: depositorKp.publicKey() })).setTimeout(90).build();
  swapTx.sign(depositorKp, v1Kp, v2Kp);
  const swapRes = await sendAndConfirm(server, swapTx);

  const [pqKp, p256Kp] = [ml_dsa65.keygen(randomBytes(32)), await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])];
  const [pqPkHash, p256Raw, rpIdHash] = [sha256(pqKp.publicKey), new Uint8Array(await webcrypto.subtle.exportKey("raw", p256Kp.publicKey)), sha256(Buffer.from("dh-vellum.vercel.app"))];
  const vaultWasm = Uint8Array.from(readFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm"));
  const upVault = await invokeSorobanOp(server, sponsorKp, Operation.uploadContractWasm({ wasm: vaultWasm }));
  const vaultWasmHash = Uint8Array.from(upVault.retval);
  const upFactory = await invokeSorobanOp(server, sponsorKp, Operation.uploadContractWasm({ wasm: Uint8Array.from(readFileSync("contracts/vault-factory/target/wasm32v1-none/release/vault_factory.wasm")) }));
  const deployFactory = await invokeSorobanOp(server, sponsorKp, Operation.createCustomContract({ address: new Address(sponsorKp.publicKey()), wasmHash: Uint8Array.from(upFactory.retval), salt: Uint8Array.from(randomBytes(32)), constructorArgs: [new Address(sponsorKp.publicKey()).toScVal(), xdr.ScVal.scvBytes(vaultWasmHash)] }));
  const factoryId = String(deployFactory.retval);
  console.log("Deployed V5 Factory:", factoryId, "Vault WASM:", vaultWasm.length, "B");

  const expiry = (await server.getLatestLedger()).sequence + 500_000;
  const ocfg = structToScVal({ max_deviation_bps: u32Sc(200), max_redstone_age_secs: u64Sc(3600), max_reflector_age_secs: u64Sc(1800), max_usdc_micro: i128Sc(101_500_000), min_usdc_micro: i128Sc(98_500_000), redstone: new Address(REDSTONE_ADAPTER).toScVal(), reflector: new Address(REFLECTOR_CEX).toScVal(), strict_dual_oracle: xdr.ScVal.scvBool(false) });
  const lanesScVal = xdr.ScVal.scvVec([makeLane(101, "Engineering", d1Kp.publicKey(), 1500, 5000, 5, expiry, [v1Kp]), makeLane(102, "Operations", d2Kp.publicKey(), 2500, 15000, 10, expiry, [v1Kp, v2Kp]), makeLane(103, "AI Compute", d1Kp.publicKey(), 1000, 4000, 8, expiry, [v1Kp])]);
  const initialDeposits = xdr.ScVal.scvVec([[101, XLM_SAC, 3_000_000_000n], [102, XLM_SAC, 22_000_000_000n], [103, XLM_SAC, 2_000_000_000n], [101, USDC_SAC, 250_000_000n], [102, USDC_SAC, 600_000_000n], [103, USDC_SAC, 100_000_000n]].map(([lid, a, amt]) => xdr.ScVal.scvVec([u64Sc(lid), new Address(a).toScVal(), i128Sc(amt)])));

  const deployShowcase = await invokeSorobanOp(server, sponsorKp, new Contract(factoryId).call("create_and_fund_vault", new Address(depositorKp.publicKey()).toScVal(), xdr.ScVal.scvBytes(Uint8Array.from(randomBytes(32))), xdr.ScVal.scvBytes(pqPkHash), xdr.ScVal.scvBytes(p256Raw), xdr.ScVal.scvBytes(rpIdHash), xdr.ScVal.scvBool(true), u32Sc(2), new Address(proposerKp.publicKey()).toScVal(), new Address(auditorKp.publicKey()).toScVal(), new Address(XLM_SAC).toScVal(), new Address(USDC_SAC).toScVal(), ocfg, u64Sc(45), i128Sc(10_000), lanesScVal, initialDeposits), [depositorKp]);
  const showcaseVaultId = String(deployShowcase.retval);
  console.log("Deployed & funded V5 Showcase:", showcaseVaultId, "TX:", deployShowcase.hash);

  const vault = new Contract(showcaseVaultId);
  const govCall = async (nonce, act) => {
    const exp = (await server.getLatestLedger()).sequence + 150;
    return invokeSorobanOp(server, sponsorKp, vault.call("govern", u64Sc(nonce), u32Sc(exp), act, xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)), xdr.ScVal.scvBytes(signGovMlDsa(showcaseVaultId, nonce, exp, act, pqKp.secretKey))));
  };
  const fastPay = (lane, asset, dest, amt, memoJson) => invokeSorobanOp(server, sponsorKp, vault.call("delegate_fast_transfer", u64Sc(lane), new Address(asset).toScVal(), new Address(dest.publicKey()).toScVal(), i128Sc(amt), xdr.ScVal.scvBytes(sha256(Buffer.from(memoJson)))), [d1Kp]);

  const addCosignerRes = await govCall(0, govActionV5.upsertSigner(sha256(new Address(cosignerKp.publicKey()).toScVal().toXDR()), 3, 1, true, cosignerKp.publicKey()));
  const rebRes = await govCall(1, govActionV5.moveBalance(102, 101, USDC_SAC, 100_000_000n));
  const fastXlm = await fastPay(101, XLM_SAC, v1Kp, 400_000_000n, '{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01"}');
  const fastUsdc = await fastPay(101, USDC_SAC, v1Kp, 50_000_000n, '{"amount":"5","asset":"USDC","department":"Engineering","invoiceRef":"ENG-2026-02"}');
  const incRes = await fastPay(103, XLM_SAC, v2Kp, 200_000_000n, '{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01"}');
  const govRes = await govCall(2, govActionV5.setFreeze(103, false));

  const createDisb = (items, ref) => invokeSorobanOp(server, sponsorKp, vault.call("create_disbursement", xdr.ScVal.scvVec(items.map(([l, a, k, amt]) => itemScVal(l, a, k.publicKey(), amt))), xdr.ScVal.scvBytes(sha256(Buffer.from(ref)))), [proposerKp]);
  const disb0 = await createDisb([[102, USDC_SAC, v2Kp, 200_000_000n]], '{"ref":"OPS-2026-09"}');
  const exp0 = (await server.getLatestLedger()).sequence + 150;
  const clientJson = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: toBase64Url(sha256(buildApprovalPreimage(showcaseVaultId, 0, exp0))), origin: "https://dh-vellum.vercel.app" }));
  const authData = Buffer.concat([Buffer.from(rpIdHash), Buffer.from([0x05, 0, 0, 0, 1])]);
  const waSig = normalizeLowS(new Uint8Array(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, p256Kp.privateKey, Buffer.concat([authData, Buffer.from(sha256(clientJson))]))));
  const appWa0 = await invokeSorobanOp(server, sponsorKp, vault.call("approve_disbursement", u64Sc(0), u32Sc(exp0), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("WebAuthn"), xdr.ScVal.scvBytes(p256Raw), xdr.ScVal.scvBytes(authData), xdr.ScVal.scvBytes(clientJson), xdr.ScVal.scvBytes(waSig)])));
  const appAddr0 = await invokeSorobanOp(server, sponsorKp, vault.call("approve_disbursement", u64Sc(0), u32Sc(exp0), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("AddressSigner"), new Address(cosignerKp.publicKey()).toScVal()])), [cosignerKp]);

  const disb1 = await createDisb([[101, XLM_SAC, v1Kp, 400_000_000n], [101, USDC_SAC, v1Kp, 100_000_000n], [102, XLM_SAC, v2Kp, 9_000_000_000n]], '{"batchRef":"PAY-2026-Q4"}');
  const exp1 = (await server.getLatestLedger()).sequence + 150;
  const pqSig1 = Uint8Array.from(ml_dsa65.sign(sha256(buildApprovalPreimage(showcaseVaultId, 1, exp1)), pqKp.secretKey, { context: Buffer.from("vellum:v1") }));
  const appBatch1 = await invokeSorobanOp(server, sponsorKp, vault.call("approve_disbursement", u64Sc(1), u32Sc(exp1), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("MlDsa65"), xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)), xdr.ScVal.scvBytes(pqSig1)])));

  console.log("Waiting 48s for 45s Timelock on Disbursements #0 and #1...");
  await new Promise((r) => setTimeout(r, 48_000));
  const [exec0, exec1] = [await invokeSorobanOp(server, sponsorKp, vault.call("execute_disbursement", u64Sc(0))), await invokeSorobanOp(server, sponsorKp, vault.call("execute_disbursement", u64Sc(1)))];
  const disb2 = await createDisb([[102, XLM_SAC, v1Kp, 9_500_000_000n]], '{"ref":"OPS-2026-10"}');

  writeFileSync("src/config/testnet-deployment.json", JSON.stringify({
    network: "testnet", rpcUrl: TESTNET_RPC, vaultWasmHash: Buffer.from(vaultWasmHash).toString("hex"), vaultWasmBytes: vaultWasm.length,
    factoryId, showcaseVaultId, showcasePqPublicKeyHex: Buffer.from(pqKp.publicKey).toString("hex"),
    xlmSac: XLM_SAC, usdcSac: USDC_SAC, usdcIssuer: USDC_ISSUER, reflectorCex: REFLECTOR_CEX, redstoneAdapter: REDSTONE_ADAPTER, chainlinkProxy: CHAINLINK_PROXY,
    showcaseLanes: [
      { laneId: 101, label: "Engineering", muxedAddress: encodeMuxed(showcaseVaultId, 101), recipients: [v1Kp.publicKey()] },
      { laneId: 102, label: "Operations", muxedAddress: encodeMuxed(showcaseVaultId, 102), recipients: [v1Kp.publicKey(), v2Kp.publicKey()] },
      { laneId: 103, label: "AI Compute", muxedAddress: encodeMuxed(showcaseVaultId, 103), recipients: [v1Kp.publicKey()] },
    ],
    seedTxHashes: {
      swapSdexCircleUsdc: swapRes.hash, uploadVaultWasm: upVault.hash, deployVaultFactory: deployFactory.hash, deployAndFundShowcaseVault: deployShowcase.hash,
      govAddCosigner: addCosignerRes.hash, rebalanceUsdc: rebRes.hash, fastTransfer: fastXlm.hash, fastTransferUsdc: fastUsdc.hash, incidentGuard: incRes.hash, governUnfreeze103: govRes.hash,
      createDisb0: disb0.hash, approveWebAuthn0: appWa0.hash, approveCosigner0: appAddr0.hash, executeDisb0: exec0.hash,
      createPayroll1: disb1.hash, approvePayrollPq1: appBatch1.hash, executePayroll1: exec1.hash, createPending2: disb2.hash,
    },
  }, null, 2), "utf8");
  console.log("Saved V5 src/config/testnet-deployment.json!");
}
main().catch((err) => { console.error("Bootstrap FAILED:", err); process.exit(1); });
