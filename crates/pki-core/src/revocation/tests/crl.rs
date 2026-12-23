use super::*;

#[test]
fn a_crl_round_trips_its_number_window_and_serials() {
    let root = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    let der = build_crl(
        &root.certificate_pem,
        &root.key,
        &entries(),
        42,
        now,
        now + Duration::days(7),
    )
    .unwrap();
    let facts = parse_crl(&der).unwrap();
    assert_eq!(facts.crl_number, 42);
    assert_eq!(facts.this_update, now);
    assert_eq!(facts.next_update, Some(now + Duration::days(7)));
    assert_eq!(
        facts.serials,
        ["0102030405060708090a0b0c0d0e0f10", "aabbccdd"]
    );
    verify_crl(&der, &root.certificate_pem).unwrap();
}

#[test]
fn an_empty_crl_is_still_a_valid_signed_list() {
    let root = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    let der = build_crl(
        &root.certificate_pem,
        &root.key,
        &[],
        1,
        now,
        now + Duration::days(1),
    )
    .unwrap();
    assert_eq!(parse_crl(&der).unwrap().serials.len(), 0);
    verify_crl(&der, &root.certificate_pem).unwrap();
    let pem = crl_to_pem(&der);
    assert!(pem.starts_with("-----BEGIN X509 CRL-----"));
    assert_eq!(
        x509::parse_pem_blocks(&pem, x509::LABEL_CRL, 1).unwrap()[0],
        der
    );
}

#[test]
fn adversarial_a_tampered_crl_fails_verification() {
    let root = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    let mut der = build_crl(
        &root.certificate_pem,
        &root.key,
        &entries(),
        7,
        now,
        now + Duration::days(1),
    )
    .unwrap();
    let position = der.len() / 4;
    der[position] ^= 0xff;
    assert!(verify_crl(&der, &root.certificate_pem).is_err());
}

#[test]
fn adversarial_a_crl_from_another_authority_fails_verification() {
    let first = root();
    let second = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    let der = build_crl(
        &first.certificate_pem,
        &first.key,
        &entries(),
        1,
        now,
        now + Duration::days(1),
    )
    .unwrap();
    assert_eq!(
        verify_crl(&der, &second.certificate_pem).unwrap_err(),
        PkiError::SignatureInvalid
    );
}

#[test]
fn adversarial_crl_building_refuses_bad_windows_reasons_and_serials() {
    let root = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    assert_eq!(
        build_crl(&root.certificate_pem, &root.key, &[], 1, now, now).unwrap_err(),
        PkiError::InvalidValidity
    );
    let bad_reason = vec![RevokedEntry {
        serial_hex: "01".into(),
        revoked_at: now,
        reason_code: 7,
    }];
    assert_eq!(
        build_crl(
            &root.certificate_pem,
            &root.key,
            &bad_reason,
            1,
            now,
            now + Duration::days(1)
        )
        .unwrap_err(),
        PkiError::CrlBuild
    );
    let bad_serial = vec![RevokedEntry {
        serial_hex: "zz".into(),
        revoked_at: now,
        reason_code: 0,
    }];
    assert_eq!(
        build_crl(
            &root.certificate_pem,
            &root.key,
            &bad_serial,
            1,
            now,
            now + Duration::days(1)
        )
        .unwrap_err(),
        PkiError::CrlBuild
    );
}

#[test]
fn adversarial_hostile_crl_bytes_never_panic() {
    for hostile in [
        Vec::new(),
        vec![0x00],
        vec![0x30, 0x82, 0xff, 0xff],
        vec![0xffu8; 4096],
    ] {
        assert!(parse_crl(&hostile).is_err());
    }
    let huge = vec![0x41u8; MAX_REVOCATION_BYTES + 1];
    assert_eq!(parse_crl(&huge).unwrap_err(), PkiError::TooLarge);
}

/// The documented size limit, spelled out so a changed constant is noticed.
const FOUR_MIB: usize = 4_194_304;

#[test]
fn a_message_is_too_large_only_past_four_mebibytes() {
    let issuer = root().certificate_pem;
    let at_limit = vec![0x41u8; FOUR_MIB];
    assert_eq!(parse_crl(&at_limit).unwrap_err(), PkiError::CrlParse);
    assert_eq!(
        verify_crl(&at_limit, &issuer).unwrap_err(),
        PkiError::CrlParse
    );
    assert_eq!(
        parse_ocsp_request(&at_limit).unwrap_err(),
        PkiError::OcspParse
    );
    assert_eq!(
        parse_ocsp_response(&at_limit).unwrap_err(),
        PkiError::OcspParse
    );
    let over = vec![0x41u8; FOUR_MIB + 1];
    assert_eq!(parse_crl(&over).unwrap_err(), PkiError::TooLarge);
    assert_eq!(verify_crl(&over, &issuer).unwrap_err(), PkiError::TooLarge);
    assert_eq!(parse_ocsp_request(&over).unwrap_err(), PkiError::TooLarge);
    assert_eq!(parse_ocsp_response(&over).unwrap_err(), PkiError::TooLarge);
}

