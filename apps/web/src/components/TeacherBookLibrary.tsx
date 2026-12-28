import { useEffect, useMemo, useState } from 'react';
import { BookOpen, RefreshCw, Upload, Trash2, Sparkles, ShieldCheck } from 'lucide-react';

type Subject = { id: string; name: string; code?: string | null };
type Document = {
  id: string; subjectId?: string; subjectName?: string; fileName: string;
  fileSizeBytes: number; createdAt: string; title?: string; gradeLevel?: string;
  publisher?: string; edition?: string; sourcePlatform?: string; sourceUrl?: string;
  curriculumVersion?: string; unitTopics?: string; uploadedByMe?: boolean;
};
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const MAX_PDF_BYTES = 50 * 1024 * 1024;

function readPdfBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected PDF.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      if (comma < 0) reject(new Error('Invalid PDF file data.'));
      else resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

export function TeacherBookLibrary({ accessToken }: { accessToken: string }) {
  const [documents, setDocuments] = useState<Document[]>([]);
  const [officialDocuments, setOfficialDocuments] = useState<Document[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectId, setSubjectId] = useState('');
  const [title, setTitle] = useState('');
  const [gradeLevel, setGradeLevel] = useState('S1');
  const [unitTopics, setUnitTopics] = useState('');
  const [curriculumVersion, setCurriculumVersion] = useState('Rwanda CBC 2026–2027');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const headers = useMemo(() => ({
    Authorization: 'Bearer ' + accessToken,
    'Content-Type': 'application/json'
  }), [accessToken]);

  async function refresh() {
    setLoading(true); setError('');
    try {
      const [ownResponse, sharedResponse, optionsResponse] = await Promise.all([
        fetch(API + '/api/teacher-library/my-documents', { headers }),
        fetch(API + '/api/teacher-library/documents', { headers }),
        fetch(API + '/api/teacher-workspace/options', { headers })
      ]);
      const [ownData, sharedData, optionsData] = await Promise.all([
        ownResponse.json().catch(() => ({})),
        sharedResponse.json().catch(() => ({})),
        optionsResponse.json().catch(() => ({}))
      ]);
      if (!ownResponse.ok) throw new Error(ownData.message || ownData.error || 'Could not load your textbooks.');
      if (!sharedResponse.ok) throw new Error(sharedData.message || sharedData.error || 'Could not load official textbooks.');
      if (!optionsResponse.ok) throw new Error(optionsData.message || optionsData.error || 'Could not load your subjects.');
      setDocuments(Array.isArray(ownData.documents) ? ownData.documents : []);
      setOfficialDocuments(Array.isArray(sharedData.documents) ? sharedData.documents : []);
      const available = Array.isArray(optionsData.subjects) ? optionsData.subjects : [];
      setSubjects(available);
      setSubjectId(current => current && available.some((s: Subject) => s.id === current) ? current : (available[0]?.id || ''));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load textbook library.');
    } finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, [accessToken]);

  async function upload() {
    if (!file) { setError('Choose a PDF textbook first.'); return; }
    if (file.type !== 'application/pdf' || file.size < 100 || file.size > MAX_PDF_BYTES) {
      setError('Choose a valid PDF no larger than 50 MB.'); return;
    }
    if (!subjectId || !title.trim() || !gradeLevel.trim()) {
      setError('Select your subject and enter the book title and grade.'); return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const base64 = await readPdfBase64(file);
      const response = await fetch(API + '/api/teacher-library/my-documents', {
        method: 'POST', headers,
        body: JSON.stringify({
          subjectId, title: title.trim(), gradeLevel: gradeLevel.trim(),
          unitTopics: unitTopics.trim(), curriculumVersion: curriculumVersion.trim(),
          fileName: file.name, mimeType: 'application/pdf', base64
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Textbook upload failed.');
      setNotice('Igitabo cyabitswe neza. ExamGuard AI ishobora kugikoresha mu gukora ibizamini by’iri somo.');
      setTitle(''); setUnitTopics(''); setFile(null);
      const input = document.getElementById('teacher-textbook-pdf') as HTMLInputElement | null;
      if (input) input.value = '';
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Textbook upload failed.'); }
    finally { setBusy(false); }
  }

  async function remove(doc: Document) {
    if (!window.confirm('Delete "' + (doc.title || doc.fileName) + '" from your AI textbook library?')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(API + '/api/teacher-library/my-documents/' + doc.id, { method: 'DELETE', headers });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not delete this textbook.');
      setNotice('Igitabo cyasibwe muri library yawe.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed.'); }
    finally { setBusy(false); }
  }

  return <section className="dashboard-module teacher-book-library">
    <div className="module-heading">
      <span className="module-icon"><BookOpen size={19}/></span>
      <div className="module-heading-copy">
        <h2>AI Textbook Library</h2>
        <p>Shyiramo PDF z’amasomo wigisha kugira ngo AI izifashishe mu gutegura ibizamini n’imyitozo.</p>
      </div>
      <button type="button" className="text-button" onClick={() => void refresh()} disabled={loading || busy} aria-label="Refresh textbook library"><RefreshCw size={16}/></button>
    </div>

    {error && <div className="error" role="alert">{error}</div>}
    {notice && <div className="success" role="status">{notice}</div>}

    <div className="teacher-book-upload-panel">
      <div className="teacher-book-upload-heading">
        <div><Sparkles size={18}/><b>Ongeramo igitabo gishya</b></div>
        <span><ShieldCheck size={14}/> Abarimu gusa</span>
      </div>
      <p>Hitamo isomo wigisha, icyiciro n’igitabo. PDF igomba kuba iri munsi ya 50 MB.</p>
      {subjects.length ? <div className="teacher-book-form-grid">
        <label>Isomo
          <select value={subjectId} onChange={e => setSubjectId(e.target.value)}>
            {subjects.map(subject => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
          </select>
        </label>
        <label>Class / Grade
          <select value={gradeLevel} onChange={e => setGradeLevel(e.target.value)}>
            {['P1','P2','P3','P4','P5','P6','S1','S2','S3','S4','S5','S6'].map(grade => <option key={grade} value={grade}>{grade}</option>)}
          </select>
        </label>
        <label className="teacher-book-form-wide">Izina ry’igitabo
          <input value={title} onChange={e => setTitle(e.target.value)} maxLength={220} placeholder="Urugero: S1 English Student Book 2026–2027"/>
        </label>
        <label className="teacher-book-form-wide">Units / Topics (optional)
          <textarea value={unitTopics} onChange={e => setUnitTopics(e.target.value)} rows={2} maxLength={4000} placeholder="Andika chapters cyangwa topics ziri muri iki gitabo"/>
        </label>
        <label className="teacher-book-form-wide">Curriculum / Edition
          <input value={curriculumVersion} onChange={e => setCurriculumVersion(e.target.value)} maxLength={100}/>
        </label>
        <label className="teacher-book-form-wide teacher-book-file-label">PDF textbook
          <input id="teacher-textbook-pdf" type="file" accept="application/pdf,.pdf" onChange={e => { setFile(e.target.files?.[0] || null); setError(''); }}/>
          {file && <small>{file.name} · {formatSize(file.size)}</small>}
        </label>
      </div> : <p className="muted">Nta masomo arashyirwa kuri konti yawe. Saba IT Teacher kongeramo amasomo y’ishuri.</p>}
      <button type="button" className="primary" onClick={() => void upload()} disabled={busy || !subjects.length || !file || !title.trim()}>
        {busy ? <><RefreshCw className="teacher-book-spin" size={16}/> Saving textbook…</> : <><Upload size={16}/> Save textbook for AI</>}
      </button>
    </div>

    <div className="teacher-book-section">
      <div className="teacher-book-section-heading"><h3>Ibitabo by’abarimu mu kigo</h3><span>{documents.length}</span></div>
      {loading ? <p className="muted">Loading your textbooks…</p> : documents.length ? <div className="teacher-book-list">
        {documents.map(doc => <div className="teacher-book-row" key={doc.id}>
          <BookOpen size={17}/><span><b>{doc.title || doc.fileName}</b><small>{doc.subjectName} · {doc.gradeLevel} · {formatSize(doc.fileSizeBytes)}</small>{doc.unitTopics && <small>Topics: {doc.unitTopics}</small>}<small>Added {new Date(doc.createdAt).toLocaleDateString()}{doc.uploadedByMe ? ' · You uploaded this' : ' · Uploaded by another teacher'}</small></span>
          {doc.uploadedByMe && <button type="button" className="text-button danger" disabled={busy} onClick={() => void remove(doc)} aria-label={'Delete ' + (doc.title || doc.fileName)}><Trash2 size={16}/></button>}
        </div>)}
      </div> : <p className="muted">Nta gitabo urashyiramo. Ongeramo PDF kugira ngo AI itangire kuyikoresha.</p>}
    </div>

    <div className="teacher-book-section">
      <div className="teacher-book-section-heading"><h3>Official REB / NESA books</h3><span>{officialDocuments.length}</span></div>
      {officialDocuments.length ? <div className="teacher-book-list">
        {officialDocuments.map(doc => <div className="teacher-book-row" key={doc.id}><BookOpen size={17}/><span><b>{doc.title || doc.fileName}</b><small>{doc.subjectName} · {doc.gradeLevel || 'All grades'} · {doc.sourcePlatform || 'Official resource'}</small>{doc.unitTopics && <small>Topics: {doc.unitTopics}</small>}</span></div>)}
      </div> : <p className="muted">Nta bitabo bya REB/NESA byemejwe muri central library biraboneka.</p>}
    </div>
    <p className="muted">AI ihuza igitabo n’isomo, icyiciro na topic. Ibibazo ikoze biguma muri Draft kugeza Teacher abyemeje.</p>
  </section>;
}
