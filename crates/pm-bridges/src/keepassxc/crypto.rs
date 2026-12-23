//! `NaCl` `box` for the keepassxc-protocol: X25519 + XSalsa20-Poly1305.
//!
//! Three keypairs exist in the protocol, and conflating them is the classic
//! way to get this wrong:
//!
//! | keypair | who makes it | lifetime | what it does |
//! |---|---|---|---|
//! | **host key** | this bridge | one process | encrypts the session |
//! | **client key** | the extension | one browser session | encrypts the session |
//! | **identification key** | the extension | forever | proves "I was approved once" |
//!
//! Only the first two ever encrypt anything. The identification key's public
//! half is the sole thing persisted (C5) and is compared, never used to
//! decrypt — a quirk of the protocol, noted in its own spec.
//!
//! No AEAD is hand-rolled here: [`opensesame_xkeys::nacl_box`] is the
//! implementation, over `x25519-dalek` and `RustCrypto`'s `crypto_secretbox`,
//! and it never enters the daemon's dependency tree (C4).

use opensesame_xkeys::nacl_box::NaclBox;
use rand::{rand_core::UnwrapErr, rngs::SysRng, Rng as _};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::keepassxc::proto::{decode_b64, encode_b64, NONCE_LEN};
use crate::BridgeError;

/// The extension-side secret key type, re-exported so code standing in for a
/// client does not need its own `x25519-dalek` dependency.
pub type ClientSecretKey = StaticSecret;

/// This process's ephemeral session keypair.
pub struct HostKeys {
    secret: StaticSecret,
    public: PublicKey,
}

impl HostKeys {
    /// Generate a fresh session keypair from the OS CSPRNG.
    #[must_use]
    pub fn generate() -> Self {
        Self::from_secret(StaticSecret::random_from_rng(&mut UnwrapErr(SysRng)))
    }

    /// Deterministic constructor — tests only, so a handshake can be pinned.
    #[must_use]
    pub fn from_secret_bytes(bytes: [u8; 32]) -> Self {
        Self::from_secret(StaticSecret::from(bytes))
    }

    fn from_secret(secret: StaticSecret) -> Self {
        let public = PublicKey::from(&secret);
        Self { secret, public }
    }

    #[must_use]
    pub fn public_b64(&self) -> String {
        encode_b64(self.public.as_bytes())
    }

    /// The shared box with a peer's public key.
    ///
    /// # Errors
    ///
    /// Returns an error when the peer key is not valid base64, is not 32 bytes,
    /// or has small order.
    pub fn box_with(&self, peer_public_b64: &str) -> Result<SessionBox, BridgeError> {
        client_box(&self.secret, peer_public_b64)
    }
}

/// An established `NaCl` box between the host key and one client key.
pub struct SessionBox {
    inner: NaclBox,
}

impl SessionBox {
    /// Open a base64 box under a base64 nonce.
    ///
    /// # Errors
    ///
    /// Returns an error for malformed inputs or failed authenticated decryption.
    pub fn open(&self, message_b64: &str, nonce_b64: &str) -> Result<Vec<u8>, BridgeError> {
        let nonce = fixed::<NONCE_LEN>(nonce_b64)?;
        let ciphertext = decode_b64(message_b64, None)?;
        self.inner
            .open(&nonce, &ciphertext)
            .map_err(|_| BridgeError::Protocol("box did not open".into()))
    }

    /// Seal `plaintext` under a base64 nonce, returning base64 ciphertext.
    ///
    /// # Errors
    ///
    /// Returns an error for a malformed nonce or failed authenticated encryption.
    pub fn seal(&self, plaintext: &[u8], nonce_b64: &str) -> Result<String, BridgeError> {
        let nonce = fixed::<NONCE_LEN>(nonce_b64)?;
        let ciphertext = self
            .inner
            .seal(&nonce, plaintext)
            .map_err(|_| BridgeError::Protocol("box could not be sealed".into()))?;
        Ok(encode_b64(&ciphertext))
    }
}

/// Exactly `N` bytes from base64.
fn fixed<const N: usize>(b64: &str) -> Result<[u8; N], BridgeError> {
    decode_b64(b64, Some(N))?
        .try_into()
        .map_err(|_| BridgeError::Protocol("unexpected length".into()))
}

/// A fresh 24-byte nonce, base64 encoded.
#[must_use]
pub fn random_nonce_b64() -> String {
    let mut nonce = [0u8; NONCE_LEN];
    UnwrapErr(SysRng).fill_bytes(&mut nonce);
    encode_b64(&nonce)
}

