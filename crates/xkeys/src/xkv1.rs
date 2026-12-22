//! NATS curve keys (`SX…` seeds, `X…` public keys) and the `xkv1` envelope
//! `nats-server` seals auth-callout requests in: `"xkv1" || nonce (24) || box`.
//!
//! This is the server's wire format, not this crate's own bus E2EE. The nkey
//! text encoding is decoded by the `nkeys` crate; only the two encoders it keeps
//! private are written here.

use rand::{rand_core::UnwrapErr, rngs::SysRng, Rng as _};
use x25519_dalek::{PublicKey, StaticSecret};

use crate::nacl_box::{NaclBox, BOX_NONCE_LEN};
use crate::XkeysError;

/// The version prefix of every envelope.
pub const XKV1_PREFIX: &[u8] = b"xkv1";

const PREFIX_SEED: u8 = 18 << 3;
const PREFIX_CURVE: u8 = 23 << 3;

/// A curve key pair. The secret half is wiped on drop.
pub struct CurveKey {
    secret: StaticSecret,
}

impl CurveKey {
    #[must_use]
    pub fn generate() -> Self {
        Self {
            secret: StaticSecret::random_from_rng(&mut UnwrapErr(SysRng)),
        }
    }

    /// From a curve seed (`SX…`).
    ///
    /// # Errors
    ///
    /// [`XkeysError::MalformedNkey`] for bad text or a seed of another kind.
    pub fn from_seed(seed: &str) -> Result<Self, XkeysError> {
        match nkeys::decode_seed(seed) {
            Ok((PREFIX_CURVE, secret)) => Ok(Self {
                secret: StaticSecret::from(secret),
            }),
            _ => Err(XkeysError::MalformedNkey),
        }
    }

    /// The seed (`SX…`). Secret material.
    #[must_use]
    pub fn seed(&self) -> String {
        encode_nkey(
            &[PREFIX_SEED | PREFIX_CURVE >> 5, (PREFIX_CURVE & 31) << 3],
            self.secret.as_bytes(),
        )
    }

    /// The public key (`X…`).
    #[must_use]
    pub fn public_key(&self) -> String {
        encode_nkey(&[PREFIX_CURVE], PublicKey::from(&self.secret).as_bytes())
    }

    /// Seal `plaintext` to the peer's public key (`X…`) under a fresh nonce.
    ///
    /// # Errors
    ///
    /// [`XkeysError::MalformedNkey`] or [`XkeysError::WeakPublicKey`] for a bad
    /// peer key, [`XkeysError::Aead`] when the message cannot be encrypted.
    pub fn seal(&self, plaintext: &[u8], peer: &str) -> Result<Vec<u8>, XkeysError> {
        let mut nonce = [0u8; BOX_NONCE_LEN];
        UnwrapErr(SysRng).fill_bytes(&mut nonce);
        self.seal_with_nonce(plaintext, peer, &nonce)
    }

    fn seal_with_nonce(
        &self,
        plaintext: &[u8],
        peer: &str,
        nonce: &[u8; BOX_NONCE_LEN],
    ) -> Result<Vec<u8>, XkeysError> {
        let sealed = self.box_with(peer)?.seal(nonce, plaintext)?;
        Ok([XKV1_PREFIX, nonce, &sealed].concat())
    }

    /// Open an envelope sealed by the holder of the peer key (`X…`).
    ///
    /// # Errors
    ///
    /// As [`Self::seal`], and [`XkeysError::Truncated`] when the prefix or the
    /// nonce is missing.
    pub fn open(&self, envelope: &[u8], peer: &str) -> Result<Vec<u8>, XkeysError> {
        let (nonce, sealed) = envelope
            .strip_prefix(XKV1_PREFIX)
            .and_then(|rest| rest.split_first_chunk::<BOX_NONCE_LEN>())
            .ok_or(XkeysError::Truncated)?;
        self.box_with(peer)?.open(nonce, sealed)
    }

    fn box_with(&self, peer: &str) -> Result<NaclBox, XkeysError> {
        match nkeys::from_public_key(peer) {
            Ok((PREFIX_CURVE, key)) => NaclBox::new(&PublicKey::from(key), &self.secret),
            _ => Err(XkeysError::MalformedNkey),
        }
    }
}

