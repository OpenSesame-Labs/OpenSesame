# ADR 0235 — A new website login works with one copy

- **Status:** Accepted
- **Date:** 2026-12-27
- **Relates to:** [ADR 0174](0174-the-pepper-is-the-persons-and-passwords-are-produced-by-one-facade.md) and [ADR 0232](0232-a-new-vault-is-one-page-and-a-password.md)

## Decision

The Pages editor starts a new account with a complete password. It keeps the
freshly generated password unless the person replaces it. The first tutorial
uses that suggestion directly. Someone who already has a login can type the
current password instead.

This changes the default in ADR 0174 only for new account forms in Pages.
The shared password factory, generation rules and password production stay
the same. Opening an existing account or returning to an unfinished draft
preserves the person's choices.

## Consequences

A person who can unlock the vault can use the whole password by default.
Someone who wants to keep part of a password outside the vault can still
choose **Password options → Include pepper**. They must supply that part on
the website every time. OpenSesame never asks for it or stores it.

The optional tutorial explains this choice. Existing partial passwords
still show the saved-part warning and the controls for copying each part.
