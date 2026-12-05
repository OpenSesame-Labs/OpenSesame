//! How a connection's owner kind is stored.

use opensesame_domain::ConnectionOwnerKind;

pub(crate) fn owner_kind_str(kind: ConnectionOwnerKind) -> &'static str {
    match kind {
        ConnectionOwnerKind::Individual => "individual",
        ConnectionOwnerKind::Organization => "organization",
        ConnectionOwnerKind::Project => "project",
        ConnectionOwnerKind::Service => "service",
        ConnectionOwnerKind::Workload => "workload",
        ConnectionOwnerKind::Device => "device",
    }
}

pub(crate) fn parse_owner_kind(raw: &str) -> ConnectionOwnerKind {
    match raw {
        "individual" => ConnectionOwnerKind::Individual,
        "project" => ConnectionOwnerKind::Project,
        "service" => ConnectionOwnerKind::Service,
        "workload" => ConnectionOwnerKind::Workload,
        "device" => ConnectionOwnerKind::Device,
        _ => ConnectionOwnerKind::Organization,
    }
}