/// `base32(prefix || key || crc16-xmodem little-endian)`, unpadded.
fn encode_nkey(prefix: &[u8], key: &[u8; 32]) -> String {
    let mut raw = zeroize::Zeroizing::new([prefix, key].concat());
    let crc = raw.iter().fold(0u16, |crc, byte| {
        (0..8).fold(crc ^ u16::from(*byte) << 8, |crc, _| {
            crc << 1 ^ if crc & 0x8000 == 0 { 0 } else { 0x1021 }
        })
    });
    raw.extend_from_slice(&crc.to_le_bytes());
    data_encoding::BASE32_NOPAD.encode(&raw)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The seed the `nkeys` crate checks against the Go library, and its public
    /// key. Split so a secret scanner does not read it as a live seed.
    const GO_SEED: [&str; 2] = [
        "SXAKIYZX2POLIHZ5W5YZEWVTH24NL",
        "EUETBW3TKIVYRSS3GNHFXO5D4JJZM",
    ];
    const GO_PUBLIC: &str = "XBUJMZHVOPQ2SK5VD3TY4VNBPVU2YFGRLK6EFPEPSMVDUYEBSROWZCEA";

    #[test]
    fn text_encoding_matches_the_go_library() {
        let key = CurveKey::from_seed(&GO_SEED.concat()).unwrap();
        assert_eq!(key.public_key(), GO_PUBLIC);
        assert_eq!(key.seed(), GO_SEED.concat());
        let fresh = CurveKey::generate();
        assert_eq!(
            nkeys::from_public_key(&fresh.public_key()).unwrap(),
            (PREFIX_CURVE, PublicKey::from(&fresh.secret).to_bytes())
        );
        assert_eq!(
            nkeys::decode_seed(&fresh.seed()).unwrap(),
            (PREFIX_CURVE, fresh.secret.to_bytes())
        );
    }

    /// Sealed by `nkeys` 0.4.5, the implementation this module replaced, so a
    /// change to the bytes `nats-server` reads or writes fails here.
    #[test]
    fn envelope_matches_the_nkeys_implementation() {
        const SEALED: [u8; 31] = [
            0xc2, 0xe6, 0x56, 0xf0, 0x6e, 0xb0, 0x4c, 0xb0, 0xd6, 0x3a, 0xa7, 0x84, 0xf3, 0x64,
            0x6f, 0xd7, 0xac, 0xcc, 0xcf, 0xfb, 0x2b, 0x34, 0x72, 0xe8, 0xf1, 0xee, 0x1f, 0x48,
            0x9d, 0xc0, 0x66,
        ];
        let nonce: [u8; 24] = std::array::from_fn(|i| u8::try_from(i).unwrap());
        let sender = CurveKey::from_seed(&GO_SEED.concat()).unwrap();
        let recipient = CurveKey {
            secret: StaticSecret::from([7u8; 32]),
        };
        let envelope = sender
            .seal_with_nonce(b"eyJ.request.sig", &recipient.public_key(), &nonce)
            .unwrap();
        assert_eq!(envelope, [b"xkv1", nonce.as_slice(), &SEALED].concat());
        assert_eq!(
            recipient.open(&envelope, GO_PUBLIC).unwrap(),
            b"eyJ.request.sig"
        );
        assert_eq!(
            recipient.open(&envelope[..27], GO_PUBLIC),
            Err(XkeysError::Truncated)
        );
        assert_eq!(
            recipient.open(&envelope[4..], GO_PUBLIC),
            Err(XkeysError::Truncated)
        );
    }

    #[test]
    fn other_key_kinds_and_bad_text_are_refused() {
        let account = nkeys::KeyPair::new_account();
        assert!(CurveKey::from_seed(&account.seed().unwrap()).is_err());
        assert!(CurveKey::from_seed("SX").is_err());
        let key = CurveKey::generate();
        for peer in [account.public_key().as_str(), "not a key", ""] {
            assert_eq!(key.seal(b"x", peer), Err(XkeysError::MalformedNkey));
        }
    }
}
