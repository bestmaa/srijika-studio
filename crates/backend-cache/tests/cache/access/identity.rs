use super::{each, policy, read};

#[test]
fn actor_tenant_route_and_scope_partition_same_record() {
    each(|c| {
        let base = policy("mark");
        let mut tenant = base.clone();
        tenant.record.tenant = "south".into();
        let mut policy_id = base.clone();
        policy_id.policy = "full".into();
        let mut route = base.clone();
        route.route = "orders.review".into();
        let cases = [base, tenant, policy_id, route, policy("lee")];
        for (i, scope) in cases.iter().enumerate() {
            let total = read(&c, 1, Some(scope.clone()), i as i32);
            assert_eq!(total, i as i64);
        }
        for (i, scope) in cases.into_iter().enumerate() {
            assert_eq!(read(&c, 2, Some(scope), 66), i as i64);
        }
    })
}
