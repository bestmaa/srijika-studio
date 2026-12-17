pub fn identify(request: &crate::Request) -> Option<String> {
    let credential = request.headers.get("authorization")?;
    (credential == "Bearer demo").then(|| "staff".to_owned())
}

pub fn staff(call: &crate::Call) -> bool {
    call.actor.as_deref() == Some("staff")
}
