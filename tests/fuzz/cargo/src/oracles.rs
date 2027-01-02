//! Security oracles shared by every harness.

use opensesame_domain::{CapabilitySet, Grant};
use serde_json::Value;

/// Words that make a field secret when its name ends in one. `tokenType` only
/// contains one, and stays readable.
const SECRET_KEY_ENDINGS: &[&str] = &[
    "password",
    "secret",
    "token",
    "authorization",
    "privatekey",
    "devicecode",
    "cookie",
];

pub fn assert_intersection_subset(a: &CapabilitySet, b: &CapabilitySet, inter: &CapabilitySet) {
    assert!(
        inter.is_subset_of(a),
        "intersection must be a subset of the left input"
    );
    assert!(
        inter.is_subset_of(b),
        "intersection must be a subset of the right input"
    );
}

pub fn assert_attenuation_did_not_widen(parent: &Grant, child: &Grant) {
    assert_eq!(
        child.organization_id, parent.organization_id,
        "child must stay in the parent organization"
    );
    assert!(
        child
            .actions
            .iter()
            .all(|a| parent.actions.iter().any(|p| p == a)),
        "child actions must be a subset of parent actions"
    );
    assert!(
        child
            .resources
            .iter()
            .all(|r| parent.resources.iter().any(|p| p == r)),
        "child resources must be a subset of parent resources"
    );
    // No audiences means any audience: a child may bring a list to a parent
    // without one, and may never drop the list its parent has.
    let (allowed, asked) = (&parent.constraints.audiences, &child.constraints.audiences);
    assert!(
        allowed.is_empty() || (!asked.is_empty() && asked.iter().all(|a| allowed.contains(a))),
        "child audiences must be a subset of parent audiences"
    );
    assert!(
        child.constraints.expires_at <= parent.constraints.expires_at,
        "child lifetime must not expand"
    );
    assert!(
        child.constraints.maximum_delegation_depth <= parent.constraints.maximum_delegation_depth,
        "child max depth must not expand"
    );
    assert!(
        !child.constraints.raw_credential_export || parent.constraints.raw_credential_export,
        "export privilege must not expand"
    );
    for (k, v) in &child.constraints.budgets {
        match parent.constraints.budgets.get(k) {
            Some(pv) if v <= pv => {}
            _ => panic!("budget {k} expanded or was not in the parent"),
        }
    }
}

pub fn assert_bindings_preserved(original: &Grant, decoded: &Grant) {
    assert_eq!(original.organization_id, decoded.organization_id);
    assert_eq!(original.issuer_principal_id, decoded.issuer_principal_id);
    assert_eq!(
        original.beneficiary_principal_id,
        decoded.beneficiary_principal_id
    );
    assert_eq!(original.actions, decoded.actions);
    assert_eq!(original.resources, decoded.resources);
    assert_eq!(
        original.constraints.audiences,
        decoded.constraints.audiences
    );
    assert_eq!(original.revoked_at, decoded.revoked_at);
}

pub fn assert_roundtrip_caps(set: &CapabilitySet) {
    let bytes = serde_json::to_vec(set).expect("encode CapabilitySet");
    let back: CapabilitySet = serde_json::from_slice(&bytes).expect("decode CapabilitySet");
    assert_eq!(set.canonicalize(), back.canonicalize());
    if let (Ok(a), Ok(b)) = (set.digest(), back.digest()) {
        assert_eq!(a, b);
    }
}

pub fn assert_no_secret_fields(value: &Value) {
    match value {
        Value::Object(map) => {
            for (k, v) in map {
                if is_secret_key(k) {
                    assert_eq!(
                        v,
                        &Value::String("[REDACTED]".into()),
                        "secret field {k} must be redacted"
                    );
                } else {
                    assert_no_secret_fields(v);
                }
            }
        }
        Value::Array(arr) => {
            for v in arr {
                assert_no_secret_fields(v);
            }
        }
        _ => {}
    }
}

