export type ApprovalAuthMode = "ml_dsa_65" | "secp256r1" | "webauthn" | "address";

export interface PqKeyCred {
  publicKeyHex: string;
  secretKeyHex: string;
}

export interface PasskeyJwkCred {
  publicKeyHex: string;
  privateKeyJwk: JsonWebKey;
}

export interface WebAuthnCred {
  publicKeyHex: string;
  credentialIdB64Url: string;
}

export interface CosignerCred {
  publicKey: string;
  secret: string;
}

export interface BatchDepositRowInput {
  laneId: number;
  assetAddress: string;
  amountStroops: bigint;
}

export interface SandboxSignerSet {
  vaultId: string;
  cfoPq: PqKeyCred & {
    pkHashHex: string;
  };
  cfoPasskey: PasskeyJwkCred;
  cfoWebAuthn?: WebAuthnCred;
  cosigner?: CosignerCred;
  proposer: CosignerCred;
  delegate1: CosignerCred;
  delegate2: CosignerCred;
  auditor: {
    publicKey: string;
  };
  depositor: CosignerCred;
  vendors: Array<{
    label: string;
    publicKey: string;
  }>;
  usdcSeeded?: boolean;
}
