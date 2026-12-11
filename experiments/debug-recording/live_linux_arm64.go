// Run inside the visitor's isolated Linux guest. Only accepts one-byte Step.
// The child is the distributed portfolio ELF, verified by observe() before exec.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
)

func main() {
	emit := json.NewEncoder(os.Stdout)
	onStop := func(f frame) error {
		if err := emit.Encode(struct {
			Frame frame `json:"frame"`
		}{f}); err != nil {
			return err
		}
		var command [1]byte
		if _, err := io.ReadFull(os.Stdin, command[:]); err != nil {
			return err
		}
		if command[0] != 's' {
			return fmt.Errorf("expected one step")
		}
		return nil
	}
	t, err := observe("/tmp/nova", "unkernel", onStop)
	if err != nil {
		_ = emit.Encode(map[string]string{"error": err.Error()})
		os.Exit(1)
	}
	if err = emit.Encode(struct {
		Exited   bool   `json:"exited"`
		ExitCode int    `json:"exitCode"`
		Stdout   string `json:"stdout"`
	}{true, t.ExitCode, t.Stdout}); err != nil {
		os.Exit(1)
	}
}
