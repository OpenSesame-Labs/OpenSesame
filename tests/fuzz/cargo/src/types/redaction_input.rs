//! Log text with one planted credential, for the scrubber.

use arbitrary::{Arbitrary, Result, Unstructured};

use super::{bounded_text, FuzzStr, MAX_VEC};

#[derive(Clone, Debug)]
pub struct RedactionInput {
    pub fields: Vec<(String, String)>,
    pub secret_keys: Vec<String>,
    /// Any text with `credential` in the middle of it.
    pub text: String,
    /// Shaped as its scheme sends it: the scrubber leaves prose alone.
    pub credential: String,
}

fn credential(u: &mut Unstructured<'_>, alphabet: &[u8], min: usize) -> Result<String> {
    (0..u.int_in_range(min..=48)?)
        .map(|_| Ok(char::from(*u.choose(alphabet)?)))
        .collect()
}

impl<'a> Arbitrary<'a> for RedactionInput {
    fn arbitrary(u: &mut Unstructured<'a>) -> Result<Self> {
        let n = u.int_in_range(0..=MAX_VEC)?;
        let mut fields = Vec::with_capacity(n);
        for _ in 0..n {
            fields.push((FuzzStr::arbitrary(u)?.0, FuzzStr::arbitrary(u)?.0));
        }
        let secrets = ["password", "access_token", "refresh_token", "client_secret"];
        let k = u.int_in_range(0..=secrets.len())?;
        const BASE64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        const TOKEN68: &[u8] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~+/";
        let scheme = *u.choose(&["Basic", "basic", "Bearer", "BEArER", "DPoP"])?;
        let credential = if scheme.eq_ignore_ascii_case("basic") {
            credential(u, BASE64, 16)?
        } else {
            credential(u, TOKEN68, 20)?
        };
        let quote = *u.choose(&["", "\"", "'", "\\\""])?;
        let (before, after) = (bounded_text(u, 80)?, bounded_text(u, 80)?);
        Ok(Self {
            fields,
            secret_keys: secrets.iter().take(k).map(|s| (*s).to_string()).collect(),
            text: format!("{before} {scheme} {quote}{credential}{quote} {after}"),
            credential,
        })
    }
}
