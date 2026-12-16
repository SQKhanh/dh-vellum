use soroban_sdk::{Bytes, BytesN, Env};

use crate::types::VellumError;

const B64U: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

pub fn base64url_encode_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut i = 0usize;
    let mut o = 0usize;
    while i + 3 <= 32 {
        let b0 = input[i] as usize;
        let b1 = input[i + 1] as usize;
        let b2 = input[i + 2] as usize;
        out[o] = B64U[b0 >> 2];
        out[o + 1] = B64U[((b0 & 0x03) << 4) | (b1 >> 4)];
        out[o + 2] = B64U[((b1 & 0x0f) << 2) | (b2 >> 6)];
        out[o + 3] = B64U[b2 & 0x3f];
        i += 3;
        o += 4;
    }
    // 32 mod 3 == 2 remaining bytes -> 3 base64url chars
    let b0 = input[30] as usize;
    let b1 = input[31] as usize;
    out[40] = B64U[b0 >> 2];
    out[41] = B64U[((b0 & 0x03) << 4) | (b1 >> 4)];
    out[42] = B64U[(b1 & 0x0f) << 2];
    out
}

fn contains_slice(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    let limit = haystack.len() - needle.len();
    let mut i = 0usize;
    while i <= limit {
        if &haystack[i..i + needle.len()] == needle {
            return true;
        }
        i += 1;
    }
    false
}

pub fn verify_webauthn_secp256r1(
    env: &Env,
    passkey_pk: &BytesN<65>,
    expected_challenge: &BytesN<32>,
    auth_data: &Bytes,
    client_data_json: &Bytes,
    sig: &BytesN<64>,
) -> Result<(), VellumError> {
    if auth_data.len() < 37 || client_data_json.len() > 1024 {
        return Err(VellumError::UnauthorizedPasskey);
    }
    let flags = auth_data.get(32).ok_or(VellumError::UnauthorizedPasskey)?;
    if (flags & 0x01) == 0 {
        return Err(VellumError::UnauthorizedPasskey);
    }

    let mut json_buf = [0u8; 1024];
    let len = client_data_json.len() as usize;
    client_data_json.copy_into_slice(&mut json_buf[..len]);
    let json = &json_buf[..len];

    if !contains_slice(json, b"\"type\":\"webauthn.get\"") {
        return Err(VellumError::UnauthorizedPasskey);
    }

    let b64 = base64url_encode_32(&expected_challenge.to_array());
    let mut needle = [0u8; 57];
    needle[..13].copy_from_slice(b"\"challenge\":\"");
    needle[13..56].copy_from_slice(&b64);
    needle[56] = b'"';
    if !contains_slice(json, &needle) {
        return Err(VellumError::UnauthorizedPasskey);
    }

    let client_hash = env.crypto().sha256(client_data_json);
    let mut signed_msg = auth_data.clone();
    signed_msg.append(&client_hash.into());
    let signed_digest = env.crypto().sha256(&signed_msg);

    env.crypto().secp256r1_verify(passkey_pk, &signed_digest, sig);
    Ok(())
}
