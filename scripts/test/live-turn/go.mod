module opensesame/live-turn

go 1.27.5

require (
	github.com/pion/logging v0.2.4
	github.com/pion/turn/v5 v5.1.4
)

require (
	github.com/pion/dtls/v3 v3.1.16 // indirect
	github.com/pion/randutil v0.1.0 // indirect
	github.com/pion/stun/v4 v4.0.1 // indirect
	github.com/pion/transport/v5 v5.1.7 // indirect
	github.com/wlynxg/anet v0.0.5 // indirect
	golang.org/x/crypto v0.62.0 // indirect
	golang.org/x/sys v0.51.0 // indirect
)

replace golang.org/x/crypto => ./third_party/x-crypto
