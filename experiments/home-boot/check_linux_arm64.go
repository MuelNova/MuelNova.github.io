// Build as /init alongside /home-boot on a disposable ARM64 Linux volume.
package main

import (
	"bufio"
	"bytes"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func check(step bool) error {
	cmd := exec.Command("/home-boot")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	defer cmd.Process.Kill()
	r := bufio.NewScanner(stdout)
	expect := func(prefix string) []string {
		if !r.Scan() {
			panic("missing " + prefix)
		}
		l := strings.Fields(r.Text())
		if len(l) != 3 || l[0] != prefix || len(l[1]) != 16 || len(l[2]) != 72 {
			panic(r.Text())
		}
		return l
	}
	first := expect("B0")
	addr, err := strconv.ParseUint(first[1], 16, 64)
	if err != nil || addr == 0 || addr%4096 != 0 {
		return fmt.Errorf("invalid address")
	}
	proc := fmt.Sprintf("/proc/%d/task/%d/children", cmd.Process.Pid, cmd.Process.Pid)
	p, err := os.ReadFile(proc)
	if err != nil {
		return err
	}
	status, err := os.ReadFile("/proc/" + strings.TrimSpace(string(p)) + "/status")
	if err != nil {
		return err
	}
	if !bytes.Contains(status, []byte("State:\tT (stopped)")) {
		return fmt.Errorf("child not stopped")
	}
	b, err := hex.DecodeString(first[2])
	if err != nil {
		return err
	}
	if string(b[:9]) != "Muel Nova" || b[35] != 120 {
		return fmt.Errorf("wrong defaults")
	}
	for i := range b {
		b[i] = 0
	}
	copy(b, []byte("Hello, sky"))
	b[32] = 0x12
	b[33] = 0x34
	b[34] = 0xbc
	b[35] = 17
	data := hex.EncodeToString(b)
	checkReply := func(kind string) {
		v := expect(kind)
		if v[1] != first[1] || v[2] != data {
			panic("bad readback")
		}
	}
	fmt.Fprintln(stdin, "w"+data)
	checkReply("M0")
	fmt.Fprintln(stdin, "r")
	checkReply("M0")
	if step {
		fmt.Fprintln(stdin, "s")
		checkReply("B1")
		status, err = os.ReadFile("/proc/" + strings.TrimSpace(string(p)) + "/status")
		if err != nil || !bytes.Contains(status, []byte("State:\tT (stopped)")) {
			return fmt.Errorf("second stop missing")
		}
		b[35] = 0
		data = hex.EncodeToString(b)
		fmt.Fprintln(stdin, "w"+data)
		checkReply("M1")
	}
	io.WriteString(stdin, "c\n")
	checkReply("D2")
	return cmd.Wait()
}
func main() {
	if len(os.Args) == 2 && os.Args[1] == "bridge" {
		cmd := exec.Command("/home-boot")
		cmd.Stdin, cmd.Stdout, cmd.Stderr = os.Stdin, os.Stdout, os.Stderr
		if err := cmd.Run(); err != nil {
			fmt.Println("HOME_EXIT 1")
		} else {
			fmt.Println("HOME_EXIT 0")
		}
		syscall.Reboot(syscall.LINUX_REBOOT_CMD_POWER_OFF)
		return
	}
	go func() {
		time.Sleep(25 * time.Second)
		fmt.Println("HOME_TIMEOUT")
		syscall.Reboot(syscall.LINUX_REBOOT_CMD_POWER_OFF)
	}()
	defer func() {
		if err := recover(); err != nil {
			fmt.Println("HOME_FAIL", err)
		}
		syscall.Reboot(syscall.LINUX_REBOOT_CMD_POWER_OFF)
	}()
	if err := syscall.Mount("proc", "/proc", "proc", 0, ""); err != nil {
		panic(err)
	}
	if err := check(true); err != nil {
		panic(err)
	}
	if err := check(false); err != nil {
		panic(err)
	}
	fmt.Println("HOME_OK two SIGSTOPs, mapped writes, readback, step and direct continue")
}
