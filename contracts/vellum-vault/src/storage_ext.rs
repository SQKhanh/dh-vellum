use soroban_sdk::{Address, BytesN, Env};

use crate::storage;
use crate::types::{
    ApprovalRecord, BatchProposalRecord, CfoSignerRecord, DataKey, VellumError,
};

pub fn has_approval(env: &Env, proposal_id: u64, signer_hash: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Approval(proposal_id, signer_hash.clone()))
}

pub fn get_cfo_signer(env: &Env, signer_hash: &BytesN<32>) -> Option<CfoSignerRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::CfoSigner(signer_hash.clone()))
}

pub fn get_cfo_signer_at(env: &Env, idx: u64) -> Result<CfoSignerRecord, VellumError> {
    let hash: BytesN<32> = env
        .storage()
        .persistent()
        .get(&DataKey::CfoSignerAt(idx))
        .ok_or(VellumError::SignerNotFound)?;
    get_cfo_signer(env, &hash).ok_or(VellumError::SignerNotFound)
}

pub fn upsert_cfo_signer(env: &Env, rec: &CfoSignerRecord) -> Result<(), VellumError> {
    let key = DataKey::CfoSigner(rec.signer_hash.clone());
    if let Some(existing) = env
        .storage()
        .persistent()
        .get::<DataKey, CfoSignerRecord>(&key)
    {
        if existing.kind != rec.kind {
            return Err(VellumError::InvalidConfig);
        }
    } else {
        let mut counters = storage::get_counters(env)?;
        let idx = counters.signer_count;
        counters.signer_count = idx.checked_add(1).ok_or(VellumError::MathOverflow)?;
        storage::set_counters(env, &counters);
        let idx_key = DataKey::CfoSignerAt(idx);
        env.storage().persistent().set(&idx_key, &rec.signer_hash);
        storage::bump_persistent(env, &idx_key);
    }
    env.storage().persistent().set(&key, rec);
    storage::bump_persistent(env, &key);
    Ok(())
}

pub fn get_batch_proposal(env: &Env, id: u64) -> Result<BatchProposalRecord, VellumError> {
    env.storage()
        .persistent()
        .get(&DataKey::BatchProposal(id))
        .ok_or(VellumError::ProposalNotFound)
}

pub fn set_batch_proposal(env: &Env, rec: &BatchProposalRecord) {
    let key = DataKey::BatchProposal(rec.id);
    env.storage().persistent().set(&key, rec);
    storage::bump_persistent(env, &key);
}

pub fn has_batch_approval(env: &Env, batch_id: u64, signer_hash: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::BatchApproval(batch_id, signer_hash.clone()))
}

pub fn set_batch_approval(env: &Env, rec: &ApprovalRecord) {
    let key = DataKey::BatchApproval(rec.proposal_id, rec.signer_hash.clone());
    env.storage().persistent().set(&key, rec);
    storage::bump_persistent(env, &key);
}

pub fn get_batch_approval(
    env: &Env,
    batch_id: u64,
    signer_hash: &BytesN<32>,
) -> Option<ApprovalRecord> {
    env.storage()
        .persistent()
        .get(&DataKey::BatchApproval(batch_id, signer_hash.clone()))
}

pub fn is_address_cfo_signer(env: &Env, addr: &Address) -> bool {
    let Ok(counters) = storage::get_counters(env) else {
        return false;
    };
    for idx in 0..counters.signer_count {
        if let Ok(rec) = get_cfo_signer_at(env, idx) {
            if rec.active && rec.addr.as_ref() == Some(addr) {
                return true;
            }
        }
    }
    false
}
