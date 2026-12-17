use serde_json::json;
use srijika_identity::Outcome;
pub(super) fn encode(out: Outcome) -> Result<String, &'static str> {
    let mut message = serde_json::to_value(out.reply).map_err(|_| "Encoding failed.")?;
    if let Some(cookie) = out.cookie {
        message["headers"] = json!({"set-cookie":cookie});
    }
    Ok(message.to_string())
}
