// Package webpush sends a Web Push notification: message encryption (RFC 8291), VAPID (RFC 8292) and
// the request to the push service (RFC 8030), with the standard library only. It is the server half of
// @autumnsgrove/shell's push helpers.
package webpush

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"syscall"
	"time"
)

// ErrGone means the subscription no longer exists: delete it.
var ErrGone = errors.New("webpush: the subscription is gone")

const (
	recordSize = 4096
	// maxPlaintext is what fits the 4096 octets a push service must accept (RFC 8291 section 4).
	maxPlaintext = 3993
)

var b64 = base64.RawURLEncoding

// Key is one install's VAPID key pair. Browsers subscribe to its public half.
type Key struct {
	private *ecdsa.PrivateKey
	public  string
}

// GenerateKey makes a new private key, in the form ParseKey reads. Keep it secret and keep it:
// replacing it ends every subscription.
func GenerateKey() (string, error) {
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return "", fmt.Errorf("webpush: generate key: %w", err)
	}
	return b64.EncodeToString(k.Bytes()), nil
}

// ParseKey reads a private key made by GenerateKey.
func ParseKey(private string) (*Key, error) {
	raw, err := b64.DecodeString(private)
	if err != nil {
		return nil, errors.New("webpush: the private key is not base64url")
	}
	k, err := ecdsa.ParseRawPrivateKey(elliptic.P256(), raw)
	if err != nil {
		return nil, errors.New("webpush: the private key is not a P-256 key")
	}
	public, err := k.PublicKey.Bytes()
	if err != nil {
		return nil, fmt.Errorf("webpush: encode public key: %w", err)
	}
	return &Key{private: k, public: b64.EncodeToString(public)}, nil
}

// Public is the applicationServerKey the page subscribes with.
func (k *Key) Public() string { return k.public }

// Subscription is what a browser's PushSubscription.toJSON() gives.
type Subscription struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
}

// Validate checks a subscription before it is stored: it comes from a client.
func (s Subscription) Validate() error {
	_, _, _, err := s.parts()
	return err
}

func (s Subscription) parts() (endpoint *url.URL, public, auth []byte, err error) {
	endpoint, err = url.Parse(s.Endpoint)
	if err != nil || endpoint.Scheme != "https" || endpoint.Host == "" || endpoint.User != nil {
		return nil, nil, nil, errors.New("webpush: the endpoint must be an https address")
	}
	public, err = b64.DecodeString(s.Keys.P256dh)
	if err == nil {
		_, err = ecdh.P256().NewPublicKey(public)
	}
	if err != nil {
		return nil, nil, nil, errors.New("webpush: the subscription's key is not a P-256 point")
	}
	auth, err = b64.DecodeString(s.Keys.Auth)
	if err != nil || len(auth) != 16 {
		return nil, nil, nil, errors.New("webpush: the subscription's secret must be 16 bytes")
	}
	return endpoint, public, auth, nil
}

// Message is what the shell's push worker shows. URL is a path in the app, opened on a tap.
type Message struct {
	Title string `json:"title"`
	Body  string `json:"body,omitempty"`
	URL   string `json:"url,omitempty"`
	// Tag replaces an earlier notification that has the same tag.
	Tag string `json:"tag,omitempty"`
}

// Sender sends for one install.
type Sender struct {
	Key *Key
	// Subject tells the push service who is sending: an https or mailto address.
	Subject string
	// TTL is how long the service holds a message for a phone that is off. Zero means a day.
	TTL time.Duration
	// Client and Now are for tests. The default client refuses private addresses and redirects.
	Client *http.Client
	Now    func() time.Time
}

// publicOnly refuses to dial anything but a public address: the endpoint is data from a client.
func publicOnly(_, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil {
		return fmt.Errorf("webpush: read address: %w", err)
	}
	ip := ap.Addr().Unmap()
	// 100.64.0.0/10 is carrier-grade NAT, which is where a tailnet lives.
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) {
		return fmt.Errorf("webpush: %s is not a public address", ip)
	}
	return nil
}

var defaultClient = &http.Client{
	Timeout:       20 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: &http.Transport{
		DialContext:         (&net.Dialer{Timeout: 10 * time.Second, Control: publicOnly}).DialContext,
		ForceAttemptHTTP2:   true,
		TLSHandshakeTimeout: 10 * time.Second,
	},
}

