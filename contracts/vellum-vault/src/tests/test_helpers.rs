#![allow(dead_code)]
use soroban_sdk::{vec, Address, BytesN, Env, Vec};

use crate::storage;
use crate::types::{
    ApprovalRecord, CfoSignerRecord, Config, Counters, DailySpend, DisbursementItem,
    DisbursementRecord, GovernanceAction, IncidentRecord, LaneConfig,
};
use crate::views;

pub fn rd_config(env: &Env, vid: &Address) -> Config {
    env.as_contract(vid, || storage::get_config(env).unwrap())
}
pub fn rd_counters(env: &Env, vid: &Address) -> Counters {
    env.as_contract(vid, || storage::get_counters(env).unwrap())
}
pub fn rd_lane(env: &Env, vid: &Address, lid: u64) -> LaneConfig {
    env.as_contract(vid, || storage::get_lane_cfg(env, lid).unwrap())
}
pub fn rd_lane_at(env: &Env, vid: &Address, idx: u64) -> LaneConfig {
    env.as_contract(vid, || storage::get_lane_cfg(env, storage::get_lane_id_at(env, idx).unwrap()).unwrap())
}
pub fn rd_lane_bal(env: &Env, vid: &Address, lid: u64, asset: &Address) -> i128 {
    env.as_contract(vid, || storage::get_lane_balance(env, lid, asset))
}
pub fn rd_total_alloc(env: &Env, vid: &Address, asset: &Address) -> i128 {
    env.as_contract(vid, || storage::get_total_alloc(env, asset))
}
pub fn rd_unallocated(env: &Env, vid: &Address, asset: &Address) -> i128 {
    env.as_contract(vid, || views::get_unallocated_impl(env, asset).unwrap())
}
pub fn rd_daily_spend(env: &Env, vid: &Address, lid: u64, day: u64) -> DailySpend {
    env.as_contract(vid, || storage::get_daily_spend(env, lid, day))
}
pub fn rd_is_allowed(env: &Env, vid: &Address, lid: u64, addr: &Address) -> bool {
    env.as_contract(vid, || storage::is_recipient_allowed(env, lid, addr))
}
pub fn rd_disb(env: &Env, vid: &Address, id: u64) -> DisbursementRecord {
    env.as_contract(vid, || storage::get_disbursement(env, id).unwrap())
}
pub fn rd_approval(env: &Env, vid: &Address, id: u64, sh: &BytesN<32>) -> Option<ApprovalRecord> {
    env.as_contract(vid, || storage::get_approval(env, id, sh))
}
pub fn rd_signer_at(env: &Env, vid: &Address, idx: u64) -> CfoSignerRecord {
    env.as_contract(vid, || storage::get_cfo_signer_at(env, idx).unwrap())
}
pub fn rd_signer(env: &Env, vid: &Address, sh: &BytesN<32>) -> Option<CfoSignerRecord> {
    env.as_contract(vid, || storage::get_cfo_signer(env, sh))
}
pub fn rd_incident(env: &Env, vid: &Address, iid: u64) -> Option<IncidentRecord> {
    env.as_contract(vid, || storage::get_incident(env, iid))
}
pub fn single_item(env: &Env, lane_id: u64, asset: &Address, to: &Address, amount: i128) -> Vec<DisbursementItem> {
    vec![env, DisbursementItem { lane_id, asset: asset.clone(), to: to.clone(), amount }]
}

pub fn act_set_freeze(lane_id: u64, frozen: bool) -> GovernanceAction { GovernanceAction::SetScalarPolicy(1, lane_id, 0, frozen) }
pub fn act_set_timelock(secs: u64, pq_cents: i128) -> GovernanceAction { GovernanceAction::SetScalarPolicy(2, secs, pq_cents, false) }
pub fn act_set_quorum(thresh: u32) -> GovernanceAction { GovernanceAction::SetScalarPolicy(3, u64::from(thresh), 0, false) }
pub fn act_cancel_disb(id: u64) -> GovernanceAction { GovernanceAction::SetScalarPolicy(4, id, 0, false) }
pub fn act_rotate_pq_hash(h: BytesN<32>) -> GovernanceAction { GovernanceAction::Bytes32Action(1, h) }
pub fn act_remove_signer(h: BytesN<32>) -> GovernanceAction { GovernanceAction::Bytes32Action(2, h) }
pub fn act_set_recipient(lid: u64, addr: Address, allowed: bool) -> GovernanceAction { GovernanceAction::SetAddressRole(1, lid, addr, allowed) }
pub fn act_set_proposer(addr: Address) -> GovernanceAction { GovernanceAction::SetAddressRole(2, 0, addr, false) }
pub fn act_set_auditor(addr: Address) -> GovernanceAction { GovernanceAction::SetAddressRole(3, 0, addr, false) }
pub fn act_set_passkey(env: &Env, pk: Option<BytesN<65>>, vid: Option<&Address>) -> GovernanceAction {
    let (rp, uv) = vid.map(|v| { let c = rd_config(env, v); (c.webauthn_rp_id_hash, c.require_webauthn_uv) }).unwrap_or((None, false));
    GovernanceAction::SetAuthPolicy(true, pk, rp, uv)
}
pub fn act_set_webauthn(rp: Option<BytesN<32>>, uv: bool) -> GovernanceAction { GovernanceAction::SetAuthPolicy(false, None, rp, uv) }
pub fn act_reconcile(lid: u64, asset: Address, amt: i128) -> GovernanceAction { GovernanceAction::MoveLaneBalance(0, lid, asset, amt) }
pub fn act_rebalance(from_l: u64, to_l: u64, asset: Address, amt: i128) -> GovernanceAction { GovernanceAction::MoveLaneBalance(from_l, to_l, asset, amt) }
