import { useRef, useState } from 'react';
import { Send, Sparkles, RefreshCw, CheckCircle2, BookOpen, ArrowRight, RotateCcw, ShieldCheck, Bot, UserRound, Clock3, ListChecks } from 'lucide-react';
import { BrandLogo } from './BrandLogo.js';

type ChatMessage = { role: 'user' | 'assistant'; content: string };
type ExamSpec = { subject: string; gradeLevel: string; topic: string; unit: string; pageRange?: string; title?: string; durationMinutes?: number; questionCount?: number; questionTypes?: string[]; difficulty?: 'easy'|'medium'|'hard' };
type ExamSource = { title: string; source: string; url?: string };
type ExamDraft = { title?: string; instructions?: string; durationMinutes?: number; subject?: string; questions: Array<{ type: string; question: string; options?: string[]; correctAnswer?: unknown; modelAnswer?: string; markingPoints?: string[]; sourceReference?: string; points?: number }>; sourceNotes?: string[] };
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function TeacherAIExamChat({ accessToken, onUseDraft }: {
  accessToken: string;
  onUseDraft: (draft: ExamDraft) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState<ExamDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sources, setSources] = useState<string[]>([]);
  const [sourceDetails, setSourceDetails] = useState<ExamSource[]>([]);
  const [examSpec, setExamSpec] = useState<ExamSpec | null>(null);
  const [blueprintReady, setBlueprintReady] = useState(false);
  const [phase, setPhase] = useState<'chat' | 'matching' | 'generating'>('chat');
  const [retryText, setRetryText] = useState('');
  const sending = useRef(false);

  async function requestAssistant(nextMessages: ChatMessage[], approveBlueprint = false, retrying = false) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    setDraft(null);
    setPhase(approveBlueprint ? 'generating' : 'matching');
    try {
      const response = await fetch(API + '/api/teacher-library/exam-chat', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextMessages,
          ...(approveBlueprint && examSpec ? { approveBlueprint: true, examSpec } : {})
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const messages: Record<string, string> = {
          AI_DISABLED: 'AI exam assistance is currently unavailable. Please contact your administrator.',
          AI_NOT_CONFIGURED: 'The AI service is not configured yet. Please contact your administrator.',
          AI_PROVIDER_ERROR: 'The AI service could not complete this request. Please try again.',
          AI_INVALID_QUESTION_DRAFT: 'The AI returned an incomplete question draft. Please retry.',
          AI_RATE_LIMITED: 'AI usage is temporarily limited. Wait a moment, then retry.',
          AI_AUTH_FAILED: 'The AI API key was rejected. Ask the Platform Admin to check the server configuration.',
          AI_PROVIDER_UNAVAILABLE: 'The AI service is temporarily unavailable. Please retry shortly.',
          TEXTBOOK_CONTEXT_TOO_LARGE: 'The matched textbooks are too large to process together. Ask the Platform Admin to optimize the library PDFs.'
        };
        throw new Error(messages[data.error] || data.message || data.error || data.status || 'The AI assistant could not respond.');
      }
      if (!retrying && !approveBlueprint) setMessages(nextMessages);
      if (data.reply) setMessages(current => [...(retrying || approveBlueprint ? current : nextMessages), { role: 'assistant', content: data.reply }]);
      setSources(data.groundedIn ?? []);
      setSourceDetails(Array.isArray(data.sources) ? data.sources : []);
      setExamSpec(data.examSpec ?? examSpec);
      setBlueprintReady(Boolean(data.blueprintReady));
      if (data.ready && data.draft) {
        setDraft(data.draft);
        setBlueprintReady(false);
      }
      setRetryText('');
    } catch (e) {
      setRetryText(approveBlueprint ? '' : (nextMessages[nextMessages.length - 1]?.content ?? ''));
      setError(e instanceof Error ? e.message : 'The AI assistant could not respond.');
    } finally {
      sending.current = false;
      setBusy(false);
      setPhase('chat');
    }
  }

  async function sendMessage() {
    const text = message.trim();
    if (!text || sending.current) return;
    const nextMessages = [...messages, { role: 'user' as const, content: text }];
    setMessages(nextMessages);
    setMessage('');
    setBlueprintReady(false);
    setExamSpec(null);
    await requestAssistant(nextMessages);
  }

  async function approveBlueprint() {
    if (!examSpec || sending.current) return;
    await requestAssistant(messages, true);
  }

  async function retryRequest() {
    if (!retryText || sending.current) return;
    setMessage('');
    await requestAssistant(messages, false, true);
  }

  const workflowStep = draft ? 3 : blueprintReady ? 2 : examSpec ? 2 : messages.length ? 1 : 1;

  return <section className="teacher-ai-exam-chat">
    <div className="teacher-ai-studio-heading">
      <div className="teacher-ai-studio-brand"><BrandLogo size="sm"/><span className="teacher-ai-studio-divider"/></div>
      <div className="teacher-ai-studio-copy">
        <span className="teacher-ai-eyebrow"><Sparkles size={13}/> EXAMGUARD AI STUDIO</span>
        <h3>Create an exam with AI</h3>
        <p>Describe what you want to assess. ExamGuard finds the right Rwanda curriculum textbook, prepares a blueprint, then builds editable questions.</p>
      </div>
      <span className="teacher-ai-studio-status"><i/> AI assistant</span>
    </div>
    <div className="teacher-ai-workflow" aria-label="Exam creation steps">
      <div className={workflowStep >= 1 ? 'complete' : ''}><span>1</span><b>Describe</b><small>Subject & topic</small></div>
      <i/>
      <div className={workflowStep >= 2 ? 'complete' : ''}><span>2</span><b>Approve</b><small>Blueprint</small></div>
      <i/>
      <div className={workflowStep >= 3 ? 'complete' : ''}><span>3</span><b>Review</b><small>Edit questions</small></div>
    </div>
    <div className="teacher-ai-reference-picker">
      <div><b><BookOpen size={16}/> Automatic textbook matching</b><small>ExamGuard finds the matching approved textbook using subject, class, topic and unit. You do not need to upload a book.</small></div>
      <span className="teacher-ai-secure-note"><ShieldCheck size={14}/> Teacher approval required</span>
    </div>
    {examSpec && <div className="teacher-ai-exam-spec">
      <b>{blueprintReady ? 'Review your exam blueprint' : 'Exam requirements identified'}</b>
      <div className="teacher-ai-spec-grid">
        <span><small>Subject</small><strong>{examSpec.subject}</strong></span>
        <span><small>Class</small><strong>{examSpec.gradeLevel}</strong></span>
        <span><small>Topic</small><strong>{examSpec.topic}</strong></span>
        <span><small>Unit</small><strong>{examSpec.unit}</strong></span>
        <span><small>Questions</small><strong>{examSpec.questionCount ?? 10}</strong></span>
        <span><small>Duration</small><strong>{examSpec.durationMinutes ?? 60} min</strong></span>
        <span><small>Difficulty</small><strong>{(examSpec.difficulty ?? 'medium').replace(/^./, value => value.toUpperCase())}</strong></span>
      </div>
      {examSpec.title && <p className="teacher-ai-blueprint-title">{examSpec.title}</p>}
      <small>Question types: {(examSpec.questionTypes ?? ['multiple_choice','short_answer']).map(type => type.replace('_',' ')).join(', ')} · {examSpec.pageRange ? 'Textbook pages: ' + examSpec.pageRange : 'AI will use the relevant pages for this topic and unit.'}</small>
      {sourceDetails.length > 0 && <div className="teacher-ai-source-list"><b>Matched official learning materials</b>{sourceDetails.map((source,index) => <div key={index}><span>{source.title} · {source.source}</span>{source.url && <a href={source.url} target="_blank" rel="noreferrer">Open source</a>}</div>)}</div>}
      {blueprintReady && <div className="teacher-ai-blueprint-actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void approveBlueprint()}><CheckCircle2 size={16}/> Approve blueprint &amp; generate</button>
        <button type="button" className="text-button" disabled={busy} onClick={() => { setBlueprintReady(false); setExamSpec(null); setMessage('Please revise the exam requirements: '); }}>Revise requirements</button>
      </div>}
    </div>}
    <div className="teacher-ai-chat-window" aria-live="polite">
      {!messages.length && <div className="teacher-ai-welcome">
        <BrandLogo size="lg"/>
        <Sparkles size={22}/>
        <b>Let's prepare your exam.</b>
        <p>Tell me the subject, class (S1–S6), topic and unit. I will find the matching official textbook and show you a blueprint to approve before generating questions.</p>
        <small>Page numbers are optional. If you leave them blank, AI uses the relevant pages for the selected unit and topic.</small>
        <div className="teacher-ai-starter-prompts">
          <span>Try an example</span>
          <button type="button" onClick={() => setMessage('Prepare an S1 Mathematics exam on fractions, Unit 2.')}>S1 Mathematics · Fractions</button>
          <button type="button" onClick={() => setMessage('Prepare an S3 Biology exam on nutrition in plants, Unit 4.')}>S3 Biology · Plant nutrition</button>
          <button type="button" onClick={() => setMessage('Prepare an S5 History exam on the causes of the First World War.')}>S5 History · World War I</button>
        </div>
      </div>}
      {messages.map((item, index) => <div className={'teacher-ai-message ' + item.role} key={index}>
        <span className="teacher-ai-message-avatar">{item.role === 'assistant' ? <Bot size={15}/> : <UserRound size={15}/>}<b>{item.role === 'assistant' ? 'ExamGuard AI' : 'You'}</b></span><p>{item.content}</p>
      </div>)}
      {busy && <div className="teacher-ai-loading-card">
        <span className="teacher-ai-loading-orbit"><BrandLogo size="sm"/></span>
        <div><b>{phase === 'generating' ? 'Preparing your examination' : 'Finding your curriculum resources'}</b>
          <p>{phase === 'generating' ? 'Reading the approved textbook and creating balanced questions…' : 'Checking the subject, class and matching official textbooks…'}</p>
          <div className="teacher-ai-progress-track"><span/></div>
        </div>
      </div>}
    </div>
    {error && <div className="teacher-ai-error"><span>{error}</span>{retryText && <button type="button" className="text-button" onClick={() => void retryRequest()}><RotateCcw size={14}/> Retry</button>}</div>}
    <div className="teacher-ai-compose-shell">
      <div className="teacher-ai-chat-compose">
        <textarea rows={3} value={message} onChange={e => setMessage(e.target.value)} placeholder="Describe your exam… e.g. S2 Mathematics, algebra, Unit 3" onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); } }}/>
        <button type="button" className="primary" disabled={busy || !message.trim()} onClick={() => void sendMessage()}>{busy ? <RefreshCw size={16} className="teacher-ai-spin"/> : <Send size={16}/>} <span>Send</span></button>
      </div>
      <div className="teacher-ai-compose-meta"><span>Enter to send <i/> Shift + Enter for a new line</span><span><ShieldCheck size={13}/> Your exam stays a draft until you approve it</span></div>
    </div>
    {draft && <div className="teacher-ai-draft-ready">
      <div><CheckCircle2 size={19}/><b>Your exam draft is ready</b></div>
      <strong className="teacher-ai-draft-title">{draft.title || 'New examination'}</strong>
      <div className="teacher-ai-draft-facts"><span><ListChecks size={14}/>{draft.questions.length} questions</span>{draft.durationMinutes ? <span><Clock3 size={14}/>{draft.durationMinutes} minutes</span> : null}</div>
      <p>Built from: {sources.join(', ')}. Review every question, answer and source reference in the editor before saving or publishing.</p>
      {draft.sourceNotes?.length ? <ul>{draft.sourceNotes.map((note, index) => <li key={index}>{note}</li>)}</ul> : null}
      <button type="button" className="primary" onClick={() => onUseDraft(draft)}>Open questions in Exam Builder <ArrowRight size={16}/></button>
    </div>}
  </section>;
}
