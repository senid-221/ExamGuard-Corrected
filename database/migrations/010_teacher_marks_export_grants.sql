-- Read access needed by teacher marks exports. RLS continues to enforce tenant isolation.
GRANT SELECT ON examinations, users, exam_attempts, questions, exam_questions TO examguard_app;
