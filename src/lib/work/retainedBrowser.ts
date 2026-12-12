import 'server-only';
import { browserWorkerCall } from '@/lib/ai/tools/browserClient';

type Session = { kind: 'login'; sessionId: string } | { kind: 'form'; sessionId: string; revision: number };
type Interaction = { action: 'frame' | 'close' } | { action: 'input'; input: unknown };

/** The owning workflow authorizes the viewer and resolves the handle on every request. */
export function interactWithRetainedBrowser<T>(session: Session, interaction: Interaction): Promise<T> {
  const { sessionId } = session;
  const { action } = interaction;
  if (action === 'input' && interaction.input == null) throw Error('Browser input is required.');
  const input = action === 'input' ? { input: interaction.input } : {};
  if (session.kind === 'login') {
    const path = action === 'close' ? '/login/cancel' : action === 'frame' ? '/login/frame' : '/login/input';
    return browserWorkerCall<T>(path, { sessionId, ...input });
  }
  const command = action === 'close' ? { mode: 'guided_step', cancel: true }
    : { mode: action === 'frame' ? 'human_frame' : 'human_input', ...input };
  return browserWorkerCall<T>('/submissions/listing', { sessionId, revision: session.revision, ...command }, { timeoutMs: 30000 });
}