#[test]
fn a_crl_takes_one_hundred_thousand_entries_and_no_more() {
    let root = root();
    let now = OffsetDateTime::now_utc();
    // An empty window is refused after the count, so nothing has to be signed.
    let refusal = |count| {
        let entries = vec![entries()[0].clone(); count];
        build_crl(&root.certificate_pem, &root.key, &entries, 1, now, now).unwrap_err()
    };
    assert_eq!(refusal(100_000), PkiError::InvalidValidity);
    assert_eq!(refusal(100_001), PkiError::TooLarge);
}

#[test]
fn every_assigned_reason_reaches_the_list_as_its_own_code() {
    let root = root();
    let now = OffsetDateTime::now_utc().replace_nanosecond(0).unwrap();
    let codes = [0u8, 1, 2, 3, 4, 5, 6, 8, 9, 10];
    let entries: Vec<_> = codes
        .iter()
        .map(|&reason_code| RevokedEntry {
            serial_hex: format!("{:02x}", reason_code + 1),
            revoked_at: now,
            reason_code,
        })
        .collect();
    let der = build_crl(
        &root.certificate_pem,
        &root.key,
        &entries,
        1,
        now,
        now + Duration::days(1),
    )
    .unwrap();
    let (_, crl) = parse_x509_crl(&der).unwrap();
    let written: Vec<u8> = crl
        .iter_revoked_certificates()
        .map(|revoked| revoked.reason_code().map_or(0, |(_, code)| code.0))
        .collect();
    assert_eq!(written, codes);
}

/// A CRL that `rcgen` signs directly, for values `build_crl` cannot express.
fn crl_numbered(number: &[u8]) -> Vec<u8> {
    let root = root();
    let now = OffsetDateTime::now_utc();
    let issuer = Issuer::from_ca_cert_pem(&root.certificate_pem, root.key.rcgen()).unwrap();
    let params = CertificateRevocationListParams {
        this_update: now,
        next_update: now + Duration::days(1),
        crl_number: SerialNumber::from_slice(number),
        issuing_distribution_point: None,
        revoked_certs: Vec::new(),
        key_identifier_method: KeyIdMethod::Sha256,
    };
    params.signed_by(&issuer).unwrap().der().to_vec()
}

#[test]
fn a_crl_number_fills_eight_bytes_and_a_ninth_is_refused() {
    let widest = parse_crl(&crl_numbered(&u64::MAX.to_be_bytes())).unwrap();
    assert_eq!(widest.crl_number, u64::MAX);
    let nine = [1, 0, 0, 0, 0, 0, 0, 0, 0];
    assert_eq!(
        parse_crl(&crl_numbered(&nine)).unwrap_err(),
        PkiError::CrlParse
    );
}

#[test]
fn a_crl_names_its_issuer_by_the_identifier_in_the_issuer_certificate() {
    use x509_parser::extensions::ParsedExtension;

    // An imported authority need not derive its identifier the way this engine does.
    let key = keys::generate(KeyAlgorithm::EcdsaP256).unwrap();
    let mut params = rcgen::CertificateParams::new(Vec::<String>::new()).unwrap();
    params.is_ca = rcgen::IsCa::Ca(rcgen::BasicConstraints::Unconstrained);
    params.key_usages = vec![
        rcgen::KeyUsagePurpose::KeyCertSign,
        rcgen::KeyUsagePurpose::CrlSign,
    ];
    params.key_identifier_method = KeyIdMethod::PreSpecified(vec![7; 20]);
    let certificate = params.self_signed(key.rcgen()).unwrap().pem();
    let now = OffsetDateTime::now_utc();
    let der = build_crl(&certificate, &key, &[], 1, now, now + Duration::days(1)).unwrap();
    let (_, crl) = parse_x509_crl(&der).unwrap();
    let named = crl
        .extensions()
        .iter()
        .find_map(|extension| match extension.parsed_extension() {
            ParsedExtension::AuthorityKeyIdentifier(authority) => authority
                .key_identifier
                .as_ref()
                .map(|identifier| identifier.0.to_vec()),
            _ => None,
        });
    assert_eq!(named, Some(vec![7; 20]));
}
