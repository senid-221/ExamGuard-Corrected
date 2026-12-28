import { useEffect, useState } from 'react';
import { BookOpen, FileUp, LoaderCircle, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';

type Textbook = {
  id: string; title: string; subjectName: string; subjectCode?: string | null;
  gradeLevel?: string | null; pathway?: string | null; resourceType?: string | null; publisher?: string | null; edition?: string | null;
  sourcePlatform?: string; sourceUrl?: string | null; curriculumVersion?: string | null; unitTopics?: string | null;
  fileName: string; fileSizeBytes: number; createdAt: string;
};
const API = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const REB_S1_FOLDER_URL = 'https://elearning.reb.rw/mod/folder/view.php?id=17480';

const verifiedRebBooks = [
  { title: 'Mathematics S1 Student Book 2026–2027', subjectName: 'Mathematics', gradeLevel: 'S1', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Mathematics S2 Student Book 2026–2027', subjectName: 'Mathematics', gradeLevel: 'S2', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Mathematics S3 Student Book 2026–2027', subjectName: 'Mathematics', gradeLevel: 'S3', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: 'https://elearning.reb.rw/pluginfile.php/275112/mod_folder/content/0/SB/S3%20Mathematics%20SB%202026-2027.pdf?forcedownload=1', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Biology S3 Student Book 2026–2027', subjectName: 'Biology', gradeLevel: 'S3', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Chemistry S3 Student Book 2026–2027', subjectName: 'Chemistry', gradeLevel: 'S3', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Biology S4 Student Book 2026–2027', subjectName: 'Biology', gradeLevel: 'S4', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: 'https://elearning.reb.rw/pluginfile.php/275114/mod_folder/content/0/SB/S4%20Biology%20SB%202026-2027.pdf?forcedownload=1', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Chemistry S5 Student Book 2026–2027', subjectName: 'Chemistry', gradeLevel: 'S5', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: 'https://elearning.reb.rw/pluginfile.php/275855/mod_folder/content/0/SB/S5%20Chemistry%20SB%202026-2027.pdf?forcedownload=1', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Core Mathematics S5 Student Book 2026–2027', subjectName: 'Core Mathematics', gradeLevel: 'S5', pathway: 'core', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: 'https://elearning.reb.rw/pluginfile.php/275855/mod_folder/content/0/SB/S5%20Core%20Mathematics%20SB%202026-2027.pdf?forcedownload=1', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Biology S6 Student Book 2026–2027', subjectName: 'Biology', gradeLevel: 'S6', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: 'https://elearning.reb.rw/pluginfile.php/275856/mod_folder/content/0/SB/S6%20Biology%20SB%202026-2027.pdf?forcedownload=1', curriculumVersion: 'Rwanda CBC 2026–2027' },
  { title: 'Core Mathematics S6 Student Book 2026–2027', subjectName: 'Core Mathematics', gradeLevel: 'S6', pathway: 'core', publisher: 'Rwanda Basic Education Board (REB)', edition: '2026–2027 Student Book', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC 2026–2027' }
];

export function PlatformTextbookLibrary({ accessToken }: { accessToken: string }) {
  const [books, setBooks] = useState<Textbook[]>([]);
  const emptyForm = { title: '', subjectName: '', subjectCode: '', gradeLevel: '', pathway: 'all', resourceType: 'student_book', publisher: '', edition: '', sourcePlatform: 'REB e-Learning', sourceUrl: '', curriculumVersion: 'Rwanda CBC', unitTopics: '' };
  const [form, setForm] = useState(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [classificationNotes, setClassificationNotes] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const headers = { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json' };

  async function refresh() {
    const response = await fetch(API + '/api/platform-library/textbooks', { headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || 'Could not load the platform textbook catalog.');
    setBooks(data.textbooks ?? []);
  }
  useEffect(() => { void refresh().catch(e => setError(e instanceof Error ? e.message : 'Could not load textbooks.')); }, [accessToken]);


  async function readPdfBase64(selectedFile: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read this PDF.'));
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.readAsDataURL(selectedFile);
    });
  }

  async function classify() {
    if (!file) { setError('Choose a PDF textbook first.'); return; }
    if (file.type !== 'application/pdf' || file.size > 50 * 1024 * 1024) {
      setError('Select a valid PDF no larger than 50 MB.'); return;
    }
    setClassifying(true); setError(''); setNotice(''); setClassificationNotes('');
    try {
      const base64 = await readPdfBase64(file);
      const response = await fetch(API + '/api/platform-library/textbooks/classify', {
        method: 'POST', headers,
        body: JSON.stringify({ fileName: file.name, mimeType: 'application/pdf', base64 })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'AI could not classify this textbook.');
      const result = data.classification ?? {};
      setForm(old => ({
        ...old,
        title: result.title || old.title || file.name.replace(/\.pdf$/i, ''),
        subjectName: result.subjectName || old.subjectName,
        subjectCode: result.subjectCode || old.subjectCode,
        gradeLevel: result.gradeLevel || old.gradeLevel,
        publisher: result.publisher || old.publisher,
        edition: result.edition || old.edition,
        curriculumVersion: result.curriculumVersion || old.curriculumVersion,
        unitTopics: result.unitTopics || old.unitTopics
      }));
      setClassificationNotes(result.notes || 'AI extracted the classification from the PDF. Review all fields before saving.');
      setNotice('AI classification suggestions are ready. Review the subject, grade, units and official source before saving.');
    } catch (e) { setError(e instanceof Error ? e.message : 'AI classification failed.'); }
    finally { setClassifying(false); }
  }


  function chooseOfficialBook(book: typeof verifiedRebBooks[number]) {
    setForm({ ...emptyForm, ...book });
    setFile(null);
    setError('');
    setNotice('Book details filled in. Open the official REB folder, copy the exact PDF download link into Official source URL, then import the PDF. The book has not been downloaded yet.');
  }

  async function importOfficial() {
    if (!form.title.trim() || !form.subjectName.trim() || !form.gradeLevel.trim() || !form.sourceUrl.trim() || form.sourceUrl.includes('...')) {
      setError('Enter the textbook title, subject, grade and the complete direct official REB/NESA PDF URL (not a folder link or shortened filename).'); return;
    }
    if (form.sourcePlatform === 'Other approved source') {
      setError('Automatic import is currently limited to official REB e-Learning and NESA resources.'); return;
    }
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(API + '/api/platform-library/textbooks/import', {
        method: 'POST', headers,
        body: JSON.stringify({ ...form, fileName: form.title.trim().replace(/[^a-z0-9._-]+/gi, '-').slice(0, 150) + '.pdf' })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not import the official PDF.');
      setNotice('Official PDF downloaded and saved to the shared ExamGuard library. Teachers can now use it in AI Exam Assistant.');
      setForm(emptyForm);
      setFile(null);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Official PDF import failed.'); }
    finally { setBusy(false); }
  }

  async function upload() {
    if (!file) { setError('Choose a PDF textbook first.'); return; }
    if (file.type !== 'application/pdf' || file.size > 50 * 1024 * 1024) {
      setError('Select a valid PDF no larger than 50 MB.'); return;
    }
    if (!form.title.trim() || !form.subjectName.trim() || !form.gradeLevel.trim() || !form.sourceUrl.trim()) { setError('Confirm the textbook title, subject, grade and official source URL.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const base64 = await readPdfBase64(file);
      const response = await fetch(API + '/api/platform-library/textbooks', {
        method: 'POST', headers,
        body: JSON.stringify({ ...form, fileName: file.name, mimeType: 'application/pdf', base64 })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not save this textbook.');
      setNotice('Textbook saved to the shared ExamGuard library. Teachers can now use it in AI Exam Assistant.');
      setForm(emptyForm);
      setFile(null);
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Textbook upload failed.'); }
    finally { setBusy(false); }
  }

  async function remove(book: Textbook) {
    if (!window.confirm('Delete "' + book.title + '" from the shared textbook library? Teachers will no longer be able to select it.')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await fetch(API + '/api/platform-library/textbooks/' + book.id, { method: 'DELETE', headers });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.message || data.error || 'Could not delete this textbook.');
      setNotice('Textbook removed from the shared library.');
      await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed.'); }
    finally { setBusy(false); }
  }

  return <section className="admin-form-card platform-textbook-library">
    <div className="register-card-heading"><BookOpen size={22}/><div><h2>Central Textbook Library</h2><p>Shyiramo ibitabo byemewe kugira ngo AI ibihuze n’amasomo y’abarimu.</p></div></div>
    {error && <div className="admin-alert error">{error}</div>}
    {notice && <div className="admin-alert success">{notice}</div>}
    <div className="admin-toolbar"><div><h2>Verified REB book sources</h2><p>Hitamo igitabo cya REB, ufungure folder yacyo, ukoreshe link yuzuye ya PDF.</p></div></div>
    <div className="admin-staff-list"><div className="admin-muted"><a href={REB_S1_FOLDER_URL} target="_blank" rel="noopener noreferrer">Open official REB S1 Students’ Books & Teachers’ Guides 2026 folder</a></div>{verifiedRebBooks.map(book=><div key={book.gradeLevel + '-' + book.subjectName}><span className="staff-avatar"><BookOpen size={17}/></span><span><b>{book.title}</b><small>{book.gradeLevel} · {book.subjectName} · REB e-Learning</small></span><Button type="button" variant="outline" disabled={busy || classifying} onClick={()=>chooseOfficialBook(book)} >Use details</Button></div>)}</div>
    <div className="admin-approval-fields">
      <label>Textbook title<Input value={form.title} onChange={e=>setForm(v=>({...v,title:e.target.value}))} placeholder="e.g. Senior 2 Mathematics"/></label>
      <label>Subject<Input value={form.subjectName} onChange={e=>setForm(v=>({...v,subjectName:e.target.value}))} placeholder="Use the same subject name shown to teachers"/></label>
      <label>Subject code (optional)<Input value={form.subjectCode} onChange={e=>setForm(v=>({...v,subjectCode:e.target.value}))} placeholder="e.g. RW-MATHEMATICS"/></label>
      <label>Grade / level<Input value={form.gradeLevel} onChange={e=>setForm(v=>({...v,gradeLevel:e.target.value}))} placeholder="e.g. S2"/></label>
      <label>Pathway<select value={form.pathway} onChange={e=>setForm(v=>({...v,pathway:e.target.value}))}><option value="all">All pathways</option><option value="general">General</option><option value="core">Core</option><option value="basic">Basic</option><option value="languages">Languages</option><option value="non_languages">Non-languages</option><option value="humanities">Humanities</option><option value="sciences">Sciences</option><option value="art_humanities">Arts & Humanities</option></select></label>
      <label>Resource type<select value={form.resourceType} onChange={e=>setForm(v=>({...v,resourceType:e.target.value}))}><option value="student_book">Student Book</option><option value="teacher_guide">Teacher Guide</option><option value="syllabus">Syllabus</option><option value="past_paper">Past Paper</option><option value="marking_guide">Marking Guide</option><option value="other">Other</option></select></label>
      <label>Publisher (optional)<Input value={form.publisher} onChange={e=>setForm(v=>({...v,publisher:e.target.value}))} placeholder="Publisher name"/></label>
      <label>Edition (optional)<Input value={form.edition} onChange={e=>setForm(v=>({...v,edition:e.target.value}))} placeholder="Edition / year"/></label>
    </div>
    <div className="admin-approval-fields">
      <label>Official source<select value={form.sourcePlatform} onChange={e=>setForm(v=>({...v,sourcePlatform:e.target.value}))}><option value="REB e-Learning">REB e-Learning</option><option value="NESA Resources">NESA Resources</option><option value="Other approved source">Other approved source</option></select></label>
      <label>Official source URL (required)<Input value={form.sourceUrl} onChange={e=>setForm(v=>({...v,sourceUrl:e.target.value}))} placeholder="https://elearning.reb.rw/..."/></label>
      <label>Curriculum version<Input value={form.curriculumVersion} onChange={e=>setForm(v=>({...v,curriculumVersion:e.target.value}))} placeholder="e.g. Rwanda CBC 2025/2026"/></label>
      <label>Units and topics covered<textarea rows={3} value={form.unitTopics} onChange={e=>setForm(v=>({...v,unitTopics:e.target.value}))} placeholder="Andika units na topics biri muri iki gitabo."/></label>
    </div>
    <label className="platform-textbook-file">PDF textbook (maximum 50 MB)<input type="file" accept="application/pdf,.pdf" disabled={busy || classifying} onChange={e=>{setFile(e.target.files?.[0] ?? null);setClassificationNotes('');}}/></label>
    {file && <p className="admin-muted">{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</p>}
    <Button type="button" variant="outline" disabled={busy || classifying || !file} onClick={()=>void classify()}>{classifying?<LoaderCircle size={17} className="spin"/>:<BookOpen size={17}/>} Soma amakuru ya PDF ukoresheje AI</Button>
    <Button type="button" variant="outline" disabled={busy || classifying || !form.sourceUrl.trim() || !form.title.trim() || !form.subjectName.trim() || !form.gradeLevel.trim() || form.sourcePlatform === 'Other approved source'} onClick={()=>void importOfficial()}>{busy?<LoaderCircle size={17} className="spin"/>:<FileUp size={17}/>} Kurura PDF kuri REB / NESA</Button>
    <p className="admin-muted">Shyiramo link yuzuye ya PDF yo kuri REB cyangwa NESA.</p>
    {classificationNotes && <p className="admin-muted">AI classification notes: {classificationNotes}</p>}
    <Button type="button" className="admin-submit" disabled={busy || classifying || !file || !form.title.trim() || !form.subjectName.trim() || !form.gradeLevel.trim() || !form.sourceUrl.trim()} onClick={()=>void upload()}>{busy?<LoaderCircle size={17} className="spin"/>:<FileUp size={17}/>} Save to central library</Button>
    <div className="admin-toolbar"><div><h2>Stored textbooks ({books.length})</h2><p>Ibitabo abarimu na AI bashobora gukoresha.</p></div><Button type="button" variant="outline" disabled={busy} onClick={()=>void refresh()}>Refresh</Button></div>
    <div className="admin-staff-list">{books.map(book=><div key={book.id}><span className="staff-avatar"><BookOpen size={17}/></span><span><b>{book.title}</b><small>{book.subjectName}{book.gradeLevel ? ' · ' + book.gradeLevel : ''}{book.pathway && book.pathway !== 'all' ? ' · ' + book.pathway.replace(/_/g, ' ') : ''}{book.resourceType ? ' · ' + book.resourceType.replace(/_/g, ' ') : ''}{book.sourcePlatform ? ' · ' + book.sourcePlatform : ''} · {book.fileName} · {(book.fileSizeBytes/1024/1024).toFixed(1)} MB</small></span><button type="button" className="text-button" disabled={busy} onClick={()=>void remove(book)} aria-label={'Delete '+book.title}><Trash2 size={16}/></button></div>)}{books.length===0&&<div className="admin-empty">No textbooks have been added to the central library yet.</div>}</div>
  </section>;
}
