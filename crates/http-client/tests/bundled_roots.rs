//! A certificate authority installed on the machine is not trusted by our
//! clients. The control shows reqwest's own client does trust it, so a pass
//! here means the pinned roots did the refusing.
#![cfg(target_os = "linux")]

use std::{io::Write as _, sync::Arc};

use opensesame_transport_security::{provider, testkit::DisposableCa};
use rustls::pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer};
use tokio::io::{AsyncReadExt as _, AsyncWriteExt as _};

async fn serve(ca: &DisposableCa) -> u16 {
    let leaf = ca.issue_server("localhost");
    let dir = opensesame_transport_security::testkit::tempdir();
    let (cert, key) = leaf.write_to(dir.path());
    let chain = CertificateDer::pem_file_iter(cert)
        .unwrap()
        .collect::<Result<Vec<_>, _>>()
        .unwrap();
    let config = rustls::ServerConfig::builder_with_provider(provider())
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(chain, PrivateKeyDer::from_pem_file(key).unwrap())
        .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            tokio::spawn(answer(acceptor.clone(), tcp));
        }
    });
    port
}

async fn answer(acceptor: tokio_rustls::TlsAcceptor, tcp: tokio::net::TcpStream) {
    let Ok(mut tls) = acceptor.accept(tcp).await else {
        return;
    };
    let mut request = [0_u8; 4096];
    let _ = tls.read(&mut request).await;
    let _ = tls
        .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
        .await;
    let _ = tls.shutdown().await;
}

#[tokio::test]
#[expect(
    clippy::disallowed_methods,
    reason = "the control needs the constructor the rule forbids"
)]
async fn an_authority_installed_on_the_machine_is_refused() {
    let ca = DisposableCa::new("installed on this machine");
    let port = serve(&ca).await;
    let mut store = tempfile::NamedTempFile::new().unwrap();
    store.write_all(&ca.root_pem()).unwrap();
    // The only test in this binary, so no other thread reads the environment.
    std::env::set_var("SSL_CERT_FILE", store.path());
    let url = format!("https://localhost:{port}/");

    let _ = Arc::unwrap_or_clone(provider()).install_default();
    let control = reqwest::Client::builder().build().unwrap();
    assert_eq!(control.get(&url).send().await.unwrap().status(), 200);

    let refused = opensesame_http_client::client()
        .get(&url)
        .send()
        .await
        .unwrap_err();
    assert!(refused.is_connect(), "{refused:?}");
    assert!(
        format!("{refused:?}").contains("UnknownIssuer"),
        "{refused:?}"
    );
}
