// Shared by the offline recorder and the pipe-driven guest observer.
// Both wrappers always select the portfolio ELF shipped with this repository.
package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"syscall"
)

const expectedDigest = "8d9186ed5299c2d8e7440a558005479cfee39fbf0091d9765ff8f753230aa9d1"

var program = []struct {
	word uint32
	text string
}{
	{0xd2800020, "mov x0, #1"}, {0x100000e1, "adr x1, 0x4000d0"}, {0xd2801342, "mov x2, #154"}, {0xd2800808, "mov x8, #64"},
	{0xd4000001, "svc #0"}, {0xd2800000, "mov x0, #0"}, {0xd2800ba8, "mov x8, #93"}, {0xd4000001, "svc #0"},
}

type stackWord struct {
	Address string `json:"address"`
	Value   string `json:"value"`
}
type frame struct {
	PC          string            `json:"pc"`
	Instruction string            `json:"instruction"`
	Bytes       string            `json:"bytes"`
	Registers   map[string]string `json:"registers"`
	Stack       []stackWord       `json:"stack"`
	Stdout      string            `json:"stdout"`
}
type trace struct {
	Version   int     `json:"version"`
	Arch      string  `json:"arch"`
	ELFSHA256 string  `json:"elfSha256"`
	Source    string  `json:"source"`
	Frames    []frame `json:"frames"`
	ExitCode  int     `json:"exitCode"`
	Stdout    string  `json:"stdout"`
}

func hexword(v uint64) string { return fmt.Sprintf("0x%x", v) }
func observe(executable, source string, onStop func(frame) error) (trace, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	t := trace{Version: 1, Arch: "aarch64", Source: source}
	data, e := os.ReadFile(executable)
	if e != nil {
		return t, e
	}
	t.ELFSHA256 = fmt.Sprintf("%x", sha256.Sum256(data))
	if t.ELFSHA256 != expectedDigest {
		return t, fmt.Errorf("unexpected nova executable")
	}
	out, e := os.CreateTemp("/tmp", "nova-output-")
	if e != nil {
		return t, e
	}
	defer os.Remove(out.Name())
	defer out.Close()
	null, e := os.Open("/dev/null")
	if e != nil {
		return t, e
	}
	defer null.Close()
	cmd := exec.Command(executable)
	cmd.Env = []string{}
	cmd.Stdin = null
	cmd.Stdout = out
	cmd.Stderr = os.Stderr
	cmd.SysProcAttr = &syscall.SysProcAttr{Ptrace: true}
	if e = cmd.Start(); e != nil {
		return t, e
	}
	defer cmd.Process.Release()
	finished := false
	defer func() {
		if !finished {
			_ = cmd.Process.Kill()
			_, _ = cmd.Process.Wait()
		}
	}()
	pid := cmd.Process.Pid
	sawSyscallReturnTrap := false
	for i := 0; i <= len(program); i++ {
		var status syscall.WaitStatus
		for {
			_, e = syscall.Wait4(pid, &status, 0, nil)
			if e != syscall.EINTR {
				break
			}
		}
		if e != nil {
			return t, e
		}
		stdout, e := os.ReadFile(out.Name())
		if e != nil {
			return t, e
		}
		if i == len(program) {
			if !status.Exited() || status.ExitStatus() != 0 {
				return t, fmt.Errorf("unexpected final state %v", status)
			}
			finished = true
			t.ExitCode = status.ExitStatus()
			t.Stdout = string(stdout)
			return t, nil
		}
		if !status.Stopped() || status.StopSignal() != syscall.SIGTRAP {
			return t, fmt.Errorf("unexpected stop %v", status)
		}
		var r syscall.PtraceRegs
		if e = syscall.PtraceGetRegs(pid, &r); e != nil {
			return t, e
		}
		// Some ARM64 kernels report a second SIGTRAP at the return from svc,
		// before the following MOV actually executes. Keep one frame per instruction.
		if i == 6 && r.Pc == 0x4000c4 && !sawSyscallReturnTrap {
			if e = syscall.PtraceSingleStep(pid); e != nil {
				return t, e
			}
			sawSyscallReturnTrap = true
			i--
			continue
		}
		if r.Pc != uint64(0x4000b0+4*i) {
			return t, fmt.Errorf("unexpected PC %#x at step %d", r.Pc, i)
		}
		opcode := make([]byte, 4)
		if n, e := syscall.PtracePeekText(pid, uintptr(r.Pc), opcode); e != nil || n != len(opcode) {
			return t, fmt.Errorf("instruction read %d %v", n, e)
		}
		if binary.LittleEndian.Uint32(opcode) != program[i].word {
			return t, fmt.Errorf("unexpected instruction at %#x", r.Pc)
		}
		f := frame{PC: hexword(r.Pc), Instruction: program[i].text, Bytes: hex.EncodeToString(opcode), Stdout: string(stdout),
			Registers: map[string]string{"pc": hexword(r.Pc), "sp": hexword(r.Sp), "pstate": hexword(r.Pstate)}}
		for j, v := range r.Regs {
			f.Registers[fmt.Sprintf("x%d", j)] = hexword(v)
		}
		// Only argc, argv[0], argv terminator, and empty environment terminator.
		stack := make([]byte, 32)
		if n, e := syscall.PtracePeekData(pid, uintptr(r.Sp), stack); e != nil || n != len(stack) {
			return t, fmt.Errorf("stack read %d %v", n, e)
		}
		for j := 0; j < len(stack); j += 8 {
			f.Stack = append(f.Stack, stackWord{hexword(r.Sp + uint64(j)), hexword(binary.LittleEndian.Uint64(stack[j : j+8]))})
		}
		t.Frames = append(t.Frames, f)
		if onStop != nil {
			if e = onStop(f); e != nil {
				return t, e
			}
		}
		if e = syscall.PtraceSingleStep(pid); e != nil {
			return t, e
		}
	}
	return t, fmt.Errorf("incomplete trace")
}
