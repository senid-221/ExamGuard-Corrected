import { useRef, useState } from 'react';
import { Bot, Send, UserRound, Sparkles, RefreshCw, AlertCircle, BookOpen, ClipboardList, Microscope } from 'lucide-react';

type Message = { role: 'user' | 'assistant'; content: string };
type ChatLanguage = 'English' | 'Kinyarwanda';
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

function friendlyError(code: string, status: number): string {
  const messages: Record<string, string> = {
    AI_DISABLED: 'The AI assistant is currently turned off for this school. Please contact your school administrator.',
    AI_NOT_CONFIGURED: 'The AI service has not been configured yet. Please contact your school administrator.',
    AI_AUTH_FAILED: 'The AI service could not authenticate. The administrator needs to check its connection.',
    AI_RATE_LIMITED: 'The AI service is busy right now. Please wait a moment and try again.',
    AI_PROVIDER_UNAVAILABLE: 'The AI service is temporarily unavailable. Please try again shortly.',
    AI_PROVIDER_ERROR: 'The AI service could not complete this request. Please try again.',
    INVALID_CHAT_REQUEST: 'Your message could not be processed. Please shorten it and try again.'
  };
  return messages[code] || (status === 401 ? 'Your session may have expired. Please sign in again.' : status === 403 ? 'You do not have permission to use this assistant.' : 'ExamGuard AI could not respond. Please try again.');
}

export function TeacherAIGeneralChat({ accessToken }: { accessToken: string }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState('');
  const [language, setLanguage] = useState<ChatLanguage>('English');
  const sending = useRef(false);

  async function send(text = value, retrying = false) {
    const prompt = text.trim();
    if (!prompt || sending.current) return;
    sending.current = true;
    const last = messages[messages.length - 1];
    const next = retrying && last?.role === 'user' && last.content === prompt
      ? messages
      : [...messages, { role: 'user' as const, content: prompt }];
    setMessages(next);
    setValue('');
    setBusy(true);
    setError('');
    setRetry('');
    try {
      const response = await fetch(API + '/api/teacher-library/workspace/chat', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next, language })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(friendlyError(data.error || data.code || '', response.status));
      if (typeof data.reply !== 'string' || !data.reply.trim()) throw new Error('ExamGuard AI returned an empty response. Please retry.');
      setMessages([...next, { role: 'assistant', content: data.reply.trim() }]);
    } catch (e) {
      setRetry(prompt);
      setError(e instanceof Error ? e.message : 'ExamGuard AI could not respond. Please try again.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <section className="teacher-ai-exam-chat aiws-general-chat">
    <header className="teacher-ai-studio-heading">
      <div className="teacher-ai-studio-brand"><Bot size={28}/><span className="teacher-ai-studio-divider"/></div>
      <div className="teacher-ai-studio-copy"><span className="teacher-ai-eyebrow"><Sparkles size={13}/> EXAMGUARD AI STUDIO</span><h3>Chat with your AI teaching assistant</h3><p>Ask questions, explore ideas, plan lessons, improve teaching materials or get help with research and assessment.</p></div>
      <label className="teacher-ai-studio-status"><i/> AI assistant <select aria-label="Chat response language" value={language} disabled={busy} onChange={e => setLanguage(e.target.value as ChatLanguage)}><option value="English">English</option><option value="Kinyarwanda">Kinyarwanda</option></select></label>
    </header>
    <div className="teacher-ai-chat-window" aria-live="polite">
      {!messages.length && <div className="teacher-ai-welcome"><span className="aiws-general-welcome-icon"><Sparkles size={24}/></span><b>What can I help you teach today?</b><p>Start a conversation or choose an example below. Use Quiz Maker, Lesson Planner or Exam Creator when you need a structured file.</p>
        <div className="aiws-general-starters">
          <button type="button" disabled={busy} onClick={() => void send('Help me create an engaging 5E lesson plan about photosynthesis for S2 Biology.')}><BookOpen size={16}/> Plan a lesson</button>
          <button type="button" disabled={busy} onClick={() => void send('Give me 5 formative quiz questions about fractions for S1 Mathematics, with answers.')}><ClipboardList size={16}/> Create quiz questions</button>
          <button type="button" disabled={busy} onClick={() => void send('Help me develop research questions and a research outline about the impact of formative assessment on student learning.')}><Microscope size={16}/> Start research</button>
        </div>
      </div>}
      {messages.map((m,i)=><article className={'teacher-ai-message '+m.role} key={i}><span className="teacher-ai-message-avatar">{m.role==='assistant'?<Bot size={15}/>:<UserRound size={15}/>}<b>{m.role==='assistant'?'ExamGuard AI':'You'}</b></span><p>{m.content}</p></article>)}
      {busy && <div className="teacher-ai-loading-card" role="status"><span className="teacher-ai-loading-orbit"><Bot size={20}/></span><div><b>ExamGuard AI is thinking</b><p>Preparing a helpful response for your teaching task…</p><div className="teacher-ai-progress-track"><span/></div></div></div>}
    </div>
    {error && <div className="teacher-ai-error" role="alert"><span><AlertCircle size={15}/> {error}</span>{retry && <button type="button" className="text-button" disabled={busy} onClick={() => void send(retry, true)}><RefreshCw size={14}/> Retry</button>}</div>}
    <div className="teacher-ai-compose-shell"><div className="teacher-ai-chat-compose"><textarea rows={3} value={value} disabled={busy} onChange={e=>setValue(e.target.value)} placeholder="Ask ExamGuard AI about teaching, lessons, quizzes or research…" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}}}/><button type="button" className="primary" disabled={busy||!value.trim()} onClick={()=>void send()}>{busy?<RefreshCw size={16} className="teacher-ai-spin"/>:<Send size={16}/>}<span>{busy?'Sending…':'Send'}</span></button></div><div className="teacher-ai-compose-meta"><span>Enter to send <i/> Shift + Enter for a new line</span><span>Review AI-generated information before using it.</span></div></div>
  </section>;
}
