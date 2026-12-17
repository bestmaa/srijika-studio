use super::{hash, matches};
#[tokio::test]
async fn accepts_existing_utf8_verifier_and_rejects_bad_values() {
    let expected = "56729d25c5e7cd490e92d37565d916f08071448bba9ffe59a7c096afbb046702bd61940db8d3a0c8410d7142c7258b35dafa61c86eef4d3636344ddb07f3caa3";
    let stored = format!("{}:{expected}", "0".repeat(48));
    assert!(matches("example only 🍋", &stored).await.unwrap());
    assert!(!matches("example only x", &stored).await.unwrap());
    assert!(!matches("example only 🍋", "bad").await.unwrap());
    assert!(hash("tiny").await.is_err());
    let verifier = hash("🍋🍋🍋🍋🍋🍋").await.unwrap();
    assert!(matches("🍋🍋🍋🍋🍋🍋", &verifier).await.unwrap());
}
