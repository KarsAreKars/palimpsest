/**
 * The Meno Recognition Loop for book chat.
 *
 * A reader explicitly opts in from a source answer. The loop then makes the
 * learner's current model visible, compares it with the book's evidence, asks
 * for a fresh unaided application, and bounds the resulting capability claim.
 * Ordinary direct questions never enter this state machine.
 *
 * The state is derived from recognition metadata on the existing chat turns.
 * There is deliberately no second session store: chat.json is the durable log.
 */

export const RECOGNITION_STAGES = ['prediction', 'distinction', 'transfer', 'summary'] as const;

export type RecognitionStage = (typeof RECOGNITION_STAGES)[number];

/** Appended after the ordinary book-chat system prompt only for an explicit
 * Deepen request. This resolves the persona's direct-question answer-first
 * rule without weakening that rule anywhere else in book chat. */
export const RECOGNITION_SYSTEM_ADDENDUM = `

MENO RECOGNITION MODE — the reader explicitly chose Deepen. These are professor-posed recognition stages, not an ordinary direct question from the reader. For these turns only, the current recognition stage overrides the answer-first rule: prediction and transfer must ask their one stage question and stop instead of answering it; distinction and summary must provide exactly their stage feedback and stop. Never add a quiz or follow-up beyond the current stage. Do not emit page annotations or logging tags ([CONCEPT:], [QKIND:], [PASS], [RETRY], or [CAPTION:]); the existing chat history is the recognition record. Keep all feedback bounded to the learner's responses and evidence, never their identity or fixed abilities.`;

export interface RecognitionMetadata {
  loopId: string;
  sourceId: string;
  /** Snapshotted so a restored loop does not depend on rebuilding retrieval
   *  history to discover the question that produced the source answer. */
  sourceQuestion: string;
  stage: RecognitionStage;
  /** A cancellation is a terminal history event, not a deleted conversation. */
  status?: 'cancelled';
}

export interface RecognitionChatMessage {
  id: string;
  role: 'user' | 'professor' | 'error';
  text: string;
  recognition?: RecognitionMetadata;
}

export type RecognitionStatus =
  | 'awaiting-learner'
  | 'awaiting-professor'
  | 'complete'
  | 'cancelled';

export interface RecognitionState {
  loopId: string;
  sourceId: string;
  sourceQuestion: string;
  /** The learner response expected, or the professor turn to generate next. */
  stage: RecognitionStage;
  status: RecognitionStatus;
}

export interface RecognitionThread extends RecognitionState {
  sourceAnswer: string;
  prediction: string;
  distinction: string;
  transferPrompt: string;
  transferAnswer: string;
}

const isStage = (value: unknown): value is RecognitionStage =>
  typeof value === 'string' && (RECOGNITION_STAGES as readonly string[]).includes(value);

const validRecognition = (value: unknown): RecognitionMetadata | null => {
  if (!value || typeof value !== 'object') return null;
  const metadata = value as Partial<RecognitionMetadata>;
  if (
    typeof metadata.loopId !== 'string' ||
    typeof metadata.sourceId !== 'string' ||
    typeof metadata.sourceQuestion !== 'string' ||
    !isStage(metadata.stage)
  ) {
    return null;
  }
  return metadata as RecognitionMetadata;
};

/**
 * Fold the latest loop in the chat log into its next legal transition.
 * Later loops supersede earlier ones; malformed or legacy metadata is inert.
 */
export function getRecognitionState(
  messages: readonly RecognitionChatMessage[],
): RecognitionState | null {
  const events = messages
    .map((message) => ({ message, metadata: validRecognition(message.recognition) }))
    .filter(
      (entry): entry is { message: RecognitionChatMessage; metadata: RecognitionMetadata } =>
        entry.metadata !== null,
    );
  const latest = events[events.length - 1];
  if (!latest) return null;

  const { message, metadata } = latest;
  const base = {
    loopId: metadata.loopId,
    sourceId: metadata.sourceId,
    sourceQuestion: metadata.sourceQuestion,
    stage: metadata.stage,
  };
  if (metadata.status === 'cancelled') return { ...base, status: 'cancelled' };
  if (message.role === 'professor' && metadata.stage === 'summary') {
    return { ...base, status: 'complete' };
  }
  if (
    message.role === 'professor' &&
    (metadata.stage === 'prediction' || metadata.stage === 'transfer')
  ) {
    return { ...base, status: 'awaiting-learner' };
  }
  if (message.role === 'user' && metadata.stage === 'prediction') {
    return { ...base, stage: 'distinction', status: 'awaiting-professor' };
  }
  if (message.role === 'professor' && metadata.stage === 'distinction') {
    return { ...base, stage: 'transfer', status: 'awaiting-professor' };
  }
  if (message.role === 'user' && metadata.stage === 'transfer') {
    return { ...base, stage: 'summary', status: 'awaiting-professor' };
  }
  return null;
}

