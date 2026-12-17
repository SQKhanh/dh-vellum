import { createHash } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  Address,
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

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const TESTNET_PASS = Networks.TESTNET;
export const MAINNET_PASS = Networks.PUBLIC;
export const VELLUM_CONTEXT = new TextEncoder().encode("vellum:v1");
export const VELLUM_GOV_DOMAIN = "vellum:gov:v1";
export const VELLUM_APPROVE_DOMAIN = "vellum:approve:v1";

export const sha256 = (buf) => Uint8Array.from(createHash("sha256").update(buf).digest());
export const shaHex = (buf) => Buffer.from(sha256(buf)).toString("hex");
export const u64Sc = (v) => nativeToScVal(BigInt(v), { type: "u64" });
export const u32Sc = (v) => nativeToScVal(v >>> 0, { type: "u32" });
export const i128Sc = (v) => nativeToScVal(BigInt(v), { type: "i128" });

function intBe(bytes, val) {
  const b = Buffer.alloc(bytes);
  if (bytes === 8) {
    b.writeBigUInt64BE(BigInt(val));
  } else {
    b.writeUInt32BE(val >>> 0);
  }
  return b;
}

export const u64Be = (v) => intBe(8, v);
export const u32Be = (v) => intBe(4, v);
export const toBase64Url = (bytes) => Buffer.from(bytes).toString("base64url");

export const structToScVal = (fields) =>
  xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );

export const encodeMuxed = (contractId, laneId) =>
  StrKey.encodeMuxedContract(
    Uint8Array.from(Buffer.concat([StrKey.decodeContract(contractId), u64Be(laneId)])),
  );

export function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) {
      continue;
    }
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

export const parsePosU32 = (raw, flag) => {
  if (!raw || !/^\d+$/.test(String(raw)) || Number(raw) < 1 || Number(raw) > 0xffff_ffff) {
    throw new Error(`Invalid ${flag}: "${raw ?? ""}"`);
  }
  return Number(raw);
};

export const govActionV5 = {
  setFreeze: (laneId, frozen) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("SetScalarPolicy"),
      u32Sc(1),
      u64Sc(laneId),
      i128Sc(0),
      xdr.ScVal.scvBool(frozen),
    ]),
  moveBalance: (fromLane, toLane, asset, amount) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("MoveLaneBalance"),
      u64Sc(fromLane),
      u64Sc(toLane),
      new Address(asset).toScVal(),
      i128Sc(amount),
    ]),
  upsertSigner: (signerHash, kind, weight, active, addr) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("UpsertCfoSigner"),
      structToScVal({
        active: xdr.ScVal.scvBool(active),
        addr: addr ? new Address(addr).toScVal() : xdr.ScVal.scvVoid(),
        kind: u32Sc(kind),
        signer_hash: xdr.ScVal.scvBytes(signerHash),
        weight: u32Sc(weight),
      }),
    ]),
};

export const buildGovDigest = (vaultId, nonce, expLedger, actionScVal, pass = TESTNET_PASS) =>
  sha256(
    Buffer.concat([
      Buffer.from(VELLUM_GOV_DOMAIN),
      Buffer.from(sha256(Buffer.from(pass))),
      new Address(vaultId).toScVal().toXDR(),
      u64Be(nonce),
      u32Be(expLedger),
      actionScVal.toXDR(),
    ]),
  );

export const signGovMlDsa = (vaultId, nonce, expLedger, actionScVal, skBytes, pass = TESTNET_PASS) =>
  Uint8Array.from(
    ml_dsa65.sign(buildGovDigest(vaultId, nonce, expLedger, actionScVal, pass), skBytes, {
      context: VELLUM_CONTEXT,
    }),
  );

export const buildApprovalPreimage = (vaultId, id, expLedger, pass = TESTNET_PASS) =>
  Buffer.concat([
    Buffer.from(VELLUM_APPROVE_DOMAIN),
    Buffer.from(sha256(Buffer.from(pass))),
    new Address(vaultId).toScVal().toXDR(),
    u64Be(id),
    u32Be(expLedger),
  ]);

export async function readLaneCfgEntry(server, vaultId, laneId) {
  const res = await server.getLedgerEntries(
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(vaultId).toScAddress(),
        key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("LaneCfg"), u64Sc(laneId)]),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  );
  const cd = res.entries?.[0]?.val?.value;
  return cd ? scValToNative(typeof cd.val === "function" ? cd.val() : cd.val) : null;
}

export async function sendAndConfirm(server, tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === "ERROR") {
    throw new Error("sendTransaction error: " + JSON.stringify(sent));
  }
  for (let i = 0; i < 40; i++) {
    const g = await server.getTransaction(sent.hash);
    if (g.status === "SUCCESS") {
      return { hash: sent.hash, retval: g.returnValue ? scValToNative(g.returnValue) : null };
    }
    if (g.status === "FAILED") {
      throw new Error(`TX ${sent.hash} FAILED`);
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  throw new Error(`TX ${sent.hash} timeout`);
}

export async function invokeSorobanOp(
  server,
  signerKp,
  op,
  extraAuthSigners = [],
  pass = TESTNET_PASS,
) {
  const [acct, latest] = await Promise.all([
    server.getAccount(signerKp.publicKey()),
    server.getLatestLedger(),
  ]);
  const built = new TransactionBuilder(acct, { fee: "1000000", networkPassphrase: pass })
    .addOperation(op)
    .setTimeout(90)
    .build();
  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error("Sim error: " + sim.error);
  }
  let assembled = rpc.assembleTransaction(built, sim).build();
  const invokeOp = assembled.operations[0];
  if (extraAuthSigners.length > 0 && invokeOp?.type === "invokeHostFunction" && invokeOp.auth?.length) {
    const signedAuths = await Promise.all(
      invokeOp.auth.map(async (e) => {
        let cur = e;
        for (const kp of extraAuthSigners) {
          try {
            cur = await authorizeEntry(cur, kp, latest.sequence + 120, pass);
          } catch {
            /* signer does not own this auth sub-tree */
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
    const cloned = TransactionBuilder.cloneFrom(assembled, { networkPassphrase: pass, sorobanData });
    cloned.clearOperations().addOperation(
      Operation.invokeHostFunction({
        source: invokeOp.source,
        func: invokeOp.func,
        auth: signedAuths,
      }),
    );
    assembled = cloned.build();
  }
  assembled.sign(signerKp);
  return sendAndConfirm(server, assembled);
}
