# AI model credentials

Platform admins register profiles at `/admin/ai/models`:

- Company dropdown (OpenAI, Anthropic via OpenRouter, Google Gemini, Groq, …) autofills the chat-completions endpoint  
- One API key per company unlocks that company’s full model catalog  
- Display name is the company credential label   
- Internal profile slug is generated server-side (not an API secret)  
- API key entered in the UI, encrypted at rest (`AI_MODEL_SECRETS_KEY` or `NEXTAUTH_SECRET`); never returned in full (last4 only)  
- Custom / self-hosted keeps freeform endpoint + per-stage model id for OpenAI-compatible hosts
