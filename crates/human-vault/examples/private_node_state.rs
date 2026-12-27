//! Creates a private Node state for the native release check
//! (`scripts/audit/native-release-companion-artifact.mjs`).
//!
//! The worker opens a state only when the folder and its key file have the exact
//! private profile. On Windows that is an access list no Node call can set, so
//! the check asks the functions that define the profile to create both.
//!
//! Usage: `private_node_state <new-folder>`, with the key file's text on stdin.

#[cfg(unix)]
use opensesame_human_vault::root_protection::unix_private_files::{write_new, PrivateDirectory};
#[cfg(windows)]
use opensesame_human_vault::root_protection::windows_private_files::{write_new, PrivateDirectory};
use std::{
    io::{self, Read},
    path::{Path, PathBuf},
};

fn main() -> io::Result<()> {
    let folder = std::env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "name the new state folder"))?;
    let mut key = Vec::new();
    io::stdin().lock().take(128).read_to_end(&mut key)?;
    let state = PrivateDirectory::create_new(&folder)?;
    write_new(&state, Path::new("at-rest.key"), &key)
}
