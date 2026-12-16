import { Asset, Claimant, Operation } from "@stellar/stellar-sdk";
import { USDC_ISSUER_TESTNET } from "@/adapters/constants";
import { buildAndSubmitTestnetClassicTx } from "@/adapters/horizonFx";
import { validateClaimableEscrowInput } from "@/domain/stellarFx";
import type { AssetCode } from "@/domain/types";

const usdcTestnetAsset = () => new Asset("USDC", USDC_ISSUER_TESTNET);

export async function submitClaimableUsdcEscrow(params: {
  vaultId: string;
  sourceAddress: string;
  recipient: string;
  amountStr: string;
  refundDelaySecs: number;
  sourceSecret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string; unlockAfterIso: string }> {
  const err = validateClaimableEscrowInput({
    recipient: params.recipient,
    amount: Number(params.amountStr),
    refundDelaySecs: params.refundDelaySecs,
    vaultId: params.vaultId,
  });
  if (err) throw new Error(err);

  const clawbackSec = Math.floor(Date.now() / 1000) + Math.round(params.refundDelaySecs);
  const amountFormatted = Number(params.amountStr).toFixed(7);
  const res = await buildAndSubmitTestnetClassicTx(
    params.sourceAddress,
    (b) => {
      b.addOperation(Operation.createClaimableBalance({
        asset: usdcTestnetAsset(),
        amount: amountFormatted,
        claimants: [
          new Claimant(params.recipient.trim(), Claimant.predicateUnconditional()),
          new Claimant(params.sourceAddress, Claimant.predicateNot(Claimant.predicateBeforeAbsoluteTime(String(clawbackSec)))),
        ],
      }));
    },
    { secret: params.sourceSecret, freighterAddr: params.freighterAddr },
  );
  return { hash: res.hash, unlockAfterIso: new Date(clawbackSec * 1000).toISOString() };
}

export async function submitActivateUsdcTrustline(params: {
  accountAddress: string;
  secret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string }> {
  return buildAndSubmitTestnetClassicTx(
    params.accountAddress,
    (b) => { b.addOperation(Operation.changeTrust({ asset: usdcTestnetAsset() })); },
    { secret: params.secret, freighterAddr: params.freighterAddr },
  );
}

export async function submitClaimBalanceById(params: {
  balanceId: string;
  claimantAddress: string;
  secret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string }> {
  return buildAndSubmitTestnetClassicTx(
    params.claimantAddress,
    (b) => { b.addOperation(Operation.claimClaimableBalance({ balanceId: params.balanceId })); },
    { secret: params.secret, freighterAddr: params.freighterAddr },
  );
}

export async function submitTestnetSdexSwap(params: {
  sourceAddress: string;
  fromAsset: AssetCode;
  sendAmountStr: string;
  minReceiveStr: string;
  secret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string }> {
  const sendAsset = params.fromAsset === "XLM" ? Asset.native() : usdcTestnetAsset();
  const destAsset = params.fromAsset === "XLM" ? usdcTestnetAsset() : Asset.native();
  return buildAndSubmitTestnetClassicTx(
    params.sourceAddress,
    (b) => {
      b.addOperation(Operation.pathPaymentStrictSend({
        sendAsset,
        sendAmount: Number(params.sendAmountStr).toFixed(7),
        destination: params.sourceAddress,
        destAsset,
        destMin: Math.max(0.0000001, Number(params.minReceiveStr)).toFixed(7),
        path: [],
      }));
    },
    { secret: params.secret, freighterAddr: params.freighterAddr },
  );
}

export async function submitTestnetSdexExactReceiveSwap(params: {
  sourceAddress: string;
  fromAsset: AssetCode;
  destAmountStr: string;
  maxSendStr: string;
  secret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string }> {
  const sendAsset = params.fromAsset === "XLM" ? Asset.native() : usdcTestnetAsset();
  const destAsset = params.fromAsset === "XLM" ? usdcTestnetAsset() : Asset.native();
  return buildAndSubmitTestnetClassicTx(
    params.sourceAddress,
    (b) => {
      b.addOperation(Operation.pathPaymentStrictReceive({
        sendAsset,
        sendMax: Math.max(0.0000001, Number(params.maxSendStr)).toFixed(7),
        destination: params.sourceAddress,
        destAsset,
        destAmount: Number(params.destAmountStr).toFixed(7),
        path: [],
      }));
    },
    { secret: params.secret, freighterAddr: params.freighterAddr },
  );
}

/** 1-TX Stellar SDEX swap with idempotent USDC trustline setup for Pay-With-Any-Asset checkout ([15.1]). */
export async function submitTestnetSdexAutoTrustSwap(params: {
  sourceAddress: string;
  destUsdcAmountStr: string;
  maxSendXlmStr: string;
  secret?: string;
  freighterAddr?: string | null;
}): Promise<{ hash: string }> {
  const usdc = usdcTestnetAsset();
  return buildAndSubmitTestnetClassicTx(
    params.sourceAddress,
    (b) => {
      b.addOperation(Operation.changeTrust({ asset: usdc }));
      b.addOperation(Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: Math.max(0.0000001, Number(params.maxSendXlmStr)).toFixed(7),
        destination: params.sourceAddress,
        destAsset: usdc,
        destAmount: Number(params.destUsdcAmountStr).toFixed(7),
        path: [],
      }));
    },
    { secret: params.secret, freighterAddr: params.freighterAddr },
  );
}
