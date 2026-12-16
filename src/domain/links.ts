const B32_ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16Xmodem(bytes: Uint8Array): number {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function encodeBase32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let val = 0;
  for (const b of bytes) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHA[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += B32_ALPHA[(val << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(str: string): Uint8Array | null {
  let bits = 0;
  let val = 0;
  const bytes: number[] = [];
  for (const ch of str) {
    const idx = B32_ALPHA.indexOf(ch);
    if (idx < 0) return null;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((val >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(bytes);
}

export function muxedToBaseContractId(wAddr: string): string | null {
  if (!wAddr.startsWith("W") || wAddr.length < 56) return null;
  const raw = decodeBase32(wAddr);
  if (!raw || raw.length < 35) return null;
  // StrKey muxed contract: 1 byte version (12 << 3 = 0x60) + 32B contract + 8B id + 2B checksum
  const contractBytes = raw.slice(1, 33);
  const payload = new Uint8Array(35);
  payload[0] = 2 << 3; // version byte for 'C' contract address (0x10)
  payload.set(contractBytes, 1);
  const crc = crc16Xmodem(payload.slice(0, 33));
  payload[33] = crc & 0xff;
  payload[34] = (crc >> 8) & 0xff;
  return encodeBase32(payload);
}

export function explorerContractUrl(address: string): string {
  if (!address) return "https://stellar.expert/explorer/testnet";
  if (address.startsWith("G")) {
    return `https://stellar.expert/explorer/testnet/account/${address}`;
  }
  if (address.startsWith("W")) {
    const base = muxedToBaseContractId(address);
    return `https://stellar.expert/explorer/testnet/contract/${base ?? address}`;
  }
  return `https://stellar.expert/explorer/testnet/contract/${address}`;
}

export function explorerTxUrl(txHash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${txHash}`;
}