/// A fresh client-side keypair — used by the test harness and by anything
/// that needs to play the extension's role.
#[must_use]
pub fn generate_client_keys() -> (ClientSecretKey, String) {
    let HostKeys { secret, public } = HostKeys::generate();
    (secret, encode_b64(public.as_bytes()))
}

/// Build the client half of a session box. The mirror of
/// [`HostKeys::box_with`], for code standing in for the extension.
///
/// # Errors
///
/// Returns an error when the host key is not valid base64, is not 32 bytes, or
/// has small order.
pub fn client_box(
    secret: &ClientSecretKey,
    host_public_b64: &str,
) -> Result<SessionBox, BridgeError> {
    let peer = PublicKey::from(fixed::<32>(host_public_b64)?);
    let inner = NaclBox::new(&peer, secret)
        .map_err(|_| BridgeError::Protocol("peer key has small order".into()))?;
    Ok(SessionBox { inner })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keepassxc::proto::increment_nonce_b64;

    #[test]
    fn a_box_round_trips_between_two_parties() {
        let host = HostKeys::generate();
        let (client_secret, client_public) = generate_client_keys();

        let host_side = host.box_with(&client_public).unwrap();
        let client_side = client_box(&client_secret, &host.public_b64()).unwrap();

        let nonce = random_nonce_b64();
        let sealed = client_side
            .seal(br#"{"action":"get-databasehash"}"#, &nonce)
            .unwrap();
        let opened = host_side.open(&sealed, &nonce).unwrap();
        assert_eq!(opened, br#"{"action":"get-databasehash"}"#);

        // The reply travels under the incremented nonce, as the protocol says.
        let reply_nonce = increment_nonce_b64(&nonce).unwrap();
        let sealed_reply = host_side.seal(b"{\"hash\":\"x\"}", &reply_nonce).unwrap();
        assert_eq!(
            client_side.open(&sealed_reply, &reply_nonce).unwrap(),
            b"{\"hash\":\"x\"}"
        );
        // …and only under that nonce.
        assert!(client_side.open(&sealed_reply, &nonce).is_err());
    }

    #[test]
    fn a_third_party_cannot_open_the_box() {
        let host = HostKeys::generate();
        let (_client_secret, client_public) = generate_client_keys();
        let (_other_secret, other_public) = generate_client_keys();

        let good = host.box_with(&client_public).unwrap();
        let wrong = host.box_with(&other_public).unwrap();

        let nonce = random_nonce_b64();
        let sealed = good.seal(b"secret-bearing frame", &nonce).unwrap();
        assert!(wrong.open(&sealed, &nonce).is_err());
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        let host = HostKeys::generate();
        let (_s, client_public) = generate_client_keys();
        let session = host.box_with(&client_public).unwrap();
        let nonce = random_nonce_b64();
        let sealed = session.seal(b"payload", &nonce).unwrap();

        let mut raw = decode_b64(&sealed, None).unwrap();
        raw[0] ^= 0x01;
        assert!(session.open(&encode_b64(&raw), &nonce).is_err());
    }

    #[test]
    fn malformed_inputs_are_errors_not_panics() {
        let host = HostKeys::generate();
        assert!(host.box_with("not base64!!").is_err());
        assert!(host.box_with(&encode_b64(&[0u8; 8])).is_err());
        assert!(host.box_with(&encode_b64(&[0u8; 32])).is_err());

        let (_s, public) = generate_client_keys();
        let session = host.box_with(&public).unwrap();
        assert!(session.open("****", &random_nonce_b64()).is_err());
        assert!(session.open(&encode_b64(b"short"), "bad-nonce").is_err());
        assert!(session.seal(b"x", &encode_b64(&[0u8; 8])).is_err());
    }

    #[test]
    fn deterministic_host_keys_are_stable() {
        let a = HostKeys::from_secret_bytes([7u8; 32]);
        let b = HostKeys::from_secret_bytes([7u8; 32]);
        assert_eq!(a.public_b64(), b.public_b64());
        assert_ne!(
            a.public_b64(),
            HostKeys::from_secret_bytes([8u8; 32]).public_b64()
        );
    }

    #[test]
    fn random_nonces_are_the_right_width_and_differ() {
        let a = random_nonce_b64();
        let b = random_nonce_b64();
        assert_eq!(decode_b64(&a, Some(NONCE_LEN)).unwrap().len(), NONCE_LEN);
        assert_ne!(a, b);
    }
}
