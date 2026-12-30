package webpush

import (
	"context"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func dec(t testing.TB, s string) []byte {
	t.Helper()
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// The worked example from RFC 8291, section 5 and appendix A: values this package did not produce.
const (
	rfcPlain     = "When I grow up, I want to be a watermelon"
	rfcAuth      = "BTBZMqHH6r4Tts7J_aSIgg"
	rfcUAPublic  = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"
	rfcASPrivate = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
	rfcSalt      = "DGv6ra1nlYgDCS1FRnbzlw"
	rfcBody      = "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
)

func TestEncryptMatchesRFC8291(t *testing.T) {
	private, err := ecdh.P256().NewPrivateKey(dec(t, rfcASPrivate))
	if err != nil {
		t.Fatal(err)
	}
	got, err := encrypt([]byte(rfcPlain), dec(t, rfcUAPublic), dec(t, rfcAuth), private, dec(t, rfcSalt))
	if err != nil {
		t.Fatal(err)
	}
	if s := base64.RawURLEncoding.EncodeToString(got); s != rfcBody {
		t.Fatalf("got %s", s)
	}
}

func key(t *testing.T) *Key {
	t.Helper()
	private, err := GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	k, err := ParseKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func TestParseKey(t *testing.T) {
	if got := len(dec(t, key(t).Public())); got != 65 {
		t.Fatalf("public key is %d bytes", got)
	}
	for _, bad := range []string{"", "!!!", "AAAA"} {
		if _, err := ParseKey(bad); err == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
}

func subscription(endpoint string) Subscription {
	var s Subscription
	s.Endpoint = endpoint
	s.Keys.P256dh, s.Keys.Auth = rfcUAPublic, rfcAuth
	return s
}

func TestSend(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		gone   bool
		ok     bool
	}{
		{"happy", http.StatusCreated, false, true},
		{"bad subscription is gone", http.StatusGone, true, false},
		{"bad unknown subscription", http.StatusNotFound, true, false},
		{"sad service is down", http.StatusServiceUnavailable, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var seen *http.Request
			var body []byte
			srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				seen = r.Clone(context.Background())
				body, _ = io.ReadAll(r.Body)
				w.WriteHeader(tc.status)
			}))
			defer srv.Close()
			k := key(t)
			now := time.Unix(1_800_000_000, 0)
			s := &Sender{Key: k, Subject: "https://example.test", Client: srv.Client(), Now: func() time.Time { return now }}
			err := s.Send(t.Context(), subscription(srv.URL+"/push/abc"), Message{Title: "Water the plants"})
			if (err == nil) != tc.ok || errors.Is(err, ErrGone) != tc.gone {
				t.Fatalf("got %v", err)
			}
			if seen.Header.Get("Content-Encoding") != "aes128gcm" || seen.Header.Get("TTL") == "" {
				t.Fatalf("headers %v", seen.Header)
			}
			if strings.Contains(string(body), "plants") {
				t.Fatal("the message went out unencrypted")
			}
			checkVAPID(t, seen.Header.Get("Authorization"), k, srv.URL, now)
		})
	}
}

// checkVAPID verifies the token the way a push service would.
func checkVAPID(t *testing.T, header string, k *Key, audience string, now time.Time) {
	t.Helper()
	token, public, ok := strings.Cut(strings.TrimPrefix(header, "vapid t="), ", k=")
	parts := strings.Split(token, ".")
	if !ok || public != k.Public() || len(parts) != 3 {
		t.Fatalf("authorization %q", header)
	}
	var claims struct {
		Aud, Sub string
		Exp      int64
	}
	if err := json.Unmarshal(dec(t, parts[1]), &claims); err != nil {
		t.Fatal(err)
	}
	if claims.Aud != audience || claims.Sub != "https://example.test" || claims.Exp <= now.Unix() || claims.Exp > now.Add(24*time.Hour).Unix() {
		t.Fatalf("claims %+v", claims)
	}
	pub, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), dec(t, public))
	if err != nil {
		t.Fatal(err)
	}
	sig := dec(t, parts[2])
	sum := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if len(sig) != 64 || !ecdsa.Verify(pub, sum[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("bad signature")
	}
}

func TestSendRefuses(t *testing.T) {
	s := &Sender{Key: key(t), Subject: "https://example.test"}
	long := Message{Title: strings.Repeat("x", 4000)}
	if err := s.Send(t.Context(), subscription("https://push.example.test/a"), long); err == nil {
		t.Error("an oversized message was accepted")
	}
	for _, endpoint := range []string{"", "http://push.example.test/a", "https://user@push.example.test/a", "/a"} {
		if err := subscription(endpoint).Validate(); err == nil {
			t.Errorf("%q was accepted", endpoint)
		}
	}
	bad := subscription("https://push.example.test/a")
	bad.Keys.P256dh = "AAAA"
	if err := bad.Validate(); err == nil {
		t.Error("a bad key was accepted")
	}
}

// A subscription is data from a browser, so the sender must not be steered at this machine or its network.
func TestDefaultClientRefusesPrivateAddresses(t *testing.T) {
	for _, addr := range []string{"127.0.0.1:443", "[::1]:443", "10.0.0.1:443", "192.168.1.1:443", "100.100.1.1:443", "169.254.1.1:443", "0.0.0.0:443"} {
		if err := publicOnly("tcp", addr, nil); err == nil {
			t.Errorf("%s was allowed", addr)
		}
	}
	if err := publicOnly("tcp", "93.184.216.34:443", nil); err != nil {
		t.Error(err)
	}
}

func FuzzSubscriptionValidate(f *testing.F) {
	f.Add("https://push.example.test/a", rfcUAPublic, rfcAuth)
	f.Add("http://x", "", "")
	f.Fuzz(func(_ *testing.T, endpoint, p256dh, auth string) {
		var s Subscription
		s.Endpoint, s.Keys.P256dh, s.Keys.Auth = endpoint, p256dh, auth
		_ = s.Validate()
	})
}
