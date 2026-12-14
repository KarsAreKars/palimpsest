import { describe, expect, test } from 'vitest';
import {
  buildRecognitionPrompt,
  getRecognitionState,
  getRecognitionThread,
  RECOGNITION_SYSTEM_ADDENDUM,
  type RecognitionChatMessage,
  type RecognitionStage,
} from '@/services/professor/recognition';

const sourceQuestion = 'Why does scaling attention scores matter?';
const source: RecognitionChatMessage = {
  id: 'p-source',
  role: 'professor',
  text: 'Scaling keeps the dot-product variance from growing with dimension (p. 2).',
};

const recognition = (
  id: string,
  role: RecognitionChatMessage['role'],
  stage: RecognitionStage,
  text: string,
  loopId = 'loop-1',
): RecognitionChatMessage => ({
  id,
  role,
  text,
  recognition: { loopId, sourceId: source.id, sourceQuestion, stage },
});

const directQuestion: RecognitionChatMessage = {
  id: 'u-source',
  role: 'user',
  text: sourceQuestion,
};

const predictionPrompt = recognition(
  'p-prediction',
  'professor',
  'prediction',
  'What is your current model, and what does it predict?',
);
const prediction = recognition('u-prediction', 'user', 'prediction', 'It prevents large scores.');
const distinction = recognition(
  'p-distinction',
  'professor',
  'distinction',
  'Your model captures saturation; the load-bearing distinction is variance (p. 2).',
);
const transferPrompt = recognition(
  'p-transfer',
  'professor',
  'transfer',
  'A new model doubles its key dimension. What should change, and why?',
);
const transfer = recognition(
  'u-transfer',
  'user',
  'transfer',
  'Increase the scale factor to keep score variance stable.',
);
const summary = recognition(
  'p-summary',
  'professor',
  'summary',
  'This response demonstrates application to a changed dimension; durability is not established.',
);

describe('Meno recognition state machine', () => {
  test('walks source answer → current model → distinction → transfer → summary', () => {
    expect(getRecognitionState([directQuestion, source])).toBeNull();

    let messages = [directQuestion, source, predictionPrompt];
    expect(getRecognitionState(messages)).toMatchObject({
      stage: 'prediction',
      status: 'awaiting-learner',
    });

    messages = [...messages, prediction];
    expect(getRecognitionState(messages)).toMatchObject({
      stage: 'distinction',
      status: 'awaiting-professor',
    });

    messages = [...messages, distinction];
    expect(getRecognitionState(messages)).toMatchObject({
      stage: 'transfer',
      status: 'awaiting-professor',
    });

    messages = [...messages, transferPrompt];
    expect(getRecognitionState(messages)).toMatchObject({
      stage: 'transfer',
      status: 'awaiting-learner',
    });

    messages = [...messages, transfer];
    expect(getRecognitionState(messages)).toMatchObject({
      stage: 'summary',
      status: 'awaiting-professor',
    });

    messages = [...messages, summary];
    expect(getRecognitionState(messages)).toMatchObject({ stage: 'summary', status: 'complete' });
  });

  test('cancellation is terminal but preserves the loop history', () => {
    const cancelled: RecognitionChatMessage = {
      id: 'e-cancel',
      role: 'error',
      text: 'Deepen ended.',
      recognition: {
        ...prediction.recognition!,
        status: 'cancelled',
      },
    };
    const messages = [directQuestion, source, predictionPrompt, cancelled];
    expect(getRecognitionState(messages)?.status).toBe('cancelled');
    expect(getRecognitionThread(messages, 'loop-1')?.sourceAnswer).toBe(source.text);
  });

  test('a newer loop supersedes an older one and evidence cannot cross loops', () => {
    const otherPrediction = recognition(
      'p-other-prediction',
      'professor',
      'prediction',
      'Give a fresh current model.',
      'loop-2',
    );
    const messages = [directQuestion, source, predictionPrompt, prediction, otherPrediction];
    expect(getRecognitionState(messages)).toMatchObject({
      loopId: 'loop-2',
      stage: 'prediction',
      status: 'awaiting-learner',
    });
    expect(getRecognitionThread(messages, 'loop-2')?.prediction).toBe('');
  });

  test('restored history supplies the exact source, attempts, and next professor stage', () => {
    const messages = [directQuestion, source, predictionPrompt, prediction, distinction];
    const thread = getRecognitionThread(messages, 'loop-1');
    expect(thread).toMatchObject({
      sourceQuestion,
      sourceAnswer: source.text,
      prediction: prediction.text,
      distinction: distinction.text,
      stage: 'transfer',
      status: 'awaiting-professor',
    });
  });

  test('legacy or malformed metadata never opts a direct answer into Deepen', () => {
    const malformed: RecognitionChatMessage = {
      id: 'p-legacy',
      role: 'professor',
      text: 'A direct answer.',
      recognition: { loopId: 'old' } as never,
    };
    expect(getRecognitionState([directQuestion, malformed])).toBeNull();
  });
});

