import { ConfigStore } from '../config.js';

export class WebhookExtension {
  constructor(private readonly store: ConfigStore) {}

  async notify(event: 'complete' | 'approval' | 'upload', title: string, body: string): Promise<void> {
    const cfg = this.store.get().webhook;
    if (!cfg.enabled || !cfg.url) return;
    if (event === 'complete' && !cfg.notifyOnComplete) return;
    if (event === 'approval' && !cfg.notifyOnApproval) return;
    if (event === 'upload' && !cfg.notifyOnUpload) return;

    try {
      if (cfg.type === 'bark') {
        const base = cfg.url.replace(/\/+$/, '');
        await fetch(`${base}/${encodeURIComponent(title)}/${encodeURIComponent(body)}`);
        return;
      }
      if (cfg.type === 'ntfy') {
        await fetch(cfg.url, {
          method: 'POST',
          headers: {
            Title: title,
            ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
          },
          body,
        });
        return;
      }
      if (cfg.type === 'feishu') {
        await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            msg_type: 'text',
            content: { text: `[BridgeDeck] ${title}\n${body}` },
          }),
        });
        return;
      }
      if (cfg.type === 'telegram') {
        await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: cfg.token || '',
            text: `<b>[BridgeDeck] ${title}</b>\n${body}`,
            parse_mode: 'HTML',
          }),
        });
        return;
      }
      // Generic webhook
      await fetch(cfg.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
        },
        body: JSON.stringify({ event, title, body, timestamp: new Date().toISOString() }),
      });
    } catch {
      // Never crash main flow on notification failure
    }
  }
}
