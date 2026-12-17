import { USDC_SAC_TESTNET, XLM_SAC_TESTNET } from "@/adapters/constants";
import deployment from "@/config/testnet-deployment.json";
import { isPlainRecord } from "@/domain/storageAdapter";
import type { AssetCode } from "@/domain/types";
import { HttpGuardError } from "./rateLimiter";
import { isFactoryVault } from "./relayValidator";
import { closeX402Channel, openPrepaidChannelLocal, verifyX402VoucherSync } from "./x402Channels";
import {
  build402PaymentRequired,
  handleCloseChannelMode,
  handleL1FastMode,
  handleOpenChannelMode,
  handleVoucherMode,
  type X402ComputeResponse,
} from "./x402Handlers";
import {
  formatCloseChannelMessage,
  formatOpenChannelMessage,
  formatOpenChannelMetaHex,
  formatVoucherMessage,
  optX402Str,
  pinnedMerchant,
  X402_LANE,
  x402QuoteFor,
  type X402ComputeRequest,
  type X402VoucherChannel,
} from "./x402Helpers";

export {
  closeX402Channel,
  formatCloseChannelMessage,
  formatOpenChannelMessage,
  formatOpenChannelMetaHex,
  formatVoucherMessage,
  openPrepaidChannelLocal,
  verifyX402VoucherSync,
  type X402ComputeRequest,
  type X402ComputeResponse,
  type X402VoucherChannel,
};

export async function processX402ComputeRequest(
  reqBody: X402ComputeRequest,
  headerPayment?: string | null,
): Promise<X402ComputeResponse> {
  if (!isPlainRecord(reqBody)) {
    throw new HttpGuardError(400, "Invalid JSON payload object");
  }
  const mode = optX402Str(reqBody.mode, "mode");
  const reqVaultId = optX402Str(reqBody.vaultId, "vaultId");
  const assetRaw = optX402Str(reqBody.assetCode, "assetCode");
  const reqRecip = optX402Str(reqBody.recipient, "recipient");
  const bodyTx = optX402Str(reqBody.txHash, "txHash");
  const chTok = optX402Str(reqBody.challengeToken, "challengeToken");

  if (reqBody.laneId !== undefined && typeof reqBody.laneId !== "number") {
    throw new HttpGuardError(400, "laneId must be a number");
  }
  if (mode === "close_channel") {
    return handleCloseChannelMode(reqBody);
  }
  const vaultId = reqVaultId || deployment.showcaseVaultId;
  if (!(await isFactoryVault(vaultId))) {
    throw new HttpGuardError(403, "Unauthorized vault");
  }
  const laneId = typeof reqBody.laneId === "number" ? reqBody.laneId : X402_LANE;
  if (laneId !== X402_LANE) {
    throw new HttpGuardError(403, "Only Lane #103 is enabled for x402 compute");
  }
  const assetCode: AssetCode = assetRaw === "USDC" ? "USDC" : "XLM";
  const merchant = pinnedMerchant();
  if (reqRecip && reqRecip !== merchant) {
    throw new HttpGuardError(403, "Gateway recipient cannot be overridden");
  }
  const assetAddr = assetCode === "USDC" ? USDC_SAC_TESTNET : XLM_SAC_TESTNET;
  const q = x402QuoteFor(assetCode);
  if (mode === "voucher") {
    return handleVoucherMode(reqBody, vaultId, laneId);
  }
  const rawHash = headerPayment?.trim() || bodyTx || "";
  if (mode === "open_channel") {
    return handleOpenChannelMode({
      reqBody,
      vaultId,
      assetCode,
      assetAddr,
      merchant,
      q,
      chTok,
      rawHash,
    });
  }
  if (!rawHash) {
    return build402PaymentRequired(vaultId, assetCode, assetAddr, merchant, q);
  }
  return handleL1FastMode({ rawHash, vaultId, assetCode, assetAddr, merchant, q, chTok });
}