describe('Meno recognition prompts', () => {
  test('the opted-in system addendum resolves answer-first only for recognition stages', () => {
    expect(RECOGNITION_SYSTEM_ADDENDUM).toContain('reader explicitly chose Deepen');
    expect(RECOGNITION_SYSTEM_ADDENDUM).toContain('overrides the answer-first rule');
    expect(RECOGNITION_SYSTEM_ADDENDUM).toContain('prediction and transfer must ask');
    expect(RECOGNITION_SYSTEM_ADDENDUM).toContain('Do not emit page annotations or logging tags');
    expect(RECOGNITION_SYSTEM_ADDENDUM).toContain('never their identity or fixed abilities');
  });

  const thread = {
    sourceQuestion,
    sourceAnswer: source.text,
    prediction: prediction.text,
    distinction: distinction.text,
    transferPrompt: transferPrompt.text,
    transferAnswer: transfer.text,
  };

  test('prediction elicits the learner model before evaluation or transfer', () => {
    const prompt = buildRecognitionPrompt(thread, 'prediction');
    expect(prompt).toContain('STAGE 1 — LEARNER PREDICTION / CURRENT MODEL');
    expect(prompt).toContain('one prediction that follows from it');
    expect(prompt).toContain('Do not reteach, evaluate');
    expect(prompt).toContain(source.text);
  });

  test('distinction is grounded in retrieved evidence and addresses ideas, not identity', () => {
    const prompt = buildRecognitionPrompt(thread, 'distinction');
    expect(prompt).toContain('STAGE 2 — EVIDENCE-BASED DISTINCTION');
    expect(prompt).toContain('inline page citations');
    expect(prompt).toContain('never invent a citation');
    expect(prompt).toContain('Address the idea, never the person');
    expect(prompt).toContain('Do not pose a transfer task');
  });

  test('transfer requires a fresh, unaided application with no leaked scaffold', () => {
    const prompt = buildRecognitionPrompt(thread, 'transfer');
    expect(prompt).toContain('STAGE 3 — FRESH UNAIDED TRANSFER APPLICATION');
    expect(prompt).toContain('not merely repeat or recognize');
    expect(prompt).toContain('give no hints, steps, options, worked example, answer, or recap');
    expect(prompt).toContain('Ask the task and stop');
  });

  test('summary bounds capability claims and never turns one response into identity or mastery', () => {
    const prompt = buildRecognitionPrompt(thread, 'summary');
    expect(prompt).toContain('STAGE 4 — CAPABILITY SUMMARY');
    expect(prompt).toContain('fresh unaided transfer response demonstrate');
    expect(prompt).toContain('Separate what was recognized or restated');
    expect(prompt).toContain('cannot prove durable mastery or general ability');
    expect(prompt).toContain('Never infer intelligence, talent, character, motivation');
    expect(prompt).toContain('this response demonstrates');
    expect(prompt).toContain('Do not assign a grade, score, identity, or fixed trait');
  });
});
