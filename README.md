# WarpBeam — Real-Time Encrypted P2P File, Clipboard & Code Teleport

**Live App:** [https://riya-mishra10.github.io/warpbeam/](https://riya-mishra10.github.io/warpbeam/)

Zero-server, real-time peer-to-peer file & live clipboard/code transfer built with raw **WebRTC `RTCDataChannel`**, adaptive backpressure framing, **PBKDF2 + AES-256-GCM** end-to-end encryption, **SHA-256** integrity verification, and an interactive 60fps orbital particle & throughput oscilloscope frontend.

## Key Engineering Highlights
- **Optimal Real-Time P2P Framing:** Binary 14-byte header + 64 KB chunking with `bufferedAmountLowThreshold` flow control (`192 KB` / `512 KB` watermarks) so multi-hundred-MB files stream at wire speed with flat memory usage.
- **Triple-Redundant Serverless Signaling:**
  1. `BroadcastChannel` (<1 ms same-device / twin-tab pairing)
  2. Zero-dependency **MQTT 3.1.1 over WSS** client (`wss://broker.emqx.io:8084/mqtt` + `wss://broker.hivemq.com:8884/mqtt`) for cross-device phone ↔ laptop pairing
  3. Manual Base64 **Serverless SDP Offer/Answer** fallback for airgapped / strict-NAT networks
- **Cryptographic Proof:** Optional shared passphrase derives a 256-bit AES-GCM session key with a live key fingerprint; every transferred file is verified end-to-end with SHA-256.
- **Live Synced Code & Clipboard Pad:** Real-time cursor typing pulse + encrypted snippet streaming over a dedicated low-latency control `RTCDataChannel`.

## Local Development & Tests
```bash
npm install
npm test
npm run dev
```
