
/**
 * Client-built context for intent parsing (voice + command palette).
 * `projects` is for confirmation UI only — omit from `/api/parse-intent` body.
 */
type WorkspaceIntentViewContext = {
  lens: string;
  pathname: string;
};

type WorkspaceProjectOption = {
  id: string;
  name: string;
};

export type WorkspaceIntentContextPayload = {
  os?: import('./osVoiceIntent').OsVoiceScope;
  projectId: string | null;
  projectName: string | null;
  phase: string | null;
  view: WorkspaceIntentViewContext;
  /** Local calendar "today" for resolving relative dates (YYYY-MM-DD). */
  referenceDate: string;
  /** For project picker in confirmation modal only */
  projects?: WorkspaceProjectOption[];
};