// Send encrypts msg for one subscription and hands it to its push service. No error carries the
// endpoint: it is a capability to notify that device.
func (s *Sender) Send(ctx context.Context, sub Subscription, msg Message) error {
	endpoint, public, auth, err := sub.parts()
	if err != nil {
		return err
	}
	plain, err := json.Marshal(msg)
	if err != nil {
		return fmt.Errorf("webpush: encode message: %w", err)
	}
	if len(plain) > maxPlaintext {
		return fmt.Errorf("webpush: the message is %d bytes, the most is %d", len(plain), maxPlaintext)
	}
	ephemeral, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		return fmt.Errorf("webpush: generate key: %w", err)
	}
	salt := make([]byte, 16)
	_, _ = rand.Read(salt) // never fails
	body, err := encrypt(plain, public, auth, ephemeral, salt)
	if err != nil {
		return err
	}
	now := time.Now
	if s.Now != nil {
		now = s.Now
	}
	token, err := s.token(endpoint.Scheme+"://"+endpoint.Host, now())
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, sub.Endpoint, bytes.NewReader(body))
	if err != nil {
		return errors.New("webpush: build request")
	}
	ttl := s.TTL
	if ttl == 0 {
		ttl = 24 * time.Hour
	}
	req.Header.Set("Authorization", "vapid t="+token+", k="+s.Key.public)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", fmt.Sprintf("%d", int(ttl.Seconds())))
	client := s.Client
	if client == nil {
		client = defaultClient
	}
	res, err := client.Do(req)
	if err != nil {
		var ue *url.Error
		if errors.As(err, &ue) {
			err = ue.Err
		}
		return fmt.Errorf("webpush: reach %s: %w", endpoint.Host, err)
	}
	defer func() { _ = res.Body.Close() }()
	switch {
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		return ErrGone
	case res.StatusCode < 200 || res.StatusCode > 299:
		return fmt.Errorf("webpush: %s answered %d", endpoint.Host, res.StatusCode)
	}
	return nil
}

// token is the VAPID JWT (RFC 8292), signed ES256.
func (s *Sender) token(audience string, now time.Time) (string, error) {
	claims, err := json.Marshal(map[string]any{"aud": audience, "exp": now.Add(12 * time.Hour).Unix(), "sub": s.Subject})
	if err != nil {
		return "", fmt.Errorf("webpush: encode claims: %w", err)
	}
	signing := b64.EncodeToString([]byte(`{"typ":"JWT","alg":"ES256"}`)) + "." + b64.EncodeToString(claims)
	sum := sha256.Sum256([]byte(signing))
	r, sv, err := ecdsa.Sign(rand.Reader, s.Key.private, sum[:])
	if err != nil {
		return "", fmt.Errorf("webpush: sign: %w", err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	sv.FillBytes(sig[32:])
	return signing + "." + b64.EncodeToString(sig), nil
}

// encrypt is RFC 8291 with a single aes128gcm record (RFC 8188).
func encrypt(plain, uaPublic, auth []byte, as *ecdh.PrivateKey, salt []byte) ([]byte, error) {
	ua, err := ecdh.P256().NewPublicKey(uaPublic)
	if err != nil {
		return nil, fmt.Errorf("webpush: read the subscription's key: %w", err)
	}
	shared, err := as.ECDH(ua)
	if err != nil {
		return nil, fmt.Errorf("webpush: agree a secret: %w", err)
	}
	asPublic := as.PublicKey().Bytes()
	info := "WebPush: info\x00" + string(uaPublic) + string(asPublic)
	ikm, err := hkdf.Key(sha256.New, shared, auth, info, 32)
	if err != nil {
		return nil, fmt.Errorf("webpush: derive: %w", err)
	}
	cek, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
	if err != nil {
		return nil, fmt.Errorf("webpush: derive: %w", err)
	}
	nonce, err := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
	if err != nil {
		return nil, fmt.Errorf("webpush: derive: %w", err)
	}
	block, err := aes.NewCipher(cek)
	if err != nil {
		return nil, fmt.Errorf("webpush: cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("webpush: cipher: %w", err)
	}
	out := append([]byte{}, salt...)
	out = binary.BigEndian.AppendUint32(out, recordSize)
	out = append(out, byte(len(asPublic)))
	out = append(out, asPublic...)
	// 0x02 marks the last record.
	return gcm.Seal(out, nonce, append(plain[:len(plain):len(plain)], 2), nil), nil
}
