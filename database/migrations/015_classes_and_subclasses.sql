CREATE TABLE IF NOT EXISTS institution_classes (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
 grade SMALLINT NOT NULL CHECK(grade BETWEEN 1 AND 6),
 section CHAR(1), name TEXT NOT NULL,
 parent_id UUID REFERENCES institution_classes(id) ON DELETE CASCADE,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK((parent_id IS NULL AND section IS NULL AND name='S'||grade::text) OR (parent_id IS NOT NULL AND section BETWEEN 'A' AND 'Z' AND name='S'||grade::text||section)),
 UNIQUE(institution_id,name)
);
CREATE INDEX IF NOT EXISTS institution_classes_tenant_idx ON institution_classes(institution_id,grade);
ALTER TABLE users ADD COLUMN IF NOT EXISTS class_id UUID REFERENCES institution_classes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS users_class_id_idx ON users(class_id) WHERE class_id IS NOT NULL;
ALTER TABLE institution_classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE institution_classes FORCE ROW LEVEL SECURITY;
CREATE POLICY institution_classes_tenant_isolation ON institution_classes USING(institution_id=public.app_current_institution_id()) WITH CHECK(institution_id=public.app_current_institution_id());
GRANT SELECT,INSERT ON institution_classes TO examguard_app;
GRANT SELECT(class_id) ON users TO examguard_app;
GRANT UPDATE(class_id) ON users TO examguard_app;
