import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { randomBytes, webcrypto } from "node:crypto"
import { Address, Asset, Contract, Keypair, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import {
  TESTNET_PASS, TESTNET_RPC, addrSc, boolSc, buildApprovalPreimage, bytesSc, encodeMuxed, fatal,
  govActionV5, i128Sc, invokeSorobanOp, sendAndConfirm, sha256, signGovMlDsa, sleep, strSc, structToScVal,
  symSc, toBase64Url, u32Sc, u64Sc, vecSc,
} from "./_stellar_cli.mjs"

const XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
const USDC_ASSET = new Asset("USDC", USDC_ISSUER), USDC_SAC = USDC_ASSET.contractId(TESTNET_PASS)
const REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
const REDSTONE_ADAPTER = "CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
const CHAINLINK_PROXY = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const server = new rpc.Server(TESTNET_RPC)

function getOrCreateSponsor() {
  const m = existsSync(".env.local") && readFileSync(".env.local", "utf8").match(/^TESTNET_SANDBOX_SECRET=(S[A-Z2-7]{55})$/m)
  if (m) return Keypair.fromSecret(m[1])
  const kp = Keypair.random()
  writeFileSync(".env.local", `# Auto-generated Testnet-only sandbox sponsor (gitignored)\nTESTNET_SANDBOX_SECRET=${kp.secret()}\n`, "utf8")
  return kp
}
function normalizeLowS(sig64) {
  const s = BigInt("0x" + Buffer.from(sig64.slice(32, 64)).toString("hex"))
  if (s <= P256_N >> 1n) return Uint8Array.from(sig64)
  return Uint8Array.from(Buffer.concat([sig64.slice(0, 32), Buffer.from((P256_N - s).toString(16).padStart(64, "0"), "hex")]))
}
const makeLane = (id, label, del, single, daily, maxTx, expiry, recips) => structToScVal({
  config: structToScVal({
    auto_trip: boolSc(true), daily_cap_usd_cents: i128Sc(daily), delegate: addrSc(del), expires_at_ledger: u32Sc(expiry),
    frozen: boolSc(false), label: strSc(label), lane_id: u64Sc(id), max_tx_per_day: u32Sc(maxTx), single_tx_cap_usd_cents: i128Sc(single),
  }),
  recipients: vecSc(recips.map((k) => addrSc(k.publicKey()))),
})
const itemScVal = (l, a, dest, amt) => structToScVal({ amount: i128Sc(amt), asset: addrSc(a), lane_id: u64Sc(l), to: addrSc(dest) })

async function seedShowcaseOperations(ctx) {
  const { sponsorKp, showcaseVaultId, proposerKp, d1Kp, cosignerKp, v1Kp, v2Kp, pqKp, p256Kp, p256Raw, rpIdHash } = ctx
  const vault = new Contract(showcaseVaultId), callV = (fn, signers, ...args) => invokeSorobanOp(server, sponsorKp, vault.call(fn, ...args), signers)
  const govCall = async (nonce, act) => {
    const exp = (await server.getLatestLedger()).sequence + 150
    return callV("govern", [], u64Sc(nonce), u32Sc(exp), act, bytesSc(pqKp.publicKey), bytesSc(signGovMlDsa(showcaseVaultId, nonce, exp, act, pqKp.secretKey)))
  }
  const fastPay = (l, a, k, amt, m) =>
    callV("delegate_fast_transfer", [d1Kp], u64Sc(l), addrSc(a), addrSc(k.publicKey()), i128Sc(amt), bytesSc(sha256(Buffer.from(m))))
  const createDisb = (items, ref) =>
    callV("create_disbursement", [proposerKp], vecSc(items.map(([l, a, k, amt]) => itemScVal(l, a, k.publicKey(), amt))), bytesSc(sha256(Buffer.from(ref))))

  const addCosignerRes = await govCall(0, govActionV5.upsertSigner(sha256(addrSc(cosignerKp.publicKey()).toXDR()), 3, 1, true, cosignerKp.publicKey()))
  const rebRes = await govCall(1, govActionV5.moveBalance(102, 101, USDC_SAC, 100_000_000n))
  const m1 = '{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01"}'
  const fastXlm = await fastPay(101, XLM_SAC, v1Kp, 400_000_000n, m1)
  const fastUsdc = await fastPay(101, USDC_SAC, v1Kp, 50_000_000n, '{"amount":"5","asset":"USDC","department":"Engineering","invoiceRef":"ENG-2026-02"}')
  const incRes = await fastPay(103, XLM_SAC, v2Kp, 200_000_000n, m1), govRes = await govCall(2, govActionV5.setFreeze(103, false))

  const disb0 = await createDisb([[102, USDC_SAC, v2Kp, 200_000_000n]], '{"ref":"OPS-2026-09"}')
  const exp0 = (await server.getLatestLedger()).sequence + 150
  const ch0 = toBase64Url(sha256(buildApprovalPreimage(showcaseVaultId, 0, exp0)))
  const cJson = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: ch0, origin: "https://dh-vellum.vercel.app" }))
  const authData = Buffer.concat([Buffer.from(rpIdHash), Buffer.from([0x05, 0, 0, 0, 1])])
  const waRaw = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, p256Kp.privateKey, Buffer.concat([authData, Buffer.from(sha256(cJson))]))
  const appWa0 = await callV(
    "approve_disbursement", [], u64Sc(0), u32Sc(exp0),
    vecSc([symSc("WebAuthn"), bytesSc(p256Raw), bytesSc(authData), bytesSc(cJson), bytesSc(normalizeLowS(new Uint8Array(waRaw)))]),
  )
  const appAddr0 = await callV("approve_disbursement", [cosignerKp], u64Sc(0), u32Sc(exp0), vecSc([symSc("AddressSigner"), addrSc(cosignerKp.publicKey())]))
  const disb1Items = [
    [101, XLM_SAC, v1Kp, 400_000_000n],
    [101, USDC_SAC, v1Kp, 100_000_000n],
    [102, XLM_SAC, v2Kp, 9_000_000_000n],
  ]
  const disb1 = await createDisb(disb1Items, '{"batchRef":"PAY-2026-Q4"}'), exp1 = (await server.getLatestLedger()).sequence + 150
  const pqSig1 = ml_dsa65.sign(sha256(buildApprovalPreimage(showcaseVaultId, 1, exp1)), pqKp.secretKey, { context: Buffer.from("vellum:v1") })
  const appBatch1 = await callV("approve_disbursement", [], u64Sc(1), u32Sc(exp1), vecSc([symSc("MlDsa65"), bytesSc(pqKp.publicKey), bytesSc(pqSig1)]))

  console.log("Waiting 48s for 45s Timelock on Disbursements #0 and #1...")
  await sleep(48_000)
  const exec0 = await callV("execute_disbursement", [], u64Sc(0)), exec1 = await callV("execute_disbursement", [], u64Sc(1))
  const disb2 = await createDisb([[102, XLM_SAC, v1Kp, 9_500_000_000n]], '{"ref":"OPS-2026-10"}')
  return { addCosignerRes, rebRes, fastXlm, fastUsdc, incRes, govRes, disb0, appWa0, appAddr0, exec0, disb1, appBatch1, exec1, disb2 }
}

