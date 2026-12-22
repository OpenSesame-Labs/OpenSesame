//! A loopback server standing in for a provider's host in tests.

use std::net::SocketAddr;

use super::Invoker;
use crate::egress::EgressRule;
use crate::tls::{build_client, TlsClientSpec};

/// The only port a credential is cleared for.
const HTTPS_PORT: u16 = 443;

impl Invoker {
    /// Test mode: dial the pinned loopback sockets for a request cleared for
    /// `https://host/` on 443, because a test listener cannot bind 443.
    ///
    /// Every fence still judges the provider's own host and port, as in
    /// [`Invoker::with_tls`]; only the socket the finished request is dialled
    /// at differs. A pin that is not entirely loopback gets no such
    /// allowance: it must match the requested port, as it always must.
    #[must_use]
    pub fn with_loopback_stand_in_for_tests(rules: Vec<EgressRule>, tls: &TlsClientSpec) -> Self {
        let judged = tls.pinned.clone();
        let judged = judged.map(|(host, addresses)| (host, judged_addresses(addresses)));
        Self::from_client(build_client(Some(tls)), rules, judged)
    }
}

/// Loopback pins as if they were on [`HTTPS_PORT`]; any other set as it is.
fn judged_addresses(mut addresses: Vec<SocketAddr>) -> Vec<SocketAddr> {
    if addresses.iter().all(|address| address.ip().is_loopback()) {
        for address in &mut addresses {
            address.set_port(HTTPS_PORT);
        }
    }
    addresses
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use super::*;
    use crate::egress::EGRESS_RULES;
    use crate::error::InvokeError;
    use crate::invoke::InvokeRequest;

    const HOST: &str = "api.github.com";

    fn invoker(address: &str) -> Invoker {
        let config =
            rustls::ClientConfig::builder_with_provider(opensesame_transport_security::provider())
                .with_safe_default_protocol_versions()
                .unwrap()
                .with_root_certificates(rustls::RootCertStore::empty())
                .with_no_client_auth();
        let address: SocketAddr = address.parse().unwrap();
        Invoker::with_loopback_stand_in_for_tests(
            EGRESS_RULES.to_vec(),
            &TlsClientSpec {
                config: Arc::new(config),
                server_name: None,
                pinned: Some((HOST.into(), vec![address])),
            },
        )
    }

    fn cleared(invoker: &Invoker, url: &str) -> bool {
        let request = InvokeRequest {
            provider_id: "github".into(),
            method: "GET".into(),
            url: url.into(),
            headers: Vec::new(),
            body: None,
            subject: None,
            actor: None,
        };
        match invoker.preflight(request) {
            Ok(_) => true,
            Err(InvokeError::EgressDenied { .. }) => false,
            Err(other) => panic!("{other}"),
        }
    }

    #[test]
    fn a_loopback_stand_in_is_judged_as_the_providers_own_https_port() {
        let stand_in = invoker("127.0.0.1:4443");
        assert!(cleared(&stand_in, "https://api.github.com/zen"));
        assert!(!cleared(&stand_in, "https://api.github.com:4443/zen"));
        assert!(!cleared(&stand_in, "https://evil.test/zen"));
    }

    #[test]
    fn an_address_off_this_machine_keeps_the_ordinary_pin() {
        let elsewhere = invoker("192.0.2.1:4443");
        assert!(!cleared(&elsewhere, "https://api.github.com/zen"));
    }
}
