pub(super) fn cookie(token: &str, age: i64, local_http: bool) -> String {
    let secure = if local_http { "" } else { "; Secure" };
    format!("sj_session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={age}{secure}")
}

#[cfg(test)]
#[test]
fn only_explicit_local_http_relaxes_secure() {
    let ended = "sj_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0";
    assert_eq!(cookie("", 0, false), format!("{ended}; Secure"));
    assert_eq!(cookie("", 0, true), ended);
    let started = "sj_session=sample; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800";
    assert_eq!(cookie("sample", 28800, false), format!("{started}; Secure"));
    assert_eq!(cookie("sample", 28800, true), started);
}