async function main() {
  const sponsorKp = getOrCreateSponsor(), [depKp, propKp, d1Kp, d2Kp, audKp, cosKp, v1Kp, v2Kp] = Array.from({ length: 8 }, () => Keypair.random())
  console.log("Funding sponsor & depositor via Friendbot, activating 6 accounts + SDEX USDC...")
  await fetch(`https://friendbot.stellar.org?addr=${sponsorKp.publicKey()}`).catch(() => {})
  if (!(await fetch(`https://friendbot.stellar.org?addr=${depKp.publicKey()}`)).ok) throw new Error(`Friendbot failed for ${depKp.publicKey()}`)

  const actB = new TransactionBuilder(await server.getAccount(sponsorKp.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASS })
  const actRows: [Keypair, string][] = [
    [propKp, "5"],
    [d1Kp, "5"],
    [d2Kp, "5"],
    [cosKp, "5"],
    [v1Kp, "8"],
    [v2Kp, "8"],
  ]
  for (let i = 0; i < actRows.length; i++) {
    actB.addOperation(Operation.createAccount({ destination: actRows[i][0].publicKey(), startingBalance: actRows[i][1] }))
  }
  const actTx = actB.setTimeout(90).build()
  actTx.sign(sponsorKp)
  await sendAndConfirm(server, actTx)

  const swapB = new TransactionBuilder(await server.getAccount(depKp.publicKey()), { fee: "100000", networkPassphrase: TESTNET_PASS })
  for (const k of [depKp, v1Kp, v2Kp]) swapB.addOperation(Operation.changeTrust({ asset: USDC_ASSET, source: k.publicKey() }))
  const swapTx = swapB.addOperation(Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(), sendMax: "2500", destination: depKp.publicKey(),
    destAsset: USDC_ASSET, destAmount: "100.0000000", path: [], source: depKp.publicKey(),
  })).setTimeout(90).build()
  swapTx.sign(depKp, v1Kp, v2Kp)
  const swapRes = await sendAndConfirm(server, swapTx)

  const pqKp = ml_dsa65.keygen(randomBytes(32))
  const p256Kp = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
  const p256Raw = new Uint8Array(await webcrypto.subtle.exportKey("raw", p256Kp.publicKey)), rpIdHash = sha256(Buffer.from("dh-vellum.vercel.app"))
  const vWasm = readFileSync("contracts/vellum-vault/target/wasm32v1-none/release/vellum_vault.wasm")
  const upVault = await invokeSorobanOp(server, sponsorKp, Operation.uploadContractWasm({ wasm: Uint8Array.from(vWasm) }))
  const vWasmHash = Uint8Array.from(upVault.retval)
  const fWasm = readFileSync("contracts/vault-factory/target/wasm32v1-none/release/vault_factory.wasm")
  const upFac = await invokeSorobanOp(server, sponsorKp, Operation.uploadContractWasm({ wasm: Uint8Array.from(fWasm) }))
  const depFac = await invokeSorobanOp(server, sponsorKp, Operation.createCustomContract({
    address: new Address(sponsorKp.publicKey()), wasmHash: Uint8Array.from(upFac.retval),
    salt: Uint8Array.from(randomBytes(32)), constructorArgs: [addrSc(sponsorKp.publicKey()), bytesSc(vWasmHash)],
  }))
  const factoryId = String(depFac.retval)
  console.log("Deployed V5 Factory:", factoryId, "Vault WASM:", vWasm.length, "B")

  const expiry = (await server.getLatestLedger()).sequence + 500_000
  const ocfg = structToScVal({
    max_deviation_bps: u32Sc(200), max_redstone_age_secs: u64Sc(3600), max_reflector_age_secs: u64Sc(1800),
    max_usdc_micro: i128Sc(101_500_000), min_usdc_micro: i128Sc(98_500_000),
    redstone: addrSc(REDSTONE_ADAPTER), reflector: addrSc(REFLECTOR_CEX), strict_dual_oracle: boolSc(false),
  })
  const lanesScVal = vecSc([
    makeLane(101, "Engineering", d1Kp.publicKey(), 1500, 5000, 5, expiry, [v1Kp]),
    makeLane(102, "Operations", d2Kp.publicKey(), 2500, 15000, 10, expiry, [v1Kp, v2Kp]),
    makeLane(103, "AI Compute", d1Kp.publicKey(), 1000, 4000, 8, expiry, [v1Kp]),
  ])
  const seeds = [
    [101, XLM_SAC, 3_000_000_000n],
    [102, XLM_SAC, 22_000_000_000n],
    [103, XLM_SAC, 2_000_000_000n],
    [101, USDC_SAC, 250_000_000n],
    [102, USDC_SAC, 600_000_000n],
    [103, USDC_SAC, 100_000_000n],
  ]
  const depShow = await invokeSorobanOp(server, sponsorKp, new Contract(factoryId).call(
    "create_and_fund_vault", addrSc(depKp.publicKey()), bytesSc(randomBytes(32)), bytesSc(sha256(pqKp.publicKey)),
    bytesSc(p256Raw), bytesSc(rpIdHash), boolSc(true), u32Sc(2), addrSc(propKp.publicKey()), addrSc(audKp.publicKey()),
    addrSc(XLM_SAC), addrSc(USDC_SAC), ocfg, u64Sc(45), i128Sc(10_000), lanesScVal,
    vecSc(seeds.map(([lid, a, amt]) => vecSc([u64Sc(lid), addrSc(a), i128Sc(amt)]))),
  ), [depKp])
  const showcaseVaultId = String(depShow.retval)
  console.log("Deployed & funded V5 Showcase:", showcaseVaultId, "TX:", depShow.hash)

  const txs = await seedShowcaseOperations({
    sponsorKp, showcaseVaultId, proposerKp: propKp, d1Kp, cosignerKp: cosKp, v1Kp, v2Kp, pqKp, p256Kp, p256Raw, rpIdHash,
  })
  const v1Pk = v1Kp.publicKey(), v2Pk = v2Kp.publicKey()
  const manifest = {
    network: "testnet", rpcUrl: TESTNET_RPC, vaultWasmHash: Buffer.from(vWasmHash).toString("hex"), vaultWasmBytes: vWasm.length,
    factoryId, showcaseVaultId, showcasePqPublicKeyHex: Buffer.from(pqKp.publicKey).toString("hex"),
    xlmSac: XLM_SAC, usdcSac: USDC_SAC, usdcIssuer: USDC_ISSUER,
    reflectorCex: REFLECTOR_CEX, redstoneAdapter: REDSTONE_ADAPTER, chainlinkProxy: CHAINLINK_PROXY,
    showcaseLanes: [
      { laneId: 101, label: "Engineering", muxedAddress: encodeMuxed(showcaseVaultId, 101), recipients: [v1Pk] },
      { laneId: 102, label: "Operations", muxedAddress: encodeMuxed(showcaseVaultId, 102), recipients: [v1Pk, v2Pk] },
      { laneId: 103, label: "AI Compute", muxedAddress: encodeMuxed(showcaseVaultId, 103), recipients: [v1Pk] },
    ],
    seedTxHashes: {
      swapSdexCircleUsdc: swapRes.hash, uploadVaultWasm: upVault.hash, deployVaultFactory: depFac.hash,
      deployAndFundShowcaseVault: depShow.hash, govAddCosigner: txs.addCosignerRes.hash, rebalanceUsdc: txs.rebRes.hash,
      fastTransfer: txs.fastXlm.hash, fastTransferUsdc: txs.fastUsdc.hash, incidentGuard: txs.incRes.hash,
      governUnfreeze103: txs.govRes.hash, createDisb0: txs.disb0.hash, approveWebAuthn0: txs.appWa0.hash,
      approveCosigner0: txs.appAddr0.hash, executeDisb0: txs.exec0.hash, createPayroll1: txs.disb1.hash,
      approvePayrollPq1: txs.appBatch1.hash, executePayroll1: txs.exec1.hash, createPending2: txs.disb2.hash,
    },
  }
  writeFileSync("src/config/testnet-deployment.json", JSON.stringify(manifest, null, 2), "utf8")
  console.log("Saved V5 src/config/testnet-deployment.json!")
}
main().catch(fatal)
