/- Independently maintained required theorem types. Review each change against the documented requirement. -/
open OpenSesame.RelayStorage

#require_theorem OpenSesame.RelayStorage.write_needs_write_credential :
    ∀ (r : Role) (t : Token) (_h : admits r t .write = true), r = .anon ∧ t = .write

#require_theorem OpenSesame.RelayStorage.reads_need_read_credential :
    ∀ (r : Role) (t : Token) (o : Op) (_ho : o ≠ .write) (_h : admits r t o = true),
    r = .anon ∧ t = .read

#require_theorem OpenSesame.RelayStorage.expired_never_listed :
    ∀ (window age : Nat) (_h : live age = false), listed window age = false

#require_theorem OpenSesame.RelayStorage.expired_never_read :
    ∀ (s : Session) (_h : live s.age = false), readable s = []

#require_theorem OpenSesame.RelayStorage.later_event_never_extends :
    ∀ (s : Session) (seq : Nat) (_h : live s.age = true), (append (some s) seq).age = s.age

#require_theorem OpenSesame.RelayStorage.restart_drops_old_events :
    ∀ (s : Session) (seq : Nat) (_h : live s.age = false), readable (append (some s) seq) = [seq]

#require_theorem OpenSesame.RelayStorage.stored_within_rate :
    ∀ (f : Facts) (_h : write f = 204), f.rate < 180

#require_theorem OpenSesame.RelayStorage.duplicate_never_stored :
    ∀ (f : Facts) (_hc : current f = true) (_ht : f.taken = true), write f ≠ 204

#require_theorem OpenSesame.RelayStorage.new_session_within_limits :
    ∀ (f : Facts) (_hc : current f = false) (_h : write f = 204),
    f.others < 200 ∧ (f.report = true → f.reports < 100 ∧ f.quota < 60) ∧
      (f.report = false → f.quota < 10)

#require_theorem OpenSesame.RelayStorage.session_cap_holds :
    ∀ (f : Facts) (_h : f.others ≤ 200), start f.others f ≤ 200
