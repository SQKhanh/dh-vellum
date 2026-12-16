const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes: Uint8Array): number {
  let c = 0;
  for (const b of bytes) {
    c ^= b << 8;
    for (let i = 0; i < 8; i++) c = (c & 0x8000) !== 0 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

function encodeB32(bytes: Uint8Array): string {
  let [out, bits, val] = ["", 0, 0];
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return bits > 0 ? out + B32[(val << (5 - bits)) & 31] : out;
}

function decodeB32(str: string): Uint8Array | null {
  let [bits, val] = [0, 0];
  const bytes: number[] = [];
  for (const ch of str) {
    const idx = B32.indexOf(ch);
    if (idx < 0) return null;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) { bytes.push((val >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Uint8Array.from(bytes);
}

export function muxedToBaseContractId(wAddr: string): string | null {
  if (!wAddr.startsWith("W") || wAddr.length < 56) return null;
  const raw = decodeB32(wAddr);
  if (!raw || raw.length < 35) return null;
  const payload = new Uint8Array(35);
  payload[0] = 2 << 3;
  payload.set(raw.slice(1, 33), 1);
  const crc = crc16(payload.subarray(0, 33));
  payload[33] = crc & 0xff;
  payload[34] = (crc >> 8) & 0xff;
  return encodeB32(payload);
}

export function explorerContractUrl(address: string, network: "testnet" | "mainnet" = "testnet"): string {
  const seg = network === "mainnet" ? "public" : "testnet";
  if (!address) return `https://stellar.expert/explorer/${seg}`;
  if (address.startsWith("G")) return `https://stellar.expert/explorer/${seg}/account/${address}`;
  const target = address.startsWith("W") ? (muxedToBaseContractId(address) ?? address) : address;
  return `https://stellar.expert/explorer/${seg}/contract/${target}`;
}

export const explorerTxUrl = (txHash: string, network: "testnet" | "mainnet" = "testnet") =>
  `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/tx/${txHash}`;

export const approvePortalPath = (vaultId: string, disbId: number, network: "testnet" | "mainnet" = "testnet") =>
  `/approve?vault=${encodeURIComponent(vaultId)}&id=${encodeURIComponent(String(disbId))}&net=${network}`;

export const paystubReceiptPath = (txHash: string, itemIdx: number, network: "testnet" | "mainnet" = "testnet") =>
  `/receipt/${encodeURIComponent(txHash)}?item=${itemIdx}&net=${network}`;

const HORIZON_OP_LABELS: Record<string, string> = {
  invoke_host_function: "Soroban Execution",
  payment: "Direct Payment",
  path_payment_strict_receive: "SDEX Path Payment (Exact Receive)",
  path_payment_strict_send: "SDEX Path Payment (Exact Send)",
  create_claimable_balance: "Claimable Escrow Created",
  claim_claimable_balance: "Claimable Balance Claimed",
  change_trust: "Asset Trustline Activation",
  create_account: "Account Provisioned",
};

const HOST_FN_LABELS: Record<string, string> = {
  HostFunctionTypeHostFunctionTypeInvokeContract: "Soroban Contract Invocation",
  HostFunctionTypeHostFunctionTypeCreateContract: "Soroban Contract Deployment",
  HostFunctionTypeHostFunctionTypeCreateContractV2: "Soroban Contract Deployment",
  HostFunctionTypeHostFunctionTypeUploadContractWasm: "Soroban WASM Upload",
};

/** Maps raw Horizon operation & Soroban host function enum strings to audit-grade labels. */
export function formatReceiptOperationLabel(
  opType: string,
  contractFunction: string | null,
): { typeLabel: string; detailLabel: string | null } {
  const cleanType = opType.trim();
  const typeLabel = HORIZON_OP_LABELS[cleanType]
    ?? (cleanType ? cleanType.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Ledger Operation");
  const fn = contractFunction?.trim() ?? "";
  if (!fn) return { typeLabel, detailLabel: null };
  if (HOST_FN_LABELS[fn]) return { typeLabel, detailLabel: HOST_FN_LABELS[fn] };
  if (fn.startsWith("HostFunctionType")) {
    const stripped = fn.replace(/^HostFunctionType(?:HostFunctionType)?/, "").replace(/([a-z])([A-Z])/g, "$1 $2").trim();
    return { typeLabel, detailLabel: stripped ? `Soroban ${stripped}` : "Soroban Contract Invocation" };
  }
  return { typeLabel, detailLabel: fn };
}
