use uuid::Uuid;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) struct Version {
    pub space: Uuid,
    pub revision: Uuid,
}
impl Version {
    pub fn fresh() -> Self {
        Self {
            space: Uuid::new_v4(),
            revision: Uuid::nil(),
        }
    }
    pub fn advance(&mut self) {
        self.revision = Uuid::new_v4();
    }
}
