// The Swift side serializes calls per connection. Close can interrupt any call.
package main

/*
#include <stdlib.h>
#include <stdint.h>
*/
import "C"

import (
	"bufio"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
	"unsafe"

	"github.com/coder/websocket"
)

const relay = "wss://relay.wavefunction.si/v1"
const origin = "https://remote.wavefunction.si"

type channel struct {
	ctx    context.Context
	cancel context.CancelFunc
	socket atomic.Pointer[websocket.Conn]
	conn   *tls.Conn
	lines  *bufio.Scanner
}

// Only opaque integers cross the ABI. No Go pointers are held by Swift.
var sessions sync.Map
var serial atomic.Uint64

//export WFCreate
func WFCreate() C.uint64_t {
	id := serial.Add(1)
	ctx, cancel := context.WithCancel(context.Background())
	sessions.Store(id, &channel{ctx: ctx, cancel: cancel})
	return C.uint64_t(id)
}

func lookup(id C.uint64_t) *channel {
	value, _ := sessions.Load(uint64(id))
	c, _ := value.(*channel)
	return c
}

//export WFClose
func WFClose(id C.uint64_t) {
	if value, ok := sessions.LoadAndDelete(uint64(id)); ok {
		c := value.(*channel)
		c.cancel()
		if socket := c.socket.Load(); socket != nil {
			go socket.CloseNow()
		}
	}
}

func (c *channel) join(route string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(c.ctx, 10*time.Second)
	defer cancel()
	ws, _, err := websocket.Dial(ctx, relay, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {origin}},
		HTTPClient: &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
	})
	if err != nil {
		return nil, err
	}
	c.socket.Store(ws)
	if ctx.Err() != nil {
		ws.CloseNow()
		return nil, ctx.Err()
	}
	ws.SetReadLimit(128)
	if err = ws.Write(ctx, websocket.MessageText, []byte("join "+route)); err != nil {
		return nil, err
	}
	kind, data, err := ws.Read(ctx)
	if err != nil || kind != websocket.MessageText || string(data) != "connected" {
		return nil, errors.New("desktop unavailable")
	}
	stream := websocket.NetConn(c.ctx, ws, websocket.MessageBinary)
	ws.SetReadLimit(32768)
	return stream, nil
}

// Match remote/channel/main.go and backend/src/wavefunction/remote_channel.py.
// Only the outer WebSocket uses the public CA store. The inner certificate
// is self-signed and is authenticated against the exact QR fingerprint.
func (c *channel) authenticate(stream net.Conn, pin, secret []byte) error {
	c.conn = tls.Client(stream, &tls.Config{
		MinVersion: tls.VersionTLS13, MaxVersion: tls.VersionTLS13,
		CurvePreferences:   []tls.CurveID{tls.X25519MLKEM768},
		InsecureSkipVerify: true, // Replaced by mandatory pin and parameter checks below.
		VerifyConnection: func(state tls.ConnectionState) error {
			if len(state.PeerCertificates) == 1 && state.CurveID == tls.X25519MLKEM768 && state.CipherSuite == tls.TLS_AES_256_GCM_SHA384 {
				digest := sha256.Sum256(state.PeerCertificates[0].Raw)
				if hmac.Equal(digest[:], pin) {
					return nil
				}
			}
			return errors.New("unrecognized desktop")
		},
	})
	if err := stream.SetDeadline(time.Now().Add(15 * time.Second)); err != nil {
		return err
	}
	if err := c.conn.HandshakeContext(c.ctx); err != nil {
		return err
	}
	state := c.conn.ConnectionState()
	binding, err := state.ExportKeyingMaterial("EXPORTER-Channel-Binding", []byte{}, 32)
	if err != nil {
		return err
	}
	proof := func(role string) []byte {
		m := hmac.New(sha256.New, secret)
		m.Write([]byte("wavefunction/v1/" + role + "/" + hex.EncodeToString(binding)))
		return m.Sum(nil)
	}
	c.lines = bufio.NewScanner(c.conn)
	c.lines.Buffer(nil, 384*1024)
	var hello struct{ Proof string }
	if !c.lines.Scan() || json.Unmarshal(c.lines.Bytes(), &hello) != nil {
		return errors.New("missing proof")
	}
	got, err := hex.DecodeString(hello.Proof)
	if err != nil || !hmac.Equal(got, proof("desktop")) {
		return errors.New("invalid proof")
	}
	msg, _ := json.Marshal(map[string]string{"proof": hex.EncodeToString(proof("browser"))})
	_, err = c.conn.Write(append(msg, '\n'))
	return err
}

//export WFConnect
func WFConnect(id C.uint64_t, route, pin, key *C.char) C.int {
	c := lookup(id)
	if c == nil {
		return -1
	}
	r := C.GoString(route)
	decoded, e1 := hex.DecodeString(r)
	p, e2 := hex.DecodeString(C.GoString(pin))
	k, e3 := hex.DecodeString(C.GoString(key))
	if e1 != nil || e2 != nil || e3 != nil || len(decoded) != 32 || len(p) != 32 || len(k) != 32 {
		return -1
	}
	stream, err := c.join(r)
	if err != nil {
		return 0
	}
	if c.authenticate(stream, p, k) != nil {
		return -1
	}
	return 1
}

// A nil request reads the initial challenge or the desktop confirmation.
// Only a single exchange can be in flight, just like the desktop protocol.
//
//export WFExchange
func WFExchange(id C.uint64_t, request *C.char, seconds C.int) *C.char {
	c := lookup(id)
	if c == nil || c.conn == nil || c.lines == nil {
		return nil
	}
	if c.conn.SetDeadline(time.Now().Add(time.Duration(seconds)*time.Second)) != nil {
		return nil
	}
	defer c.conn.SetDeadline(time.Time{})
	if request != nil {
		msg := []byte(C.GoString(request))
		if !json.Valid(msg) || len(msg) >= 32768 {
			return nil
		}
		if _, err := c.conn.Write(append(msg, '\n')); err != nil {
			return nil
		}
	}
	if !c.lines.Scan() || !json.Valid(c.lines.Bytes()) {
		return nil
	}
	return C.CString(c.lines.Text())
}

//export WFFree
func WFFree(s *C.char) { C.free(unsafe.Pointer(s)) }
func main()            {}
