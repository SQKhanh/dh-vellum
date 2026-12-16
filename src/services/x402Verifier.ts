import { Address, StrKey, rpc, scValToNative } from "@stellar/stellar-sdk";
import { USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import { getRpcServer } from "@/adapters/stellarRpc";
import deployment from "@/config/testnet-deployment.json";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import { isFactoryVault } from "./relayValidator";

export interface X402ComputeRequest {
  vaultId?: string;
  laneId?: number;
  assetCode?: AssetCode;
  txHash?: string;
  recipient?: string;
  amountDisplay?: string;
}

const redeemedTxHashes = new Set<string>();

function parseAmountStroops(assetCode: AssetCode): { amountDisplay: string; amountStroops: bigint } {
  if (assetCode === "USDC") {
    return { amountDisplay: "0.25", amountStroops: 2_500_000n };
  }
  return { amountDisplay: "2.0", amountStroops: 20_000_000n };
}

export async function processX402ComputeRequest(
  body: X402ComputeRequest,
  headerTxToken: string | null,
): Promise<{
  status: 200 | 402;
  headerValue: string;
  payload: Record<string, unknown>;
}> {
  const vaultId = (body.vaultId || deployment.showcaseVaultId).trim();
  if (!StrKey.isValidContract(vaultId) || !(await isFactoryVault(vaultId))) {
    throw new HttpGuardError(403, "Target vaultId is not an authorized Vellum contract");
  }
  const laneId = Number.isInteger(body.laneId) && (body.laneId ?? 0) > 0 ? Number(body.laneId) : 103;
  const assetCode: AssetCode = body.assetCode === "USDC" ? "USDC" : "XLM";
  const assetAddress = assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET;
  const { amountDisplay, amountStroops } = parseAmountStroops(assetCode);
  const recipient =
    (body.recipient && StrKey.isValidEd25519PublicKey(body.recipient.trim())
      ? body.recipient.trim()
      : deployment.showcaseLanes?.[2]?.recipients?.[0]) || "";

  const headerChallenge = `stellar:testnet/${vaultId}/lane:${laneId}/${assetCode}:${amountDisplay}`;
  const rawToken = (body.txHash || headerTxToken || "").trim();

  if (!rawToken) {
    return {
      status: 402,
      headerValue: headerChallenge,
      payload: {
        ok: false,
        status: 402,
        protocol: "x402-stellar-soroban-v1",
        network: "stellar:testnet",
        vaultId,
        laneId,
        assetCode,
        assetAddress,
        recipient,
        amountDisplay,
        amountStroops: amountStroops.toString(),
        verifyEndpoint: "/api/x402/compute",
        memo: "Submit TX hash via X-PAYMENT-402 header or txHash JSON field after delegate_fast_transfer settles.",
      },
    };
  }

  const txHash = rawToken.replace(/^x402:tx:/i, "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txHash)) {
    throw new HttpGuardError(400, "Invalid X-PAYMENT-402 settlement transaction hash");
  }
  if (redeemedTxHashes.has(txHash)) {
    throw new HttpGuardError(409, "Settlement transaction hash was already redeemed for compute credits");
  }

  const server = getRpcServer();
  const txRes = await server.getTransaction(txHash);
  if (txRes.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new HttpGuardError(402, `Transaction ${txHash.slice(0, 12)}... is not confirmed SUCCESS on Stellar Testnet`);
  }

  const env = txRes.envelopeXdr;
  if (env.type !== "envelopeTypeTx") {
    throw new HttpGuardError(400, "Unsupported FeeBump or V0 envelope for x402 settlement");
  }
  const op = env.value.tx.operations[0];
  if (!op || op.body.type !== "invokeHostFunction") {
    throw new HttpGuardError(400, "Payment transaction must invoke Soroban contract delegate_fast_transfer");
  }
  const hostFn = op.body.value.hostFunction;
  if (hostFn.type !== "hostFunctionTypeInvokeContract") {
    throw new HttpGuardError(400, "Invalid Soroban host function type");
  }
  const contractAddr = Address.fromScAddress(hostFn.value.contractAddress).toString();
  const fnName = hostFn.value.functionName.toString();
  if (contractAddr !== vaultId || fnName !== "delegate_fast_transfer") {
    throw new HttpGuardError(402, "Transaction does not invoke delegate_fast_transfer on target vault");
  }

  const args = hostFn.value.args;
  const paidLane = BigInt(String(scValToNative(args[0])));
  const paidAsset = String(scValToNative(args[1]));
  const paidTo = String(scValToNative(args[2]));
  const paidAmount = BigInt(String(scValToNative(args[3])));

  if (paidLane !== BigInt(laneId) || paidAsset !== assetAddress || paidAmount < amountStroops) {
    throw new HttpGuardError(402, "On-chain payment lane, asset, or amount did not satisfy x402 challenge");
  }

  if (redeemedTxHashes.size > 2000) redeemedTxHashes.clear();
  redeemedTxHashes.add(txHash);

  return {
    status: 200,
    headerValue: `x402-verified:${txHash}`,
    payload: {
      ok: true,
      status: 200,
      protocol: "x402-stellar-soroban-v1",
      verifiedOnChain: true,
      txHash,
      ledger: txRes.ledger,
      vaultId,
      laneId,
      assetCode,
      paidTo,
      paidAmountStroops: paidAmount.toString(),
      computeUnitsGranted: 12_000,
      modelTier: "vellum-gpu-inference-v1",
      receiptIssuedAtIso: new Date().toISOString(),
    },
  };
}
