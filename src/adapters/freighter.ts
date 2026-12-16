export interface FreighterApi {
  isConnected: () => Promise<{ isConnected: boolean }>;
  requestAccess: () => Promise<{ address?: string; error?: string }>;
  signTransaction: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ) => Promise<{ signedTxXdr?: string; error?: string }>;
}

declare global {
  interface Window {
    freighterApi?: FreighterApi;
  }
}

export async function connectFreighter(): Promise<string | null> {
  if (typeof window === "undefined" || !window.freighterApi) {
    return null;
  }
  const res = await window.freighterApi.requestAccess();
  if (res.error || !res.address) return null;
  return res.address;
}

export async function signWithFreighter(
  txXdr: string,
  networkPassphrase: string,
  address: string,
): Promise<string> {
  if (typeof window === "undefined" || !window.freighterApi) {
    throw new Error("Freighter wallet extension not detected");
  }
  const res = await window.freighterApi.signTransaction(txXdr, {
    networkPassphrase,
    address,
  });
  if (res.error || !res.signedTxXdr) {
    throw new Error(res.error || "Freighter signing cancelled");
  }
  return res.signedTxXdr;
}
