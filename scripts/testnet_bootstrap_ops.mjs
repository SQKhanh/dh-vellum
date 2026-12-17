import { webcrypto } from "node:crypto";
import { writeFileSync } from "node:fs";
import { Address, Contract, xdr } from "@stellar/stellar-sdk";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  TESTNET_RPC,
  buildApprovalPreimage,
  encodeMuxed,
  govActionV5,
  i128Sc,
  invokeSorobanOp,
  sha256,
  signGovMlDsa,
  structToScVal,
  toBase64Url,
  u32Sc,
  u64Sc,
} from "./_stellar_cli.mjs";

const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

function normalizeLowS(sig64) {
  const s = BigInt("0x" + Buffer.from(sig64.slice(32, 64)).toString("hex"));
  if (s <= (P256_N >> 1n)) {
    return Uint8Array.from(sig64);
  }
  const lowS = Buffer.from((P256_N - s).toString(16).padStart(64, "0"), "hex");
  return Uint8Array.from(Buffer.concat([sig64.slice(0, 32), lowS]));
}

const itemScVal = (laneId, asset, dest, amt) =>
  structToScVal({
    amount: i128Sc(amt),
    asset: new Address(asset).toScVal(),
    lane_id: u64Sc(laneId),
    to: new Address(dest).toScVal(),
  });

export async function seedShowcaseOperations({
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
}) {
  const vault = new Contract(showcaseVaultId);
  const govCall = async (nonce, act) => {
    const exp = (await server.getLatestLedger()).sequence + 150;
    const sig = signGovMlDsa(showcaseVaultId, nonce, exp, act, pqKp.secretKey);
    return invokeSorobanOp(
      server,
      sponsorKp,
      vault.call(
        "govern",
        u64Sc(nonce),
        u32Sc(exp),
        act,
        xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)),
        xdr.ScVal.scvBytes(sig),
      ),
    );
  };
  const fastPay = (lane, asset, dest, amt, memoJson) =>
    invokeSorobanOp(
      server,
      sponsorKp,
      vault.call(
        "delegate_fast_transfer",
        u64Sc(lane),
        new Address(asset).toScVal(),
        new Address(dest.publicKey()).toScVal(),
        i128Sc(amt),
        xdr.ScVal.scvBytes(sha256(Buffer.from(memoJson))),
      ),
      [d1Kp],
    );

  const cosigHash = sha256(new Address(cosignerKp.publicKey()).toScVal().toXDR());
  const addCosignerRes = await govCall(
    0,
    govActionV5.upsertSigner(cosigHash, 3, 1, true, cosignerKp.publicKey()),
  );
  const rebRes = await govCall(1, govActionV5.moveBalance(102, 101, USDC_SAC, 100_000_000n));
  const fastXlm = await fastPay(
    101,
    XLM_SAC,
    v1Kp,
    400_000_000n,
    '{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01"}',
  );
  const fastUsdc = await fastPay(
    101,
    USDC_SAC,
    v1Kp,
    50_000_000n,
    '{"amount":"5","asset":"USDC","department":"Engineering","invoiceRef":"ENG-2026-02"}',
  );
  const incRes = await fastPay(
    103,
    XLM_SAC,
    v2Kp,
    200_000_000n,
    '{"amount":"40","asset":"XLM","department":"Engineering","invoiceRef":"ENG-2026-01"}',
  );
  const govRes = await govCall(2, govActionV5.setFreeze(103, false));

  const createDisb = (items, ref) =>
    invokeSorobanOp(
      server,
      sponsorKp,
      vault.call(
        "create_disbursement",
        xdr.ScVal.scvVec(items.map(([l, a, k, amt]) => itemScVal(l, a, k.publicKey(), amt))),
        xdr.ScVal.scvBytes(sha256(Buffer.from(ref))),
      ),
      [proposerKp],
    );
  const disb0 = await createDisb([[102, USDC_SAC, v2Kp, 200_000_000n]], '{"ref":"OPS-2026-09"}');
  const exp0 = (await server.getLatestLedger()).sequence + 150;
  const clientJson = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: toBase64Url(sha256(buildApprovalPreimage(showcaseVaultId, 0, exp0))),
      origin: "https://dh-vellum.vercel.app",
    }),
  );
  const authData = Buffer.concat([Buffer.from(rpIdHash), Buffer.from([0x05, 0, 0, 0, 1])]);
  const waRawSig = await webcrypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    p256Kp.privateKey,
    Buffer.concat([authData, Buffer.from(sha256(clientJson))]),
  );
  const waSig = normalizeLowS(new Uint8Array(waRawSig));
  const appWa0 = await invokeSorobanOp(
    server,
    sponsorKp,
    vault.call(
      "approve_disbursement",
      u64Sc(0),
      u32Sc(exp0),
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("WebAuthn"),
        xdr.ScVal.scvBytes(p256Raw),
        xdr.ScVal.scvBytes(authData),
        xdr.ScVal.scvBytes(clientJson),
        xdr.ScVal.scvBytes(waSig),
      ]),
    ),
  );
  const appAddr0 = await invokeSorobanOp(
    server,
    sponsorKp,
    vault.call(
      "approve_disbursement",
      u64Sc(0),
      u32Sc(exp0),
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("AddressSigner"),
        new Address(cosignerKp.publicKey()).toScVal(),
      ]),
    ),
    [cosignerKp],
  );

  const disb1 = await createDisb(
    [
      [101, XLM_SAC, v1Kp, 400_000_000n],
      [101, USDC_SAC, v1Kp, 100_000_000n],
      [102, XLM_SAC, v2Kp, 9_000_000_000n],
    ],
    '{"batchRef":"PAY-2026-Q4"}',
  );
  const exp1 = (await server.getLatestLedger()).sequence + 150;
  const pqSig1 = Uint8Array.from(
    ml_dsa65.sign(sha256(buildApprovalPreimage(showcaseVaultId, 1, exp1)), pqKp.secretKey, {
      context: Buffer.from("vellum:v1"),
    }),
  );
  const appBatch1 = await invokeSorobanOp(
    server,
    sponsorKp,
    vault.call(
      "approve_disbursement",
      u64Sc(1),
      u32Sc(exp1),
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("MlDsa65"),
        xdr.ScVal.scvBytes(Uint8Array.from(pqKp.publicKey)),
        xdr.ScVal.scvBytes(pqSig1),
      ]),
    ),
  );

  console.log("Waiting 48s for 45s Timelock on Disbursements #0 and #1...");
  await new Promise((r) => setTimeout(r, 48_000));
  const exec0 = await invokeSorobanOp(server, sponsorKp, vault.call("execute_disbursement", u64Sc(0)));
  const exec1 = await invokeSorobanOp(server, sponsorKp, vault.call("execute_disbursement", u64Sc(1)));
  const disb2 = await createDisb([[102, XLM_SAC, v1Kp, 9_500_000_000n]], '{"ref":"OPS-2026-10"}');

  return {
    addCosignerRes,
    rebRes,
    fastXlm,
    fastUsdc,
    incRes,
    govRes,
    disb0,
    appWa0,
    appAddr0,
    exec0,
    disb1,
    appBatch1,
    exec1,
    disb2,
  };
}

