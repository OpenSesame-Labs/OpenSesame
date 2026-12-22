//! `NaCl` `crypto_box` (X25519 + XSalsa20-Poly1305) for peers whose wire format
//! requires it: the `KeePassXC` browser protocol and the NATS `xkv1` envelope.
//!
//! Nothing here is a new construction. `NaCl` defines the box as
//! `crypto_secretbox` under `HSalsa20(X25519(sk, pk), 0)`; the Diffie-Hellman is
//! `x25519-dalek` and the rest is `RustCrypto`'s `crypto_secretbox`. The
//! `crypto_box` crate composes the same two pieces, but no release of it accepts
//! a `curve25519-dalek` fixed for RUSTSEC-2026-0620.

use crypto_secretbox::aead::{Aead, KeyInit};
use crypto_secretbox::{Kdf, Key, Nonce, XSalsa20Poly1305};
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroize;

use crate::XkeysError;

/// Width of a box nonce in bytes.
pub const BOX_NONCE_LEN: usize = 24;

/// The box shared by one secret key and one peer. The derived key is wiped on
/// drop.
pub struct NaclBox {
    secretbox: XSalsa20Poly1305,
}

impl NaclBox {
    /// `crypto_box_beforenm`.
    ///
    /// # Errors
    ///
    /// [`XkeysError::WeakPublicKey`] when the peer key has small order, so that
    /// the shared secret would be the same for every secret key. libsodium
    /// refuses those keys too.
    pub fn new(peer: &PublicKey, secret: &StaticSecret) -> Result<Self, XkeysError> {
        let shared = secret.diffie_hellman(peer);
        if !shared.was_contributory() {
            return Err(XkeysError::WeakPublicKey);
        }
        let mut key = XSalsa20Poly1305::kdf(
            Key::from_slice(shared.as_bytes()),
            crypto_secretbox::aead::generic_array::GenericArray::from_slice(&[0u8; 16]),
        );
        let secretbox = XSalsa20Poly1305::new(&key);
        key.as_mut_slice().zeroize();
        Ok(Self { secretbox })
    }

    /// `crypto_box_easy`: the 16-byte tag, then the ciphertext.
    ///
    /// # Errors
    ///
    /// [`XkeysError::Aead`] when the message cannot be encrypted.
    pub fn seal(
        &self,
        nonce: &[u8; BOX_NONCE_LEN],
        plaintext: &[u8],
    ) -> Result<Vec<u8>, XkeysError> {
        self.secretbox
            .encrypt(Nonce::from_slice(nonce), plaintext)
            .map_err(|_| XkeysError::Aead)
    }

    /// `crypto_box_open_easy`.
    ///
    /// # Errors
    ///
    /// [`XkeysError::Aead`] when the box is truncated or does not authenticate.
    pub fn open(&self, nonce: &[u8; BOX_NONCE_LEN], sealed: &[u8]) -> Result<Vec<u8>, XkeysError> {
        self.secretbox
            .decrypt(Nonce::from_slice(nonce), sealed)
            .map_err(|_| XkeysError::Aead)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The published `crypto_box` 0.9.1 vector (from PHP Sodium Compat), so the
    // bytes on the wire are the ones that crate and libsodium produce.
    const ALICE: &str = "68f208412d8dd5db9d0c6d18512e86f0ec75665ab841372d57b042b27ef89d4c";
    const ALICE_PUBLIC: &str = "ac3a70ba35df3c3fae427a7c72021d68f2c1e044040b75f17313c0c8b5d4241d";
    const BOB: &str = "b581fb5ae182a16f603f39270d4e3b95bc008310b727a11dd4e784a0044d461b";
    const BOB_PUBLIC: &str = "e8980c86e032f1eb2975052e8d65bddd15c3b59641174ec9678a53789d92c754";
    const NONCE: &str = "69696ee955b62b73cd62bda875fc73d68219e0036b7a0b37";
    const PLAINTEXT: &str = "be075fc53c81f2d5cf141316ebeb0c7b5228c52a4c62cbd44b66849b64244ffc\
        e5ecbaaf33bd751a1ac728d45e6c61296cdc3c01233561f41db66cce314adb31\
        0e3be8250c46f06dceea3a7fa1348057e2f6556ad6b1318a024a838f21af1fde\
        048977eb48f59ffd4924ca1c60902e52f0a089bc76897040e082f93776384864\
        5e0705";
    const SEALED: &str = "c03f27d188ef650cd12936913137bb17ed4c98c2648939e2e1d2e855470a7b8c\
        632cabfd5ab3b3c2d313dc8c9ecf5da173e1f9c318cdef1dced6d2519e695085\
        e6b5c401a2bd5331442986c7076d412625497c4cb2fd94c6f103961033b2c930\
        d7e82e0341f29d3879bd6ab9d881ea3a1f365d634e653c6e171aac7fc1e76934\
        d23be6f04a54010808dbf0f9bd30f63b68d026";

    fn bytes(hex: &str) -> Vec<u8> {
        let digits: Vec<u8> = hex
            .chars()
            .filter_map(|c| c.to_digit(16))
            .map(|d| u8::try_from(d).unwrap())
            .collect();
        digits.chunks(2).map(|p| p[0] << 4 | p[1]).collect()
    }

    fn array<const N: usize>(hex: &str) -> [u8; N] {
        bytes(hex).try_into().unwrap()
    }

    fn pair() -> (NaclBox, NaclBox) {
        let (alice, bob) = (
            StaticSecret::from(array::<32>(ALICE)),
            StaticSecret::from(array::<32>(BOB)),
        );
        (
            NaclBox::new(&PublicKey::from(&bob), &alice).unwrap(),
            NaclBox::new(&PublicKey::from(&alice), &bob).unwrap(),
        )
    }

    #[test]
    fn known_answer_matches_libsodium() {
        for (secret, public) in [(ALICE, ALICE_PUBLIC), (BOB, BOB_PUBLIC)] {
            let secret = StaticSecret::from(array::<32>(secret));
            assert_eq!(PublicKey::from(&secret).as_bytes(), &array::<32>(public));
        }
        let (alice, bob) = pair();
        let nonce = array(NONCE);
        let sealed = alice.seal(&nonce, &bytes(PLAINTEXT)).unwrap();
        assert_eq!(sealed, bytes(SEALED));
        assert_eq!(bob.open(&nonce, &sealed).unwrap(), bytes(PLAINTEXT));
    }

    #[test]
    fn every_flipped_byte_truncation_and_wrong_nonce_is_refused() {
        let (alice, bob) = pair();
        let nonce = array(NONCE);
        let sealed = alice.seal(&nonce, b"payload").unwrap();
        for index in 0..sealed.len() {
            let mut hostile = sealed.clone();
            hostile[index] ^= 1;
            assert_eq!(bob.open(&nonce, &hostile), Err(XkeysError::Aead));
            assert_eq!(bob.open(&nonce, &sealed[..index]), Err(XkeysError::Aead));
        }
        assert_eq!(bob.open(&[0; 24], &sealed), Err(XkeysError::Aead));
    }

    #[test]
    fn small_order_peer_keys_are_refused() {
        let secret = StaticSecret::from([7u8; 32]);
        let mut one = [0u8; 32];
        one[0] = 1;
        for weak in [[0u8; 32], one] {
            assert_eq!(
                NaclBox::new(&PublicKey::from(weak), &secret).err(),
                Some(XkeysError::WeakPublicKey)
            );
        }
    }
}
