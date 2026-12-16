import {
  Address,
  Contract,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { TESTNET_PASSPHRASE, XLM_SAC_TESTNET } from "@/adapters/constants";
import deployment from "@/config/testnet-deployment.json";
import { assertSafeRelayTransaction } from "./relayValidator";
import { processRelayPayload } from "./serverSponsor";

const SPONSOR = Keypair.random();
const ATTACKER = Keypair.random();

function wrapTx(op: xdr.Operation) {
  const acct = {
    accountId: () => SPONSOR.publicKey(),
    sequenceNumber: () => "1",
    incrementSequenceNumber: () => {},
  };
  return new TransactionBuilder(acct, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();
}

describe("relayValidator ([C-1] anti-XDR smuggling firewall)", () => {
  it("permits whitelisted vault execution on authenticated Showcase vault", async () => {
    const tx = wrapTx(
      new Contract(deployment.showcaseVaultId).call(
        "execute_disbursement",
        nativeToScVal(0n, { type: "u64" }),
      ),
    );
    await expect(assertSafeRelayTransaction(tx, SPONSOR.publicKey())).resolves.toBeUndefined();

    const batchDepTx = wrapTx(
      new Contract(deployment.showcaseVaultId).call(
        "batch_deposit_to_lanes",
        new Address(ATTACKER.publicKey()).toScVal(),
        xdr.ScVal.scvVec([]),
      ),
    );
    await expect(assertSafeRelayTransaction(batchDepTx, SPONSOR.publicKey())).resolves.toBeUndefined();
  });

  it("blocks direct XLM SAC transfer smuggling", async () => {
    const tx = wrapTx(
      new Contract(XLM_SAC_TESTNET).call(
        "transfer",
        new Address(SPONSOR.publicKey()).toScVal(),
        new Address(ATTACKER.publicKey()).toScVal(),
        nativeToScVal(5_000_000_000n, { type: "i128" }),
      ),
    );
    await expect(assertSafeRelayTransaction(tx, SPONSOR.publicKey())).rejects.toThrow(/SAC/i);
  });

  it("blocks WASM upload operations and sponsor sourceAccount auth drains", async () => {
    const uploadTx = wrapTx(Operation.uploadContractWasm({ wasm: Buffer.from("0061736d", "hex") }));
    await expect(assertSafeRelayTransaction(uploadTx, SPONSOR.publicKey())).rejects.toThrow(
      /WASM uploads/i,
    );

    const auth = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          new xdr.InvokeContractArgs({
            contractAddress: new Address(deployment.showcaseVaultId).toScAddress(),
            functionName: "execute_disbursement",
            args: [nativeToScVal(0n, { type: "u64" })],
          }),
        ),
        subInvocations: [],
      }),
    });
    const op = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(deployment.showcaseVaultId).toScAddress(),
          functionName: "execute_disbursement",
          args: [nativeToScVal(0n, { type: "u64" })],
        }),
      ),
      auth: [auth],
    });
    await expect(
      assertSafeRelayTransaction(wrapTx(op), SPONSOR.publicKey()),
    ).rejects.toThrow(/sourceAccount/i);
  });

  it("blocks FeeBumpTransaction wrappers and Bytes32Action UpgradeWasm governance calls", async () => {
    const inner = wrapTx(
      new Contract(deployment.showcaseVaultId).call(
        "execute_disbursement",
        nativeToScVal(0n, { type: "u64" }),
      ),
    );
    const feeBump = TransactionBuilder.buildFeeBumpTransaction(
      SPONSOR.publicKey(),
      "200000",
      inner,
      TESTNET_PASSPHRASE,
    );
    await expect(
      assertSafeRelayTransaction(feeBump as never, SPONSOR.publicKey()),
    ).rejects.toThrow(/FeeBump|single-operation/i);

    const upgTx = wrapTx(
      new Contract(deployment.showcaseVaultId).call(
        "govern",
        nativeToScVal(0n, { type: "u64" }),
        nativeToScVal(500000, { type: "u32" }),
        xdr.ScVal.scvVec([
          xdr.ScVal.scvSymbol("Bytes32Action"),
          nativeToScVal(3, { type: "u32" }),
          xdr.ScVal.scvBytes(new Uint8Array(32)),
        ]),
        xdr.ScVal.scvBytes(new Uint8Array(1952)),
        xdr.ScVal.scvBytes(new Uint8Array(3309)),
      ),
    );
    await expect(assertSafeRelayTransaction(upgTx, SPONSOR.publicKey())).rejects.toThrow(
      /Upgrade/i,
    );
  });

  it("validates mode, malformed XDR, FeeBump, and SAC smuggling BEFORE calling Friendbot/getSandboxSponsor ([MEDIUM-2])", async () => {
    const prevEnv = process.env.TESTNET_SANDBOX_SECRET;
    delete process.env.TESTNET_SANDBOX_SECRET;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("NETWORK_SHOULD_NOT_BE_CALLED"));
    try {
      await expect(processRelayPayload({ mode: "bogus" as "prepare" })).rejects.toMatchObject({ status: 400 });
      await expect(processRelayPayload({ mode: "prepare", opXdrBase64: "not-valid-xdr!!!" })).rejects.toMatchObject({ status: 400 });
      await expect(processRelayPayload({ mode: "submit", txXdrBase64: "not-valid-xdr!!!" })).rejects.toMatchObject({ status: 400 });

      const sacTx = wrapTx(new Contract(XLM_SAC_TESTNET).call("transfer", new Address(SPONSOR.publicKey()).toScVal(), new Address(ATTACKER.publicKey()).toScVal(), nativeToScVal(10n, { type: "i128" })));
      await expect(processRelayPayload({ mode: "submit", txXdrBase64: sacTx.toXDR() })).rejects.toMatchObject({ status: 403 });

      const friendbotCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes("friendbot") || String(u).includes("horizon"));
      expect(friendbotCalls).toHaveLength(0);
    } finally {
      fetchSpy.mockRestore();
      if (prevEnv !== undefined) process.env.TESTNET_SANDBOX_SECRET = prevEnv;
    }
  });
});
