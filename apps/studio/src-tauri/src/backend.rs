use serde::Deserialize;
use serde_json::Value;
use std::path::Path;
use std::process::{Command, Stdio};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditRequest {
    project_path: String,
    resource: String,
    operation: String,
    enabled: bool,
    policy: Option<String>,
    plan_id: Option<String>,
}
fn name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && value.starts_with(|c: char| c.is_ascii_lowercase())
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-')
}
fn arguments(request: EditRequest) -> Result<(String, Vec<String>), String> {
    if !Path::new(&request.project_path).is_absolute()
        || !name(&request.resource)
        || !name(&request.operation)
    {
        return Err("Choose a workspace and valid resource and operation names.".into());
    }
    let mode = if request.plan_id.is_some() {
        "apply"
    } else {
        "plan"
    };
    let mut args = vec![
        "backend".into(),
        mode.into(),
        "--studio-root".into(),
        "--resource".into(),
        request.resource,
        "--operation".into(),
        request.operation,
        "--enabled".into(),
        request.enabled.to_string(),
    ];
    if request.enabled {
        let policy = request
            .policy
            .filter(|s| name(s))
            .ok_or("Choose a valid operation policy.")?;
        args.extend(["--policy".into(), policy]);
    }
    if let Some(id) = request.plan_id {
        if id.len() != 64 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("Invalid reviewed plan.".into());
        }
        args.extend(["--plan-id".into(), id]);
    }
    Ok((request.project_path, args))
}
#[cfg(windows)]
fn cli_command() -> Result<Command, String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| [dir.join("srijika.exe"), dir.join("srijika.cmd")])
        .find(|file| file.is_file())
        .map(Command::new)
        .ok_or_else(|| "Install the Srijika CLI and add it to PATH.".to_string())
}

#[cfg(not(windows))]
fn cli_command() -> Result<Command, String> {
    Ok(Command::new("srijika"))
}

#[tauri::command]
pub async fn edit_backend_operation(request: EditRequest) -> Result<Value, String> {
    let (project, args) = arguments(request)?;
    tauri::async_runtime::spawn_blocking(move || {
        // The Windows package-manager shim only receives validated tokens.
        let output = cli_command()?
            .env("SRIJIKA_STUDIO_PROJECT_ROOT", project)
            .args(args)
            .stdin(Stdio::null())
            .output()
            .map_err(|_| "Install the Srijika CLI and add it to PATH.")?;
        if output.stdout.len() > 96 * 1024 || output.stderr.len() > 16 * 1024 {
            return Err("Backend response exceeds the display limit.".into());
        }
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        serde_json::from_slice(&output.stdout)
            .map_err(|_| "Expected a JSON response from the backend CLI.".into())
    })
    .await
    .map_err(|_| "Backend task stopped unexpectedly.".to_string())?
}
