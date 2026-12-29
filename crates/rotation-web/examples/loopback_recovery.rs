//! Test adapter for the Chrome suite. Only the runner HTTP and ciphertext
//! storage are simulated. The real executor chooses the next step on receipt
//! of each browser outcome. No network client and no password input.
use async_trait::async_trait;
use opensesame_rotation_web::{
    run_change_password, BlockedReason, CandidateHandle, CandidateVault, ChangePasswordRecipe,
    CredentialRef, ExtensionTransport, RunOutcome, StepChannel, StepError, StepOutcome,
    StepRequest,
};
use opensesame_session_observe::ControlLease;
use serde_json::{json, Value};
use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, Ordering};

struct Bridge {
    handle: String,
    promoted: AtomicBool,
}

fn exchange(request: &Value) -> Result<Value, StepError> {
    println!("{request}");
    io::stdout().flush().map_err(|_| StepError::Transport)?;
    let mut line = String::new();
    io::stdin()
        .read_line(&mut line)
        .map_err(|_| StepError::Transport)?;
    serde_json::from_str(&line).map_err(|_| StepError::Transport)
}

#[async_trait]
impl StepChannel for Bridge {
    async fn dispatch(&self, request: StepRequest) -> Result<StepOutcome, StepError> {
        let value = serde_json::to_value(request).map_err(|_| StepError::Transport)?;
        serde_json::from_value(exchange(&value)?).map_err(|_| StepError::Transport)
    }
}

#[async_trait]
impl CandidateVault for Bridge {
    async fn generate_candidate(&self) -> Result<CandidateHandle, BlockedReason> {
        let req = json!({"step":"generate_candidate","handle":self.handle});
        if exchange(&req).ok() != Some(json!({"outcome":"done"})) {
            return Err(BlockedReason::Transport);
        }
        Ok(CandidateHandle::new(self.handle.clone()))
    }

    async fn seal_and_await_backup(&self, _: &CandidateHandle) -> bool {
        let req = json!({"step":"seal_candidate","handle":self.handle});
        exchange(&req).ok() == Some(json!({"outcome":"sealed","backed_up":true}))
    }

    async fn promote(&self, _: &CandidateHandle) {
        let req = json!({"step":"promote_candidate","handle":self.handle});
        self.promoted.store(
            exchange(&req).ok() == Some(json!({"outcome":"done"})),
            Ordering::SeqCst,
        );
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    let mut args = std::env::args().skip(1);
    let url = args.next().expect("loopback change URL");
    assert!(url.starts_with("http://127.0.0.1:"));
    let confirmation = args.next().as_deref() == Some("true");
    let bridge = Bridge {
        handle: args.next().expect("synthetic handle"),
        promoted: AtomicBool::new(false),
    };
    let transport = ExtensionTransport::new(bridge, vec![]);
    let recipe = ChangePasswordRecipe::standard_form(url, confirmation);
    let report = run_change_password(
        &transport,
        transport.channel(),
        &recipe,
        &CredentialRef::new("current_password"),
        ControlLease::new(),
    )
    .await
    .expect("executor");
    let complete = report.outcome == RunOutcome::Completed
        && transport.channel().promoted.load(Ordering::SeqCst);
    println!("{}", json!({"completed":complete}));
}
