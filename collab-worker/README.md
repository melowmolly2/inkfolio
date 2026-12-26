# InkFolio E2EE Collaboration Relay (Cloudflare Durable Objects)

Minimal zero-knowledge WebSocket relay for InkFolio live rooms.

- All Yjs CRDT updates and cursor/awareness frames are encrypted client-side with **AES-256-GCM** using a random 256-bit room key stored solely inside the URL `#collab=...` fragment.
- The relay never sees, logs, or persists plaintext notes, keys, or user content.
- Uses Cloudflare WebSocket Hibernation (`DurableObjectState.acceptWebSocket`) so idle rooms cost practically nothing.

## Deploy

```bash
cd collab-worker
npx wrangler deploy
```

Copy the deployed `wss://<your-worker>.workers.dev` URL and paste it into InkFolio's **Live Share → Relay URL (optional)** field.
