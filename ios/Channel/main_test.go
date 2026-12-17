//go:build darwin && !ios

package main

import (
	"bufio"
	"context"
	"encoding/hex"
	"net"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"time"
)

// Go's test TLS server selects AES-128. Use the desktop's actual OpenSSL
// context instead, with a private socket pair and no network connection.
const desktop = `
import asyncio, hashlib, socket, sys
from wavefunction.remote_channel import Channel, identity, context, decode

async def main():
    reader, writer = await asyncio.open_connection(sock=socket.socket(fileno=3))
    class Stream:
        async def send(self, data):
            writer.write(data)
            await writer.drain()
        async def recv(self):
            return await reader.read(32768)
    keys = identity()
    ctx = context(keys)
    if sys.argv[1] == 'wrong cipher':
        ctx.set_tls13_ciphersuites(b'TLS_AES_128_GCM_SHA256')
    print(hashlib.sha256(decode(keys['cert'])).hexdigest(), flush=True)
    channel = Channel(Stream(), ctx)
    try:
        await channel.handshake('00' * 32)
    except Exception:
        print('rejected')
    else:
        print('accepted')
    finally:
        writer.close()

asyncio.run(main())
`

func TestDesktopAuthentication(t *testing.T) {
	for _, name := range []string{"valid", "wrong pin", "wrong secret", "wrong cipher"} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			fds, err := syscall.Socketpair(syscall.AF_UNIX, syscall.SOCK_STREAM, 0)
			if err != nil {
				t.Fatal(err)
			}
			client, server := os.NewFile(uintptr(fds[0]), "client"), os.NewFile(uintptr(fds[1]), "server")
			defer server.Close()
			stream, err := net.FileConn(client)
			client.Close()
			if err != nil {
				t.Fatal(err)
			}
			defer stream.Close()
			peer := exec.CommandContext(ctx, "../../backend/.venv/bin/python", "-c", desktop, name)
			peer.Stderr = os.Stderr
			peer.ExtraFiles = []*os.File{server}
			out, err := peer.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			if err = peer.Start(); err != nil {
				t.Fatal(err)
			}
			server.Close()
			scanner := bufio.NewScanner(out)
			scanner.Scan()
			pin, err := hex.DecodeString(scanner.Text())
			if err != nil || len(pin) != 32 {
				stream.Close()
				t.Fatalf("missing synthetic certificate: %v", peer.Wait())
			}
			secret := make([]byte, 32)
			if name == "wrong pin" {
				pin[0] ^= 1
			}
			if name == "wrong secret" {
				secret[0] ^= 1
			}
			ch := channel{ctx: ctx}
			result := ch.authenticate(stream, pin, secret)
			stream.Close()
			scanner.Scan()
			verdict := scanner.Text()
			if err := peer.Wait(); err != nil {
				t.Fatal(err)
			}
			if (result == nil) != (name == "valid") || (verdict == "accepted") != (name == "valid") {
				t.Fatalf("client error %v, desktop %q", result, verdict)
			}
		})
	}
}
