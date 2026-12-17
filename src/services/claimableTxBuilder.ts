import { Asset, Claimant, Operation } from "@stellar/stellar-sdk";
import { USDC_ISSUER_TESTNET } from "@/adapters/constants";
import { buildAndSubmitTestnetClassicTx } from "@/adapters/horizonFx";
import { validateClaimableEscrowInput } from "@/domain/stellarFx";
import type { AssetCode } from "@/domain/types";

const usdc = () => new Asset("USDC", USDC_ISSUER_TESTNET);

const pairFor = (from: AssetCode): [Asset, Asset] =>
  from === "XLM" ? [Asset.native(), usdc()] : [usdc(), Asset.native()];

const f7 = (v: string | number, min = 0) => Math.max(min, Number(v)).toFixed(7);

export async function submitClaimableUsdcEscrow(p: {
  vaultId: string;
  sourceAddress: string;
  recipient: string;
  amountStr: string;
  refundDelaySecs: number;
  sourceSecret?: string;
  freighterAddr?: string | null;
}) {
  const err = validateClaimableEscrowInput({
    recipient: p.recipient,
    amount: Number(p.amountStr),
    refundDelaySecs: p.refundDelaySecs,
    vaultId: p.vaultId,
  });
  if (err) {
    throw new Error(err);
  }
  const clawbackSec = Math.floor(Date.now() / 1000) + Math.round(p.refundDelaySecs);
  const res = await buildAndSubmitTestnetClassicTx(
    p.sourceAddress,
    (b) =>
      b.addOperation(
        Operation.createClaimableBalance({
          asset: usdc(),
          amount: f7(p.amountStr),
          claimants: [
            new Claimant(p.recipient.trim(), Claimant.predicateUnconditional()),
            new Claimant(
              p.sourceAddress,
              Claimant.predicateNot(Claimant.predicateBeforeAbsoluteTime(String(clawbackSec))),
            ),
          ],
        }),
      ),
    { secret: p.sourceSecret, freighterAddr: p.freighterAddr },
  );
  return { hash: res.hash, unlockAfterIso: new Date(clawbackSec * 1000).toISOString() };
}

export const submitActivateUsdcTrustline = (p: {
  accountAddress: string;
  secret?: string;
  freighterAddr?: string | null;
}) =>
  buildAndSubmitTestnetClassicTx(
    p.accountAddress,
    (b) => b.addOperation(Operation.changeTrust({ asset: usdc() })),
    p,
  );

export const submitClaimBalanceById = (p: {
  balanceId: string;
  claimantAddress: string;
  secret?: string;
  freighterAddr?: string | null;
}) =>
  buildAndSubmitTestnetClassicTx(
    p.claimantAddress,
    (b) => b.addOperation(Operation.claimClaimableBalance({ balanceId: p.balanceId })),
    p,
  );

export function submitTestnetSdexSwap(p: {
  sourceAddress: string;
  fromAsset: AssetCode;
  sendAmountStr: string;
  minReceiveStr: string;
  secret?: string;
  freighterAddr?: string | null;
}) {
  const [sendAsset, destAsset] = pairFor(p.fromAsset);
  return buildAndSubmitTestnetClassicTx(
    p.sourceAddress,
    (b) =>
      b.addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset,
          sendAmount: f7(p.sendAmountStr),
          destination: p.sourceAddress,
          destAsset,
          destMin: f7(p.minReceiveStr, 1e-7),
          path: [],
        }),
      ),
    p,
  );
}

export function submitTestnetSdexExactReceiveSwap(p: {
  sourceAddress: string;
  fromAsset: AssetCode;
  destAmountStr: string;
  maxSendStr: string;
  secret?: string;
  freighterAddr?: string | null;
}) {
  const [sendAsset, destAsset] = pairFor(p.fromAsset);
  return buildAndSubmitTestnetClassicTx(
    p.sourceAddress,
    (b) =>
      b.addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset,
          sendMax: f7(p.maxSendStr, 1e-7),
          destination: p.sourceAddress,
          destAsset,
          destAmount: f7(p.destAmountStr),
          path: [],
        }),
      ),
    p,
  );
}

/** 1-TX Stellar SDEX swap with idempotent USDC trustline setup for Pay-With-Any-Asset checkout ([15.1]). */
export const submitTestnetSdexAutoTrustSwap = (p: {
  sourceAddress: string;
  destUsdcAmountStr: string;
  maxSendXlmStr: string;
  secret?: string;
  freighterAddr?: string | null;
}) =>
  buildAndSubmitTestnetClassicTx(
    p.sourceAddress,
    (b) => {
      b.addOperation(Operation.changeTrust({ asset: usdc() }));
      b.addOperation(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          sendMax: f7(p.maxSendXlmStr, 1e-7),
          destination: p.sourceAddress,
          destAsset: usdc(),
          destAmount: f7(p.destUsdcAmountStr),
          path: [],
        }),
      );
    },
    p,
  );
