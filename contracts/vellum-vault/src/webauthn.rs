use soroban_sdk::{Bytes, BytesN, Env};

use crate::types::{Config, VellumError};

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
    let b0 = input[30] as usize;
    let b1 = input[31] as usize;
    out[40] = B64U[b0 >> 2];
    out[41] = B64U[((b0 & 0x03) << 4) | (b1 >> 4)];
    out[42] = B64U[(b1 & 0x0f) << 2];
    out
}

fn skip_ws(b: &[u8], i: &mut usize) {
    while *i < b.len() && matches!(b[*i], b' ' | b'\t' | b'\r' | b'\n') {
        *i += 1;
    }
}

fn parse_json_string(
    b: &[u8],
    i: &mut usize,
    buf: &mut [u8],
) -> Result<usize, VellumError> {
    if *i >= b.len() || b[*i] != b'"' {
        return Err(VellumError::UnauthorizedPasskey);
    }
    *i += 1;
    let mut len = 0usize;
    while *i < b.len() {
        let ch = b[*i];
        *i += 1;
        if ch == b'"' {
            return Ok(len);
        }
        let val = if ch == b'\\' {
            if *i >= b.len() {
                return Err(VellumError::UnauthorizedPasskey);
            }
            let esc = b[*i];
            *i += 1;
            match esc {
                b'"' => b'"',
                b'\\' => b'\\',
                b'/' => b'/',
                _ => return Err(VellumError::UnauthorizedPasskey),
            }
        } else {
            ch
        };
        if len < buf.len() {
            buf[len] = val;
            len += 1;
        } else {
            // Track truncated length cleanly while finishing string scan; key/field comparisons reject oversized targets.
            len = usize::MAX;
        }
    }
    Err(VellumError::UnauthorizedPasskey)
}

fn skip_json_value(b: &[u8], i: &mut usize) -> Result<(), VellumError> {
    skip_ws(b, i);
    if *i >= b.len() {
        return Err(VellumError::UnauthorizedPasskey);
    }
    let mut scratch = [0u8; 0];
    match b[*i] {
        b'"' => {
            let _ = parse_json_string(b, i, &mut scratch)?;
            Ok(())
        }
        b'{' | b'[' => {
            let mut depth = 0u32;
            while *i < b.len() {
                let c = b[*i];
                if c == b'"' {
                    let _ = parse_json_string(b, i, &mut scratch)?;
                    continue;
                }
                *i += 1;
                if c == b'{' || c == b'[' {
                    depth += 1;
                } else if c == b'}' || c == b']' {
                    depth -= 1;
                    if depth == 0 {
                        return Ok(());
                    }
                }
            }
            Err(VellumError::UnauthorizedPasskey)
        }
        _ => {
            let start = *i;
            while *i < b.len() && !matches!(b[*i], b',' | b'}' | b' ' | b'\t' | b'\r' | b'\n') {
                *i += 1;
            }
            if *i == start {
                return Err(VellumError::UnauthorizedPasskey);
            }
            Ok(())
        }
    }
}

fn is_valid_host_chars(s: &[u8]) -> bool {
    !s.is_empty()
        && s.iter()
            .all(|&c| (0x21..=0x7e).contains(&c) && !matches!(c, b'@' | b'/' | b'?' | b'#'))
}

fn is_valid_port(s: &[u8]) -> bool {
    if s.is_empty() || s.len() > 5 || !s.iter().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let mut val = 0u32;
    for &d in s {
        val = val * 10 + u32::from(d - b'0');
    }
    (1..=65_535).contains(&val)
}

fn is_valid_origin(o: &[u8]) -> bool {
    if o.len() < 10 {
        return false;
    }
    if let Some(rest) = o.strip_prefix(b"https://") {
        return is_valid_host_chars(rest);
    }
    if o == b"http://localhost" || o == b"http://127.0.0.1" {
        return true;
    }
    if let Some(port) = o.strip_prefix(b"http://localhost:").or_else(|| o.strip_prefix(b"http://127.0.0.1:")) {
        return is_valid_port(port);
    }
    false
}

