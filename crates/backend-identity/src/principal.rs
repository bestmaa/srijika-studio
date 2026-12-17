use serde::{Deserialize, Serialize};
#[derive(Clone, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub owner: bool,
}
pub fn permits(principal: &serde_json::Value, code: &str) -> bool {
    principal["owner"] == true
        || code != "owner"
            && principal["grants"]
                .as_array()
                .is_some_and(|grants| grants.iter().any(|grant| grant == code))
}

#[cfg(test)]
mod tests;
