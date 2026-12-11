// PID 1 in the isolated recorder image.
package main

import (
	"encoding/json"
	"fmt"
	"syscall"
)

func main() {
	var t trace
	e := syscall.Mount("tmpfs", "/tmp", "tmpfs", 0, "size=1m")
	if e == nil {
		t, e = observe("/nova", "QEMU · ARM64 Linux · ptrace single-step", nil)
	}
	if e != nil {
		fmt.Printf("RECORD_ERROR %s\n", e)
	} else {
		b, _ := json.Marshal(t)
		fmt.Printf("NOVA_TRACE %s\n", b)
	}
	syscall.Sync()
	syscall.Reboot(syscall.LINUX_REBOOT_CMD_POWER_OFF)
}