const lastText = (
  messages: readonly RecognitionChatMessage[],
  loopId: string,
  stage: RecognitionStage,
  role: RecognitionChatMessage['role'],
): string => {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    const metadata = validRecognition(message.recognition);
    if (
      metadata?.loopId === loopId &&
      metadata.stage === stage &&
      metadata.status !== 'cancelled' &&
      message.role === role
    ) {
      return message.text;
    }
  }
  return '';
};

/** Collect only the evidence belonging to this loop; a restored summary can
 *  never accidentally grade a response from an older Deepen session. */
export function getRecognitionThread(
  messages: readonly RecognitionChatMessage[],
  loopId: string,
): RecognitionThread | null {
  const state = getRecognitionState(messages);
  if (!state || state.loopId !== loopId) return null;
  const source = messages.find(
    (message) => message.id === state.sourceId && message.role === 'professor',
  );
  if (!source) return null;
  return {
    ...state,
    sourceAnswer: source.text,
    prediction: lastText(messages, loopId, 'prediction', 'user'),
    distinction: lastText(messages, loopId, 'distinction', 'professor'),
    transferPrompt: lastText(messages, loopId, 'transfer', 'professor'),
    transferAnswer: lastText(messages, loopId, 'transfer', 'user'),
  };
}

const stageInstructions: Record<RecognitionStage, string> = {
  prediction: `STAGE 1 — LEARNER PREDICTION / CURRENT MODEL.
Ask the reader to state, in their own words, their current model of the idea and one prediction that follows from it. Make clear that an incomplete or uncertain model is useful evidence. Ask ONE short question and stop. Do not reteach, evaluate, distinguish, give an example that answers the question for them, or pose the transfer task yet.`,
  distinction: `STAGE 2 — EVIDENCE-BASED DISTINCTION.
Compare the learner's current model with the source answer and the retrieved book evidence. Name precisely what the current model already captures and the load-bearing distinction it misses or states differently. If no material difference is supported, say so rather than inventing one. Ground book claims in the supplied passages with inline page citations; never invent a citation. If the passages cannot support a distinction, say so rather than manufacturing one. Address the idea, never the person's traits. Do not pose a transfer task or give a capability summary yet.`,
  transfer: `STAGE 3 — FRESH UNAIDED TRANSFER APPLICATION.
Pose ONE fresh application of the same idea in a context not already worked through in the source answer or the learner's prediction. It must require the learner to apply the idea, not merely repeat or recognize the source wording. The attempt must be unaided: give no hints, steps, options, worked example, answer, or recap of the distinction. Ask the task and stop.`,
  summary: `STAGE 4 — CAPABILITY SUMMARY.
Summarize only what this learner's current-model response and fresh unaided transfer response demonstrate. Separate what was recognized or restated from what was independently applied. State what this evidence does not establish; one response cannot prove durable mastery or general ability. End with one optional next application, not a required quiz. Do not assign a grade, score, identity, or fixed trait.`,
};

/**
 * Build the user-turn payload for the ordinary professor bridge. The caller
 * still supplies PROFESSOR_SYSTEM_PROMPT and buildBookChatContext(passages),
 * so recognition uses the same provider, evidence, and KaTeX pipeline as chat.
 */
export function buildRecognitionPrompt(
  thread: Pick<
    RecognitionThread,
    | 'sourceQuestion'
    | 'sourceAnswer'
    | 'prediction'
    | 'distinction'
    | 'transferPrompt'
    | 'transferAnswer'
  >,
  stage: RecognitionStage,
): string {
  return `MENO RECOGNITION LOOP — the reader explicitly chose Deepen. Follow only the current stage below; do not skip ahead. This is an optional inquiry, not a judgement of the person. Never infer intelligence, talent, character, motivation, willingness, or permanent ability. Describe the response and the evidence, using bounded language such as "this response demonstrates" rather than "you are". Write mathematics in LaTeX with $...$ or $$...$$ delimiters.

SOURCE QUESTION:
${thread.sourceQuestion}

SOURCE PROFESSOR ANSWER:
${thread.sourceAnswer}

LEARNER CURRENT MODEL / PREDICTION (if available):
${thread.prediction || '[not yet provided]'}

EVIDENCE-BASED DISTINCTION (if available):
${thread.distinction || '[not yet provided]'}

FRESH TRANSFER TASK (if available):
${thread.transferPrompt || '[not yet provided]'}

LEARNER UNAIDED TRANSFER RESPONSE (if available):
${thread.transferAnswer || '[not yet provided]'}

${stageInstructions[stage]}`;
}
