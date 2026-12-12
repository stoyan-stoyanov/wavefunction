//go:build js && wasm

// A TLS client inside the browser's WebSocket. The relay only sees TLS records.
// The trust anchor comes from the desktop QR, never from the relay.
package main

import (
	"bufio"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"net"
	"syscall/js"
	"time"
)

func main() {
	js.Global().Set("startChannel", js.FuncOf(func(_ js.Value, args []js.Value) any {
		pin, socket, onOpen, onData := args[0].String(), args[1], args[2], args[3]
		go connect(pin, socket, onOpen, onData)
		return nil
	}))
	select {}
}

func connect(pin string, socket, onOpen, onData js.Value) {
	transport, pipe := net.Pipe()
	input := make(chan []byte, 32)
	requests := make(chan string, 8)
	done := make(chan struct{})
	fail := func() { transport.Close(); pipe.Close() }
	receive := js.FuncOf(func(_ js.Value, args []js.Value) any {
		array := js.Global().Get("Uint8Array").New(args[0].Get("data"))
		size := array.Get("byteLength").Int()
		if size < 1 || size > 32768 {
			fail()
			return nil
		}
		data := make([]byte, size)
		js.CopyBytesToGo(data, array)
		select {
		case input <- data:
		default:
			fail()
		}
		return nil
	})
	send := js.FuncOf(func(_ js.Value, args []js.Value) any {
		select {
		case requests <- args[0].String():
		default:
			fail()
		}
		return nil
	})
	closed := js.FuncOf(func(_ js.Value, _ []js.Value) any { fail(); return nil })
	socket.Set("onmessage", receive)
	socket.Call("addEventListener", "close", closed)
	defer func() {
		close(done)
		fail()
		socket.Set("onmessage", js.Null())
		socket.Call("removeEventListener", "close", closed)
		socket.Call("close")
		receive.Release()
		closed.Release()
		send.Release()
	}()
	go func() {
		for {
			select {
			case <-done:
				return
			case data := <-input:
				if _, err := transport.Write(data); err != nil {
					return
				}
			}
		}
	}()
	go func() {
		buf := make([]byte, 24576)
		for {
			n, err := transport.Read(buf)
			if err != nil || socket.Get("readyState").Int() != 1 {
				fail()
				return
			}
			data := js.Global().Get("Uint8Array").New(n)
			js.CopyBytesToJS(data, buf[:n])
			socket.Call("send", data)
		}
	}()
	client := tls.Client(pipe, &tls.Config{
		MinVersion: tls.VersionTLS13, MaxVersion: tls.VersionTLS13,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
		// The desktop has a self-signed certificate. Replace CA/hostname verification
		// with an exact SHA-256 certificate pin on every handshake.
		InsecureSkipVerify: true,
		VerifyConnection: func(c tls.ConnectionState) error {
			if len(c.PeerCertificates) == 1 && c.CurveID == tls.X25519MLKEM768 && c.CipherSuite == tls.TLS_AES_256_GCM_SHA384 {
				digest := sha256.Sum256(c.PeerCertificates[0].Raw)
				if hex.EncodeToString(digest[:]) == pin {
					return nil
				}
			}
			return errors.New("unrecognized desktop or TLS parameters")
		},
	})
	pipe.SetDeadline(time.Now().Add(15 * time.Second))
	if client.Handshake() != nil {
		return
	}
	pipe.SetDeadline(time.Time{})
	state := client.ConnectionState()
	binding, err := state.ExportKeyingMaterial("EXPORTER-Channel-Binding", []byte{}, 32)
	if err != nil {
		return
	}
	go func() {
		for {
			select {
			case <-done:
				return
			case msg := <-requests:
				if _, err := client.Write([]byte(msg + "\n")); err != nil {
					fail()
					return
				}
			}
		}
	}()
	onOpen.Invoke(send, hex.EncodeToString(binding))
	scanner := bufio.NewScanner(client)
	scanner.Buffer(nil, 384*1024)
	for scanner.Scan() {
		onData.Invoke(scanner.Text())
	}
}
