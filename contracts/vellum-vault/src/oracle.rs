use soroban_sdk::{
    contractclient, contracttype, Address, Env, String, Symbol, U256,
};

use crate::storage;
use crate::types::{
    OracleCfg, OracleSnapshot, VellumError, BPS_SCALE, HAIRCUT_DEN, HAIRCUT_NUM,
    MAX_DEVIATION_BPS,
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

#[contractclient(name = "ReflectorClient")]
pub trait ReflectorInterface {
    fn lastprice(env: Env, asset: Asset) -> Option<ReflectorPriceData>;
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contractclient(name = "RedStoneClient")]
pub trait RedStoneInterface {
    fn read_price_data_for_feed(env: Env, feed_id: String) -> PriceData;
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

fn fetch_reflector(env: &Env, addr: &Address, sym: &str) -> Option<(i128, u64)> {
    let res = ReflectorClient::new(env, addr)
        .try_lastprice(&Asset::Other(Symbol::new(env, sym)))
        .ok()?
        .ok()??;
    let micro = res.price.checked_div(REFLECTOR_TO_MICRO_DIV)?;
    if micro <= 0 {
        return None;
    }
    Some((micro, res.timestamp))
}

fn fetch_redstone(env: &Env, addr: &Address, sym: &str) -> Option<(i128, u64)> {
    let res = RedStoneClient::new(env, addr)
        .try_read_price_data_for_feed(&String::from_str(env, sym))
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
    let sym = if *asset == cfg.xlm_sac {
        "XLM"
    } else if *asset == cfg.usdc_sac {
        "USDC"
    } else {
        return Err(VellumError::UnsupportedAsset);
    };
    let is_usdc = *asset == cfg.usdc_sac;

    let ocfg = storage::get_oracle_cfg(env)?;
    let now_s = env.ledger().timestamp();

    let refl_raw = fetch_reflector(env, &ocfg.reflector, sym);
    let rs_raw = fetch_redstone(env, &ocfg.redstone, sym);

    let refl_fresh = refl_raw.filter(|(_, ts)| now_s.saturating_sub(*ts) <= ocfg.max_reflector_age_secs);
    let rs_fresh = rs_raw.filter(|(_, ts)| now_s.saturating_sub(*ts) <= ocfg.max_redstone_age_secs);

    let (refl_micro, refl_ts) = refl_raw.unwrap_or((0, 0));
    let (rs_micro, rs_ts_s) = rs_raw.unwrap_or((0, 0));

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
        (Some((fresh_p, _)), None) | (None, Some((fresh_p, _))) => {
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
            let haircut = fresh_p
                .checked_mul(HAIRCUT_NUM)
                .ok_or(VellumError::MathOverflow)?
                .checked_div(HAIRCUT_DEN)
                .ok_or(VellumError::MathOverflow)?;
            Ok(OracleSnapshot {
                reflector_micro: refl_micro,
                reflector_ts: refl_ts,
                redstone_micro: rs_micro,
                redstone_ts_s: rs_ts_s,
                spread_bps: 0,
                conservative_micro: haircut,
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
