use soroban_sdk::{
    contracttype, symbol_short, vec, Address, Env, IntoVal, InvokeError, String, Symbol, Val, U256,
};

use crate::storage;
use crate::types::{
    OracleCfg, OracleSnapshot, VellumError, BPS_SCALE, HAIRCUT_DEN, HAIRCUT_NUM,
    MAX_CLOCK_SKEW_SECS, MAX_DEVIATION_BPS,
};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct ReflectorPriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

const REFLECTOR_TO_MICRO_DIV: i128 = 1_000_000;
const STROOPS_MICRO_TO_CENTS_DIV: i128 = 10_000_000_000_000;

pub fn validate_oracle_cfg(cfg: &OracleCfg) -> Result<(), VellumError> {
    if cfg.max_reflector_age_secs == 0
        || cfg.max_redstone_age_secs == 0
        || cfg.max_deviation_bps == 0
        || cfg.max_deviation_bps > MAX_DEVIATION_BPS
        || cfg.min_usdc_micro <= 0
        || cfg.min_usdc_micro > cfg.max_usdc_micro
    {
        return Err(VellumError::InvalidConfig);
    }
    Ok(())
}

fn fetch_reflector(env: &Env, addr: &Address, sym: Symbol) -> Option<(i128, u64)> {
    let args: soroban_sdk::Vec<Val> = vec![env, Asset::Other(sym).into_val(env)];
    let res = env
        .try_invoke_contract::<Option<ReflectorPriceData>, InvokeError>(
            addr,
            &symbol_short!("lastprice"),
            args,
        )
        .ok()?
        .ok()??;
    let micro = res.price.checked_div(REFLECTOR_TO_MICRO_DIV)?;
    if micro <= 0 {
        return None;
    }
    Some((micro, res.timestamp))
}

fn fetch_redstone(env: &Env, addr: &Address, sym: &str) -> Option<(i128, u64)> {
    let args: soroban_sdk::Vec<Val> = vec![env, String::from_str(env, sym).into_val(env)];
    let res = env
        .try_invoke_contract::<PriceData, InvokeError>(
            addr,
            &Symbol::new(env, "read_price_data_for_feed"),
            args,
        )
        .ok()?
        .ok()?;
    let p_u128 = res.price.to_u128()?;
    let micro = i128::try_from(p_u128).ok()?;
    if micro <= 0 {
        return None;
    }
    Some((micro, res.package_timestamp / 1000))
}

pub fn read_validated_oracle(
    env: &Env,
    asset: &Address,
) -> Result<OracleSnapshot, VellumError> {
    let cfg = storage::get_config(env)?;
    let (sym, sym_str, is_usdc) = if *asset == cfg.xlm_sac {
        (symbol_short!("XLM"), "XLM", false)
    } else if *asset == cfg.usdc_sac {
        (symbol_short!("USDC"), "USDC", true)
    } else {
        return Err(VellumError::UnsupportedAsset);
    };

    let ocfg = storage::get_oracle_cfg(env)?;
    let now_s = env.ledger().timestamp();

    let refl_raw = fetch_reflector(env, &ocfg.reflector, sym);
    let rs_raw = fetch_redstone(env, &ocfg.redstone, sym_str);

    let is_fresh = |ts: u64, max_age: u64| -> bool {
        ts <= now_s.saturating_add(MAX_CLOCK_SKEW_SECS)
            && now_s.saturating_sub(ts) <= max_age
    };

    let refl_fresh = refl_raw.filter(|(_, ts)| is_fresh(*ts, ocfg.max_reflector_age_secs));
    let rs_fresh = rs_raw.filter(|(_, ts)| is_fresh(*ts, ocfg.max_redstone_age_secs));

    match (refl_fresh, rs_fresh) {
        (Some((p1, t1)), Some((p2, t2))) => {
            let diff = p1.abs_diff(p2);
            let mid = p1.checked_add(p2).ok_or(VellumError::MathOverflow)? / 2;
            if mid <= 0 {
                return Err(VellumError::OracleUnavailable);
            }
            let spread_u128 = diff
                .checked_mul(BPS_SCALE as u128)
                .ok_or(VellumError::MathOverflow)?
                / (mid as u128);
            let spread_bps = u32::try_from(spread_u128).map_err(|_| VellumError::MathOverflow)?;
            if spread_bps > ocfg.max_deviation_bps {
                return Err(VellumError::OracleDivergent);
            }
            if is_usdc
                && (p1 < ocfg.min_usdc_micro
                    || p1 > ocfg.max_usdc_micro
                    || p2 < ocfg.min_usdc_micro
                    || p2 > ocfg.max_usdc_micro)
            {
                return Err(VellumError::StablecoinDepeg);
            }
            Ok(OracleSnapshot {
                reflector_micro: p1,
                reflector_ts: t1,
                redstone_micro: p2,
                redstone_ts_s: t2,
                spread_bps,
                conservative_micro: if p1 > p2 { p1 } else { p2 },
                mode: 0,
            })
        }
        (Some((fresh_p, fresh_t)), None) | (None, Some((fresh_p, fresh_t))) => {
            if ocfg.strict_dual_oracle {
                return Err(if refl_raw.is_none() || rs_raw.is_none() {
                    VellumError::OracleUnavailable
                } else {
                    VellumError::OracleStale
                });
            }
            if is_usdc && (fresh_p < ocfg.min_usdc_micro || fresh_p > ocfg.max_usdc_micro) {
                return Err(VellumError::StablecoinDepeg);
            }
            let conservative_micro = if is_usdc {
                // Clamp single-oracle USDC monotonically at or above valid Dual-Oracle upper bound ([IMP-5]).
                fresh_p.max(ocfg.max_usdc_micro)
            } else {
                fresh_p
                    .checked_mul(HAIRCUT_NUM)
                    .and_then(|n| n.checked_add(HAIRCUT_DEN - 1))
                    .and_then(|n| n.checked_div(HAIRCUT_DEN))
                    .ok_or(VellumError::MathOverflow)?
            };
            let (r_micro, r_ts, s_micro, s_ts) = if refl_fresh.is_some() {
                (fresh_p, fresh_t, 0, 0)
            } else {
                (0, 0, fresh_p, fresh_t)
            };
            Ok(OracleSnapshot {
                reflector_micro: r_micro,
                reflector_ts: r_ts,
                redstone_micro: s_micro,
                redstone_ts_s: s_ts,
                spread_bps: 0,
                conservative_micro,
                mode: 1,
            })
        }
        (None, None) => Err(if refl_raw.is_none() && rs_raw.is_none() {
            VellumError::OracleUnavailable
        } else {
            VellumError::OracleStale
        }),
    }
}

pub fn price_to_usd_cents_ceil(amount: i128, price_micro: i128) -> Result<i128, VellumError> {
    if amount <= 0 || price_micro <= 0 {
        return Err(VellumError::ZeroAmount);
    }
    let numerator = amount
        .checked_mul(price_micro)
        .ok_or(VellumError::MathOverflow)?;
    let adjusted = numerator
        .checked_add(STROOPS_MICRO_TO_CENTS_DIV - 1)
        .ok_or(VellumError::MathOverflow)?;
    adjusted
        .checked_div(STROOPS_MICRO_TO_CENTS_DIV)
        .ok_or(VellumError::MathOverflow)
}