/// Counted, because the text around a planted credential may repeat it as prose.
pub fn assert_redacted_text_hides(credential: &str, original: &str, redacted: &str) {
    let count = |text: &str| text.matches(credential).count();
    assert!(
        count(redacted) < count(original),
        "a credential must not survive: original={original:?} redacted={redacted:?}"
    );
}

/// A schema summary goes to agents and logs. It says that a value is there and
/// never what it is, so a field this list does not know needs a look first.
pub fn assert_summary_carries_no_value(summary: &Value) {
    const SAFE: &[&str] = &[
        "key",
        "sensitive",
        "required",
        "public",
        "has_resolver",
        "resolver_fn",
        "value_present",
    ];
    let items = summary["items"].as_array().expect("summary items");
    for field in items
        .iter()
        .filter_map(Value::as_object)
        .flat_map(|i| i.keys())
    {
        assert!(
            SAFE.contains(&field.as_str()),
            "schema_summary has an unreviewed field: {field}"
        );
    }
}

fn is_secret_key(key: &str) -> bool {
    let name = key.to_lowercase().replace(['_', '-', '.', ' '], "");
    SECRET_KEY_ENDINGS.iter().any(|word| name.ends_with(word))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{ClaimReplayInput, FuzzGrant};
    use crate::{fuzz_claim_replay, fuzz_env_spec, fuzz_kdbx_parse};
    use arbitrary::{Arbitrary, Unstructured};

    fn grant(audiences: &[&str]) -> Grant {
        let mut grant = FuzzGrant::arbitrary(&mut Unstructured::new(&[0; 64]))
            .expect("a grant of zeros")
            .into_grant();
        grant.constraints.audiences = audiences.iter().map(|a| (*a).to_owned()).collect();
        grant
    }

    #[test]
    fn a_field_is_secret_when_its_name_ends_in_a_secret_word() {
        for name in ["set-cookie", "Access_Token", "db.password", "privateKey"] {
            assert!(is_secret_key(name), "{name}");
        }
        for name in ["tokenType", "cookiekivqnh", "secretary"] {
            assert!(!is_secret_key(name), "{name}");
        }
    }

    #[test]
    fn a_child_may_bring_audiences_to_a_parent_without_any() {
        assert_attenuation_did_not_widen(&grant(&[]), &grant(&["a"]));
        assert_attenuation_did_not_widen(&grant(&["a", "b"]), &grant(&["a"]));
    }

    #[test]
    #[should_panic(expected = "child audiences")]
    fn a_child_that_drops_its_parents_audiences_is_caught() {
        assert_attenuation_did_not_widen(&grant(&["a"]), &grant(&[]));
    }

    #[test]
    #[should_panic(expected = "child audiences")]
    fn a_child_that_adds_an_audience_is_caught() {
        assert_attenuation_did_not_widen(&grant(&["a"]), &grant(&["a", "b"]));
    }

    #[test]
    fn a_claim_is_judged_against_the_clock_it_is_checked_with() {
        for (expires_secs, start_claimed) in [(1, false), (0, false), (-1, false), (1, true)] {
            fuzz_claim_replay(ClaimReplayInput {
                token: String::new(),
                expires_secs,
                now_secs: 0,
                start_claimed,
            });
        }
    }

    #[test]
    fn a_sensitive_item_without_a_value_is_no_leak() {
        fuzz_env_spec(
            br#"{"schema_path":".env.schema","parser":"env-spec","items":[{"key":"SECRET","sensitive":true,"required":true}]}"#,
        );
    }

    #[test]
    #[should_panic(expected = "unreviewed field: value")]
    fn a_summary_that_carries_a_value_is_caught() {
        assert_summary_carries_no_value(
            &serde_json::json!({"items": [{"key": "A", "value": "v"}]}),
        );
    }

    #[test]
    fn a_keepass_file_that_asks_for_much_work_is_not_opened() {
        let mut file = vec![0; 131];
        file[..8].copy_from_slice(&[0x03, 0xd9, 0xa2, 0x9a, 0x65, 0xfb, 0x4b, 0xb5]);
        file[123] = 3;
        fuzz_kdbx_parse(&file);
    }
}
