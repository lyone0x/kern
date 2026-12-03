package toolcall

import (
	"github.com/lyone0x/kern/internal/agent"
	"github.com/lyone0x/kern/internal/appstate"
)

// Pure-core tests answer the same probe as an idle desktop. Runtime callers
// always supply the real desktop session and its asynchronous editor boundary.
func testRunner(store *appstate.Store) Runner {
	s := agent.NewSession(store.Dir())
	s.Ask = func(p agent.Probe) { s.Answer(p.ID, agent.Human{Kind: "unopened"}) }
	return Runner{Store: store, Agent: s}
}
