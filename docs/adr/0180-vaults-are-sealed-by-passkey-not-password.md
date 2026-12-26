# ADR 0180 — A new vault is sealed by a passkey, never a master password

- **Status:** Accepted — amended 2026-12-25. A password or a PIN never creates, seals, or opens a vault header. A legacy vault whose only seal is a password or a PIN is not unlocked; recreate it with a passkey. That destroys the vault on this device.
- **Date:** 2026-10-06
- **Deciders:** OpenSesame maintainers
- **Amended by:** [ADR 0232](0232-a-new-vault-is-one-page-and-a-password.md)
  (the first screen is still one page). ADR 0232 §2's password seal is
  withdrawn: a password does not unlock a vault.
- **Supplements:** ADR 0091 ([account exits and the unlock ceremony](0091-account-exits-and-unlock-ceremony.md)),
  ADR 0158 ([Settings rows act or are absent](0158-settings-rows-act-or-are-absent.md))

## Context

The unlock screen and Settings › Security offered three ordinary keys: a
passkey, a PIN and a master password. The master password is the one typed
secret a person can reuse, phish and lose to an offline attack on the
exported header, and it needs a strength meter, a reminder and a "forgot it"
story that a passkey does not. Products such as [Pocket ID](https://pocket-id.org/)
take the other road: the only way in is a passkey.

## Decision

1. **Nothing in the product creates or opens a vault with a password.**
   First-run sealing is a passkey. There is no Password tab, no strength
   meter, no unlock reminder, and no confirm field. The client CLI does not
   ask for a master password to create or open the device vault.
2. **Settings › Security never adds or changes one.** There is no password
   card and no "Use a password instead" alternative. The tutorial "Change
   the master password" and its `settings.master-password` target are gone.
3. **A password never opens a vault.** A header whose only seal is a
   password wrap is refused. The vault is recreated with a passkey, and
   that destroys the vault on this device. A passkey enrolled beside that
   wrap still opens the vault; the password wrap itself is not an unlock.
   A password saved on an item inside a vault is a different fact and stays.
4. **Test fixtures are the only password wrap.** `VaultStore.create`,
   `unlock`, `enrollPassword` and `changeMasterPassword` throw unless the
   test allowance is on. The CLI refuses before it would call them. A backup
   file may still ask for that file's own password (`vault verify`, `vault
   ls`, `vault import`); that prompt is not a vault seal.
5. **Vault-key rotation never creates a password.** A vault is re-keyed
   under a new passkey (the wrap is made, and the prompt answered, before
   any key changes). A password offered as the new seal is refused. A vault
   that already carries a password wrap is not unlocked with it.
6. **A PIN does not seal or open the header.** A host that cannot complete
   a passkey shows how to fix the host, or how to delete the vault. It does
   not offer a PIN wrap. A legacy vault whose only seal is a password or a
   PIN is recreated with a passkey, and that destroys the vault on this
   device. A code typed after a passkey (duress) is not a header wrap. A PIN
   record stored beside a passkey is auxiliary metadata: it is not an unlock
   tab, and it does not open the vault.

## Consequences

- **A PIN wrap is not an unlock.** A vault whose only seal is a PIN is
  recreated with a passkey, and that destroys the vault on this device.
  The tailnet-sync snapshot still omits a PIN wrap
  (`tailnet-sync/snapshot.ts`). A passkey is what opens the vault on a
  second device.
- **A fix found on the way.** Rotating the key re-sealed only the body, so a
  vault with any other sealed file (the tomb index at least) failed to unlock
  after a rotation. `rekeyTomb` now re-seals every file first, all-or-nothing.
- **A test fixture may still seal a password wrap.** `verify:tailnet-sync`
  can seed a device through the store, behind the test allowance. That is
  not a product unlock: the product refuses the header, and a person
  recreates the vault with a passkey. A PIN never travels.
- **No password unlock, including the CLI.** `opensesame-id` does not create
  or open the device vault with a password. A legacy password-wrapped vault
  is recreated with a passkey. `vault verify` and `vault ls` still read the
  backup file's own password, which is not a vault seal. Test fixtures may
  seal a password wrap only behind the test allowance.
- Browser journeys do not seal a vault with a password.