/// Strictly parses top-level RFC 8259 JSON fields in clientDataJSON without substring spoofing ([RT-LOW-3]).
fn verify_client_data_json(json: &[u8], expected_b64: &[u8; 43]) -> Result<(), VellumError> {
    let mut i = 0usize;
    skip_ws(json, &mut i);
    if i >= json.len() || json[i] != b'{' {
        return Err(VellumError::UnauthorizedPasskey);
    }
    i += 1;
    let (mut seen_type, mut seen_chal, mut seen_orig) = (false, false, false);
    let mut key_buf = [0u8; 32];
    let mut val_buf = [0u8; 160];

    loop {
        skip_ws(json, &mut i);
        if i >= json.len() {
            return Err(VellumError::UnauthorizedPasskey);
        }
        if json[i] == b'}' {
            i += 1;
            skip_ws(json, &mut i);
            break;
        }
        let klen = parse_json_string(json, &mut i, &mut key_buf)?;
        skip_ws(json, &mut i);
        if i >= json.len() || json[i] != b':' {
            return Err(VellumError::UnauthorizedPasskey);
        }
        i += 1;
        skip_ws(json, &mut i);

        let key = if klen <= key_buf.len() { &key_buf[..klen] } else { b"" };
        if key == b"type" || key == b"challenge" || key == b"origin" {
            let vlen = parse_json_string(json, &mut i, &mut val_buf)?;
            if vlen > val_buf.len() {
                return Err(VellumError::UnauthorizedPasskey);
            }
            let val = &val_buf[..vlen];
            if key == b"type" {
                if seen_type || val != b"webauthn.get" {
                    return Err(VellumError::UnauthorizedPasskey);
                }
                seen_type = true;
            } else if key == b"challenge" {
                if seen_chal || val != expected_b64 {
                    return Err(VellumError::UnauthorizedPasskey);
                }
                seen_chal = true;
            } else {
                if seen_orig || !is_valid_origin(val) {
                    return Err(VellumError::UnauthorizedPasskey);
                }
                seen_orig = true;
            }
        } else {
            skip_json_value(json, &mut i)?;
        }

        skip_ws(json, &mut i);
        if i >= json.len() {
            return Err(VellumError::UnauthorizedPasskey);
        }
        if json[i] == b',' {
            i += 1;
        } else if json[i] == b'}' {
            i += 1;
            skip_ws(json, &mut i);
            break;
        } else {
            return Err(VellumError::UnauthorizedPasskey);
        }
    }

    if i != json.len() || !seen_type || !seen_chal || !seen_orig {
        return Err(VellumError::UnauthorizedPasskey);
    }
    Ok(())
}

pub fn verify_webauthn_secp256r1(
    env: &Env,
    passkey_pk: &BytesN<65>,
    expected_challenge: &BytesN<32>,
    cfg: &Config,
    auth_data: &Bytes,
    client_data_json: &Bytes,
    sig: &BytesN<64>,
) -> Result<(), VellumError> {
    if auth_data.len() < 37 || client_data_json.len() > 1024 {
        return Err(VellumError::UnauthorizedPasskey);
    }
    let mut auth_head = [0u8; 37];
    for (idx, slot) in auth_head.iter_mut().enumerate() {
        *slot = auth_data.get(idx as u32).ok_or(VellumError::UnauthorizedPasskey)?;
    }
    if let Some(ref rp_hash) = cfg.webauthn_rp_id_hash {
        if auth_head[..32] != rp_hash.to_array() {
            return Err(VellumError::UnauthorizedPasskey);
        }
    }
    let flags = auth_head[32];
    if (flags & 0x01) == 0 || (cfg.require_webauthn_uv && (flags & 0x04) == 0) {
        return Err(VellumError::UnauthorizedPasskey);
    }

    let mut json_buf = [0u8; 1024];
    let len = client_data_json.len() as usize;
    client_data_json.copy_into_slice(&mut json_buf[..len]);
    let b64 = base64url_encode_32(&expected_challenge.to_array());
    verify_client_data_json(&json_buf[..len], &b64)?;

    let client_hash = env.crypto().sha256(client_data_json);
    let mut signed_msg = auth_data.clone();
    signed_msg.append(&client_hash.into());
    let signed_digest = env.crypto().sha256(&signed_msg);

    env.crypto().secp256r1_verify(passkey_pk, &signed_digest, sig);
    Ok(())
}
