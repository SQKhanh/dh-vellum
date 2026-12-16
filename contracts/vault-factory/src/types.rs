use soroban_sdk::{contracterror, contracttype, Address, String, Vec};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum FactoryError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    IndexOutOfBounds = 3,
    MathOverflow = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    WasmHash,
    VaultCount,
    VaultAt(u64),
    RegisteredVault(Address),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OracleCfg {
    pub reflector: Address,
    pub redstone: Address,
    pub max_reflector_age_secs: u64,
    pub max_redstone_age_secs: u64,
    pub max_deviation_bps: u32,
    pub min_usdc_micro: i128,
    pub max_usdc_micro: i128,
    pub strict_dual_oracle: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneConfig {
    pub lane_id: u64,
    pub label: String,
    pub delegate: Address,
    pub single_tx_cap_usd_cents: i128,
    pub daily_cap_usd_cents: i128,
    pub max_tx_per_day: u32,
    pub expires_at_ledger: u32,
    pub auto_trip: bool,
    pub frozen: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LaneInit {
    pub config: LaneConfig,
    pub recipients: Vec<Address>,
}
