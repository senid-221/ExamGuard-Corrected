-- Rwanda national curriculum subject catalogue, based on Ministerial Order No. 001/MINEDUC/2026.
-- Safe to run more than once. Existing institutions are backfilled; future institutions
-- are seeded automatically by the teacher-workspace options endpoint.
BEGIN;
GRANT INSERT ON public.subjects TO examguard_runtime;
INSERT INTO public.subjects (institution_id, name, code)
SELECT i.id, c.name, c.code
FROM public.institutions i
CROSS JOIN (VALUES
  ('Kinyarwanda', 'RW-KINYARWANDA'),
  ('Rwanda Sign Language', 'RW-SIGN-LANGUAGE'),
  ('English', 'RW-ENGLISH'),
  ('French', 'RW-FRENCH'),
  ('Kiswahili', 'RW-KISWAHILI'),
  ('Mathematics', 'RW-MATHEMATICS'),
  ('Basic Mathematics', 'RW-BASIC-MATHS'),
  ('Social Studies and Religious Education', 'RW-SOCIAL-RELIGIOUS'),
  ('Science and Elementary Technology (SET)', 'RW-SET'),
  ('Creative Arts (Fine Arts and Music)', 'RW-CREATIVE-ARTS'),
  ('Physical Education and Sports', 'RW-PE-SPORTS'),
  ('Co-curricular Activities', 'RW-CO-CURRICULAR'),
  ('Physics', 'RW-PHYSICS'),
  ('Chemistry', 'RW-CHEMISTRY'),
  ('Biology and Health Sciences', 'RW-BIOLOGY-HEALTH'),
  ('Geography and Environment', 'RW-GEOGRAPHY-ENV'),
  ('Geography', 'RW-GEOGRAPHY'),
  ('History and Citizenship', 'RW-HISTORY-CITIZENSHIP'),
  ('History', 'RW-HISTORY'),
  ('Entrepreneurship', 'RW-ENTREPRENEURSHIP'),
  ('Information and Communication Technology (ICT)', 'RW-ICT'),
  ('Religion and Ethics', 'RW-RELIGION-ETHICS'),
  ('Music, Dance and Drama', 'RW-MUSIC-DANCE-DRAMA'),
  ('Fine Arts and Crafts', 'RW-FINE-ARTS-CRAFTS'),
  ('Home Sciences', 'RW-HOME-SCIENCES'),
  ('Farming (Agriculture and Animal Husbandry)', 'RW-FARMING'),
  ('Psychology', 'RW-PSYCHOLOGY'),
  ('Literature in English', 'RW-LITERATURE-ENGLISH'),
  ('Economics', 'RW-ECONOMICS'),
  ('General and Religious Studies', 'RW-GENERAL-RELIGIOUS'),
  ('Financial Accounting', 'RW-FINANCIAL-ACCOUNTING'),
  ('Management Accounting', 'RW-MANAGEMENT-ACCOUNTING'),
  ('Taxation', 'RW-TAXATION'),
  ('Auditing', 'RW-AUDITING'),
  ('General Studies and Communication Skills', 'RW-GENERAL-COMMS'),
  ('Mathematics for Accounting', 'RW-MATHS-ACCOUNTING'),
  ('ICT in Accounting', 'RW-ICT-ACCOUNTING'),
  ('Fundamentals of Nursing', 'RW-NURSING-FUNDAMENTALS'),
  ('Clinical Attachment', 'RW-CLINICAL-ATTACHMENT'),
  ('Holiday Clinical Placement', 'RW-CLINICAL-PLACEMENT'),
  ('Ethics and Professional Code of Conduct', 'RW-PROFESSIONAL-ETHICS'),
  ('Medical Pathologies and Infectious Diseases', 'RW-MEDICAL-PATHOLOGIES'),
  ('Surgical Pathologies', 'RW-SURGICAL-PATHOLOGIES'),
  ('Pharmacology', 'RW-PHARMACOLOGY'),
  ('Maternal and Child Health', 'RW-MATERNAL-CHILD-HEALTH'),
  ('Citizenship', 'RW-CITIZENSHIP')
) AS c(name, code)
ON CONFLICT (institution_id, code) DO NOTHING;
COMMIT;
