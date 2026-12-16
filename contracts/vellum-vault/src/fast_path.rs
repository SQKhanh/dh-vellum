use soroban_sdk::{auth::Context, token::TokenClient, Address, BytesN, Env, Symbol, Vec};

use crate::events;
use crate::gov_ops;
use crate::oracle;
use crate::storage;
use crate::types::{LaneConfig, SpendOutcome, VellumError};

pub fn validate_lane_cfg(cfg: &LaneConfig) -> Result<(), VellumError> {
    if cfg.lane_id == 0
        || cfg.single_tx_cap_usd_cents <= 0
        || cfg.daily_cap_usd_cents < cfg.single_tx_cap_usd_cents
        || cfg.max_tx_per_day == 0
    {
        return Err(VellumError::InvalidConfig);
    }
    Ok(())
}

fn check_lane_rules(
    env: &Env,
    cfg: &LaneConfig,
    daily_usd: i128,
    daily_cnt: u32,
    to: &Address,
    usd_cents: i128,
) -> Result<(), VellumError> {
    if env.ledger().sequence() > cfg.expires_at_ledger {
        return Err(VellumError::SessionExpired);
    }
    if !storage::is_recipient_allowed(env, cfg.lane_id, to) {
        return Err(VellumError::RecipientNotAllowlisted);
    }
    if usd_cents > cfg.single_tx_cap_usd_cents {
        return Err(VellumError::ExceedsSingleTxUsd);
    }
    let next_daily = daily_usd
        .checked_add(usd_cents)
        .ok_or(VellumError::MathOverflow)?;
    if next_daily > cfg.daily_cap_usd_cents {
        return Err(VellumError::ExceedsDailyCapUsd);
    }
    let next_cnt = daily_cnt.checked_add(1).ok_or(VellumError::MathOverflow)?;
    if next_cnt > cfg.max_tx_per_day {
        return Err(VellumError::ExceedsDailyVelocity);
    }
    Ok(())
}

fn record_breach_incident(
    env: &Env,
    lane: &mut LaneConfig,
    asset: &Address,
    to: &Address,
    amount: i128,
    reason_code: u32,
    trip: bool,
) -> Result<(), VellumError> {
    if trip {
        lane.frozen = true;
        storage::set_lane_cfg(env, lane);
    }
    let inc_id = storage::append_incident(
        env,
        lane.lane_id,
        lane.delegate.clone(),
        asset.clone(),
        to.clone(),
        amount,
        reason_code,
    )?;
    events::IncidentLogged {
        incident_id: inc_id,
        lane_id: lane.lane_id,
        reason_code,
        tripped: trip,
    }
    .publish(env);
    Ok(())
}

