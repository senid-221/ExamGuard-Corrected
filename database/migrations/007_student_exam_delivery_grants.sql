-- Least-privilege grants required by the student exam delivery endpoints.
-- RLS policies from migration 002 continue to enforce institution boundaries.
GRANT SELECT ON questions TO examguard_app;
GRANT SELECT ON exam_questions TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON attempt_answers TO examguard_app;
GRANT SELECT, INSERT, UPDATE ON exam_attempts TO examguard_app;
