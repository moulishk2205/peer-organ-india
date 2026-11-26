import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { tr, trs, useI18n } from '../lib/i18n';
import { ArrowCounterClockwise, ArrowRight, PaperPlaneRight, Pulse, X } from '@phosphor-icons/react';

type Msg = { role: 'user' | 'model'; text: string; actions?: { label: string; to: string }[] };

/** Minimal, safe markdown: **bold**, bullet lists and paragraphs. No HTML injection possible. */
export function Md({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) => (part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>));
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)$/);
    if (m) list.push(m[1]);
    else {
      flush();
      if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    }
  }
  flush();
  return <>{blocks}</>;
}

const SUGGEST: Record<string, Record<'en' | 'ta', string[]>> = {
  ANON: {
    en: ['How do I pledge my organs?', 'What is brainstem death?', 'Can I choose who gets my organs?', 'How are patients prioritised?'],
    ta: ['என் உறுப்புகளைத் தானம் செய்ய உறுதிமொழி எப்படி அளிப்பது?', 'மூளைத்தண்டு இறப்பு என்றால் என்ன?', 'என் உறுப்புகள் யாருக்குச் செல்லும் என்பதை நான் தேர்வு செய்ய முடியுமா?', 'நோயாளிகளுக்கு முன்னுரிமை எப்படி வழங்கப்படுகிறது?'],
  },
  CITIZEN: {
    en: ['What does my status mean?', 'How will I know if there is news?', 'Will donation affect funeral rites?', 'How do I update my pledge?'],
    ta: ['என் நிலை எதைக் குறிக்கிறது?', 'புதிய தகவல் இருந்தால் எனக்கு எப்படித் தெரியும்?', 'தானம் இறுதிச் சடங்குகளைப் பாதிக்குமா?', 'என் உறுதிமொழியை எப்படிப் புதுப்பிப்பது?'],
  },
  STAFF: {
    en: ['What should I do first today?', 'Walk me through running an allocation', 'How do I record brainstem death tests?', 'Why might an offer be fast tracked?'],
    ta: ['இன்று முதலில் நான் என்ன செய்ய வேண்டும்?', 'ஒதுக்கீட்டை இயக்கும் படிகளை விளக்குங்கள்', 'மூளைத்தண்டு இறப்புப் பரிசோதனைகளை எப்படிப் பதிவு செய்வது?', 'ஒரு வழங்கல் ஏன் விரைவுப் பாதையில் அனுப்பப்படலாம்?'],
  },
};

const GREETING: Record<'en' | 'ta', string> = {
  en: 'Hi, I’m **Jeevan** — the Peer Organ India assistant. I can explain donation and transplantation, guide you around the platform, and point you to the right page. I can’t see personal records.',
  ta: 'வணக்கம், நான் **ஜீவன்**, Peer Organ India உதவியாளர். உறுப்பு தானம் மற்றும் உறுப்பு மாற்று சிகிச்சை பற்றி விளக்கவும், இந்தத் தளத்தில் வழிகாட்டவும், சரியான பக்கத்தைக் காட்டவும் என்னால் முடியும். தனிப்பட்ட பதிவுகளை என்னால் பார்க்க முடியாது.',
};

/** Floating AI assistant (Google Gemini via the server). Available to visitors, citizens and staff. */
export function Assistant() {
  const { user } = useAuth();
  const { lang } = useI18n();
  const loc = useLocation();
  const nav = useNavigate();
  const [enabled, setEnabled] = useState(false);
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const kind = !user ? 'ANON' : user.kind;

  useEffect(() => {
    api.get('/ai/status').then((s) => setEnabled(!!s.enabled)).catch(() => setEnabled(false));
  }, []);
  useEffect(() => {
    setMsgs([]);
  }, [user?.id]);
  // Braces matter: newer browsers return a Promise from scrollIntoView, which React would treat as a cleanup.
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs, busy]);
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  if (!enabled || loc.pathname.startsWith('/verify')) return null;

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    const next = [...msgs, { role: 'user' as const, text: t }];
    setMsgs(next);
    setInput('');
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ reply: string; actions: { label: string; to: string }[] }>('/ai/assistant', { messages: next.slice(-12).map(({ role, text }) => ({ role, text })), page: loc.pathname, lang });
      setMsgs([...next, { role: 'model', text: r.reply, actions: r.actions }]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button className={`assist-fab ${open ? 'open' : ''} ${loc.pathname.startsWith('/staff') || loc.pathname.startsWith('/me') ? 'compact' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="assistant-panel" aria-label={open ? tr("Close assistant") : tr("Open AI assistant")} title={open ? undefined : tr("Ask Jeevan, the AI assistant")}>
        {!loc.pathname.startsWith('/staff') && !loc.pathname.startsWith('/me') && <span className="assist-fab-ring" aria-hidden />}
        <Pulse size={24} weight="bold" aria-hidden />
        {!open && <span className="assist-fab-label">{tr("Ask Jeevan")}</span>}
      </button>
      {open && (
        <section id="assistant-panel" className="assist-panel" role="dialog" aria-label={tr("Jeevan, the AI assistant")}>
          <header className="assist-head">
            <div className="row" style={{ gap: 8 }}>
              <span className="assist-avatar" aria-hidden>
                <Pulse size={16} weight="bold" />
              </span>
              <div>
                <strong>{tr("Jeevan")}</strong>
                <div className="assist-sub">{tr("AI assistant · Gemini · cannot see personal records")}</div>
              </div>
            </div>
            <div className="row" style={{ gap: 4 }}>
              {msgs.length > 0 && <button className="assist-icon" onClick={() => setMsgs([])} title={tr("New conversation")} aria-label={tr("New conversation")}><ArrowCounterClockwise size={16} aria-hidden /></button>}
              <button className="assist-icon" onClick={() => setOpen(false)} aria-label={tr("Close")}><X size={16} aria-hidden /></button>
            </div>
          </header>
          <div className="assist-body" aria-live="polite">
            <div className="assist-msg model"><Md text={GREETING[lang]} /></div>
            {msgs.map((m, i) => (
              <div key={i} className={`assist-msg ${m.role}`}>
                {m.role === 'model' ? <Md text={m.text} /> : m.text}
                {m.actions && m.actions.length > 0 && (
                  <div className="assist-actions">
                    {m.actions.map((a) => <button key={a.to} onClick={() => { nav(a.to); if (window.innerWidth < 700) setOpen(false); }}>{a.label} <ArrowRight size={12} weight="bold" aria-hidden /></button>)}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="assist-msg model typing" aria-label={tr("Jeevan is typing")}><span /><span /><span /></div>}
            {error && <div className="assist-error">{trs(error)}</div>}
            {msgs.length === 0 && (
              <div className="assist-suggest">
                {SUGGEST[kind][lang].map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}
              </div>
            )}
            <div ref={endRef} />
          </div>
          <form className="assist-input" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
            <textarea
              ref={inputRef}
              rows={1}
              value={input}
              maxLength={1500}
              placeholder={tr("Ask anything about donation or this platform…")}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); } }}
              aria-label={tr("Message")}
            />
            <button type="submit" disabled={busy || !input.trim()} aria-label={tr("Send")}><PaperPlaneRight size={20} weight="fill" aria-hidden /></button>
          </form>
          <div className="assist-foot">{tr("AI can make mistakes. Not medical advice — ask your transplant team. Don’t share Aadhaar, phone numbers or passwords.")}</div>
        </section>
      )}
    </>
  );
}
