export interface FreighterSignOpts {
  networkPassphrase?: string;
  address?: string;
}

export interface FreighterAddressResult {
  address?: string;
  error?: string;
}

export interface FreighterSignResult {
  signedTxXdr?: string;
  error?: string;
}

export interface FreighterApi {
  isConnected: () => Promise<{ isConnected: boolean }>;
  requestAccess: () => Promise<FreighterAddressResult>;
  signTransaction: (
    xdr: string,
    opts?: FreighterSignOpts,
  ) => Promise<FreighterSignResult>;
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
  return res.error || !res.address ? null : res.address;
}

export async function signWithFreighter(
  txXdr: string,
  networkPassphrase: string,
  address: string,
): Promise<string> {
  if (typeof window === "undefined" || !window.freighterApi) {
    throw new Error("Freighter wallet extension not detected");
  }
  const res = await window.freighterApi.signTransaction(txXdr, { networkPassphrase, address });
  if (res.error || !res.signedTxXdr) {
    throw new Error(res.error || "Freighter signing cancelled");
  }
  return res.signedTxXdr;
}
