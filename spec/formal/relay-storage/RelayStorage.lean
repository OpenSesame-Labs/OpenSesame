import Lean.Elab.Command

/-! Access rules of the report store in `ops/vercel/telemetry/supabase.sql`. Times are whole seconds. -/
namespace OpenSesame.RelayStorage

inductive Role | anon | authenticated deriving DecidableEq, Repr
inductive Token | read | write | unknown | absent deriving DecidableEq, Repr
inductive Op | write | list | read deriving DecidableEq, Repr

/-- Only `anon` may call the three functions, and each needs its own credential. -/
def admits : Role → Token → Op → Bool
  | .anon, .write, .write | .anon, .read, .list | .anon, .read, .read => true
  | _, _, _ => false

def lifetime : Nat := 1800

/-- Strict: a session of exactly 30 minutes has expired. -/
def live (age : Nat) : Bool := decide (age < lifetime)

def listed (window age : Nat) : Bool := decide (age < min window 30 * 60)

structure Facts where
  rate : Nat          -- requests this address already made this minute
  age : Option Nat    -- age of the stored session with this id
  others : Nat        -- other live sessions
  reports : Nat       -- live sessions that are reports
  quota : Nat         -- sessions or reports this address already started
  report : Bool
  taken : Bool        -- the live session already holds this sequence number

def current (f : Facts) : Bool := f.age.any live

/-- The status code `relay_write` returns to an admitted caller. -/
def write (f : Facts) : Nat :=
  if f.rate + 1 > 180 then 429
  else if current f then (if f.taken then 409 else 204)
  else if f.others ≥ 200 then 429
  else if f.report && decide (f.reports ≥ 100) then 429
  else if f.quota + 1 > (if f.report then 60 else 10) then 429
  else 204

/-- What the store holds for one session id: its age and its sequence numbers. -/
structure Session where
  age : Nat
  held : List Nat
  deriving DecidableEq

def append (s : Option Session) (seq : Nat) : Session :=
  match s with
  | some x => if live x.age then ⟨x.age, x.held ++ [seq]⟩ else ⟨0, [seq]⟩
  | none => ⟨0, [seq]⟩

def readable (s : Session) : List Nat := if live s.age then s.held else []

theorem write_needs_write_credential (r : Role) (t : Token) (h : admits r t .write = true) :
    r = .anon ∧ t = .write := by cases r <;> cases t <;> simp_all [admits]

theorem reads_need_read_credential (r : Role) (t : Token) (o : Op) (ho : o ≠ .write)
    (h : admits r t o = true) : r = .anon ∧ t = .read := by
  cases r <;> cases t <;> cases o <;> simp_all [admits]

theorem expired_never_listed (window age : Nat) (h : live age = false) :
    listed window age = false := by
  simp only [live, listed, lifetime, decide_eq_false_iff_not] at *; omega

theorem expired_never_read (s : Session) (h : live s.age = false) : readable s = [] := by
  simp [readable, h]

theorem later_event_never_extends (s : Session) (seq : Nat) (h : live s.age = true) :
    (append (some s) seq).age = s.age := by simp [append, h]

theorem restart_drops_old_events (s : Session) (seq : Nat) (h : live s.age = false) :
    readable (append (some s) seq) = [seq] := by
  have h0 : live 0 = true := rfl
  simp [append, readable, h, h0]

theorem stored_within_rate (f : Facts) (h : write f = 204) : f.rate < 180 := by
  unfold write at h; split at h
  · simp at h
  · omega

theorem duplicate_never_stored (f : Facts) (hc : current f = true) (ht : f.taken = true) :
    write f ≠ 204 := by
  unfold write; split <;> simp_all

theorem new_session_within_limits (f : Facts) (hc : current f = false) (h : write f = 204) :
    f.others < 200 ∧ (f.report = true → f.reports < 100 ∧ f.quota < 60) ∧
      (f.report = false → f.quota < 10) := by
  unfold write at h
  cases hr : f.report <;> simp only [hc, hr] at h <;>
    (repeat' split at h) <;> simp_all <;> omega

def start (total : Nat) (f : Facts) : Nat :=
  if !current f && write f == 204 then total + 1 else total

theorem session_cap_holds (f : Facts) (h : f.others ≤ 200) : start f.others f ≤ 200 := by
  unfold start; split
  · rename_i hs
    simp only [Bool.and_eq_true, Bool.not_eq_true', beq_iff_eq] at hs
    have := (new_session_within_limits f hs.1 hs.2).1; omega
  · exact h

end OpenSesame.RelayStorage

open OpenSesame.RelayStorage

def flag (b : Bool) : String := if b then "1" else "0"
def row (xs : List String) : IO Unit := IO.println ("\t".intercalate xs)

def main : IO Unit := do
  for (r, rn) in [(Role.anon, "anon"), (.authenticated, "authenticated")] do
    for (t, tn) in [(Token.read, "read"), (.write, "write"), (.unknown, "unknown"), (.absent, "absent")] do
      for (o, on) in [(Op.write, "write"), (.list, "list"), (.read, "read")] do
        row ["access", rn, tn, on, flag (admits r t o)]
  for rate in [0, 179, 180] do
    for age in [none, some 0, some 1799, some 1800, some 1801] do
      for others in [100, 199, 200] do
        for reports in [99, 100] do
          for quota in [0, 9, 10, 59, 60] do
            for report in [false, true] do
              for taken in [false, true] do
                let f : Facts := ⟨rate, age, others, reports, quota, report, taken⟩
                if !taken || current f then
                  row ["write", toString rate, (age.map toString).getD "-", toString others,
                    toString reports, toString quota, flag report, flag taken, toString (write f)]
  for age in [0, 299, 300, 899, 900, 1799, 1800, 1801] do
    for window in [0, 5, 15, 30, 31, 100000] do
      row ["list", toString age, toString window, flag (listed window age)]
    let next := append (some ⟨age, [3, 7]⟩) 5
    row ["append", toString age, toString (readable ⟨age, [3, 7]⟩).length, toString next.age,
      toString (readable next).length]