pub fn execute_delegate_fast_transfer(
    env: &Env,
    lane_id: u64,
    asset: &Address,
    to: &Address,
    amount: i128,
    metadata_hash: &BytesN<32>,
) -> Result<SpendOutcome, VellumError> {
    let sys_cfg = storage::get_config(env)?;
    if sys_cfg.global_frozen {
        return Err(VellumError::GlobalFrozen);
    }
    if amount <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    if *asset != sys_cfg.xlm_sac && *asset != sys_cfg.usdc_sac {
        return Err(VellumError::UnsupportedAsset);
    }
    gov_ops::ensure_external_addr(env, &sys_cfg, to, VellumError::ForbiddenContext)?;

    let mut lane = storage::get_lane_cfg(env, lane_id)?;
    lane.delegate.require_auth();
    if lane.frozen {
        return Err(VellumError::LaneFrozen);
    }
    let lane_bal = storage::get_lane_balance(env, lane_id, asset);
    if lane_bal < amount {
        return Err(VellumError::InsufficientLaneBalance);
    }

    let snap = match oracle::read_validated_oracle(env, asset) {
        Ok(s) => s,
        Err(err) => {
            record_breach_incident(env, &mut lane, asset, to, amount, err as u32, false)?;
            return Ok(SpendOutcome {
                executed: false,
                tripped: false,
                reason_code: err as u32,
                usd_cents: 0,
                oracle_price_micro: 0,
                oracle_mode: 2,
            });
        }
    };

    let usd_cents = oracle::price_to_usd_cents_ceil(amount, snap.conservative_micro)?;
    let day_bucket = env.ledger().timestamp() / 86_400;
    let mut daily = storage::get_daily_spend(env, lane_id, day_bucket);

    if let Err(err) = check_lane_rules(env, &lane, daily.usd_cents, daily.tx_count, to, usd_cents) {
        // Policy breaker locked solely by CFO's lane.auto_trip config ([H-2]).
        let should_trip = lane.auto_trip;
        record_breach_incident(env, &mut lane, asset, to, amount, err as u32, should_trip)?;
        return Ok(SpendOutcome {
            executed: false,
            tripped: should_trip,
            reason_code: err as u32,
            usd_cents,
            oracle_price_micro: snap.conservative_micro,
            oracle_mode: snap.mode,
        });
    }

    let new_bal = lane_bal.checked_sub(amount).ok_or(VellumError::MathOverflow)?;
    let total_alloc = storage::get_total_alloc(env, asset);
    let new_total = total_alloc
        .checked_sub(amount)
        .ok_or(VellumError::MathOverflow)?;

    daily.usd_cents = daily
        .usd_cents
        .checked_add(usd_cents)
        .ok_or(VellumError::MathOverflow)?;
    daily.tx_count = daily
        .tx_count
        .checked_add(1)
        .ok_or(VellumError::MathOverflow)?;

    storage::set_lane_balance(env, lane_id, asset, new_bal);
    storage::set_total_alloc(env, asset, new_total);
    storage::set_daily_spend(env, lane_id, day_bucket, &daily);

    TokenClient::new(env, asset).transfer(&env.current_contract_address(), to, &amount);
    events::FastTransferExecuted {
        lane_id,
        asset: asset.clone(),
        to: to.clone(),
        amount,
        usd_cents,
        oracle_mode: snap.mode,
        metadata_hash: metadata_hash.clone(),
    }
    .publish(env);

    Ok(SpendOutcome {
        executed: true,
        tripped: false,
        reason_code: 0,
        usd_cents,
        oracle_price_micro: snap.conservative_micro,
        oracle_mode: snap.mode,
    })
}

pub fn validate_auth_contexts(
    env: &Env,
    lane_id: Option<u64>,
    auth_contexts: &Vec<Context>,
) -> Result<(), VellumError> {
    if auth_contexts.is_empty() {
        return Err(VellumError::ForbiddenContext);
    }
    let cfg = storage::get_config(env)?;
    let self_addr = env.current_contract_address();

    for ctx in auth_contexts.iter() {
        match ctx {
            Context::Contract(c) => {
                if c.contract == cfg.xlm_sac || c.contract == cfg.usdc_sac || c.contract == self_addr {
                    return Err(VellumError::ForbiddenContext);
                }
                if let Some(id) = lane_id {
                    let is_token_fn = c.fn_name == Symbol::new(env, "transfer")
                        || c.fn_name == Symbol::new(env, "transfer_from")
                        || c.fn_name == Symbol::new(env, "approve")
                        || c.fn_name == Symbol::new(env, "burn")
                        || c.fn_name == Symbol::new(env, "burn_from");
                    if is_token_fn {
                        return Err(VellumError::ForbiddenContext);
                    }
                    if !storage::is_recipient_allowed(env, id, &c.contract) {
                        return Err(VellumError::RecipientNotAllowlisted);
                    }
                }
            }
            Context::CreateContractHostFn(_) | Context::CreateContractWithCtorHostFn(_) => {
                return Err(VellumError::ForbiddenContext);
            }
        }
    }
    Ok(())
}