export function writeDeploymentManifest(p) {
  const manifest = {
    network: "testnet",
    rpcUrl: TESTNET_RPC,
    vaultWasmHash: Buffer.from(p.vaultWasmHash).toString("hex"),
    vaultWasmBytes: p.vaultWasmBytes,
    factoryId: p.factoryId,
    showcaseVaultId: p.showcaseVaultId,
    showcasePqPublicKeyHex: Buffer.from(p.pqPk).toString("hex"),
    xlmSac: p.XLM_SAC,
    usdcSac: p.USDC_SAC,
    usdcIssuer: p.USDC_ISSUER,
    reflectorCex: p.REFLECTOR_CEX,
    redstoneAdapter: p.REDSTONE_ADAPTER,
    chainlinkProxy: p.CHAINLINK_PROXY,
    showcaseLanes: [
      {
        laneId: 101,
        label: "Engineering",
        muxedAddress: encodeMuxed(p.showcaseVaultId, 101),
        recipients: [p.v1Pk],
      },
      {
        laneId: 102,
        label: "Operations",
        muxedAddress: encodeMuxed(p.showcaseVaultId, 102),
        recipients: [p.v1Pk, p.v2Pk],
      },
      {
        laneId: 103,
        label: "AI Compute",
        muxedAddress: encodeMuxed(p.showcaseVaultId, 103),
        recipients: [p.v1Pk],
      },
    ],
    seedTxHashes: {
      swapSdexCircleUsdc: p.swapRes.hash,
      uploadVaultWasm: p.upVault.hash,
      deployVaultFactory: p.deployFactory.hash,
      deployAndFundShowcaseVault: p.deployShowcase.hash,
      govAddCosigner: p.txs.addCosignerRes.hash,
      rebalanceUsdc: p.txs.rebRes.hash,
      fastTransfer: p.txs.fastXlm.hash,
      fastTransferUsdc: p.txs.fastUsdc.hash,
      incidentGuard: p.txs.incRes.hash,
      governUnfreeze103: p.txs.govRes.hash,
      createDisb0: p.txs.disb0.hash,
      approveWebAuthn0: p.txs.appWa0.hash,
      approveCosigner0: p.txs.appAddr0.hash,
      executeDisb0: p.txs.exec0.hash,
      createPayroll1: p.txs.disb1.hash,
      approvePayrollPq1: p.txs.appBatch1.hash,
      executePayroll1: p.txs.exec1.hash,
      createPending2: p.txs.disb2.hash,
    },
  };
  writeFileSync("src/config/testnet-deployment.json", JSON.stringify(manifest, null, 2), "utf8");
}
