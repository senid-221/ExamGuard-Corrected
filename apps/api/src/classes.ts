import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';
export const classesRouter=Router();
const schema=z.object({section:z.string().trim().toUpperCase().regex(/^[A-Z]$/)});
const subjectSchema=z.object({name:z.string().trim().min(2).max(100),code:z.string().trim().max(30).optional().or(z.literal(''))});
classesRouter.get('/subjects',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
 try{const id=req.user!.institutionId!;const data=await withTenant(id,c=>c.query('SELECT id,name,code FROM subjects WHERE institution_id=$1 ORDER BY name',[id]));return res.json({subjects:data.rows});}catch(e){next(e);}
});
classesRouter.post('/subjects',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
 try{const p=subjectSchema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'INVALID_SUBJECT',message:'Enter a subject name and an optional short code.'});
 const id=req.user!.institutionId!;const created=await withTenant(id,async c=>{
  const duplicate=await c.query('SELECT id FROM subjects WHERE institution_id=$1 AND lower(name)=lower($2)',[id,p.data.name]);
  if(duplicate.rowCount)throw Object.assign(new Error('This subject already exists.'),{status:409});
  const result=await c.query('INSERT INTO subjects(institution_id,name,code) VALUES($1,$2,$3) RETURNING id,name,code',[id,p.data.name,p.data.code||null]);return result.rows[0];
 });return res.status(201).json({subject:created});
 }catch(e:any){if(e?.status)return res.status(e.status).json({error:'SUBJECT_EXISTS',message:e.message});if(e?.code==='23505')return res.status(409).json({error:'SUBJECT_CODE_EXISTS',message:'This subject code is already in use.'});next(e);}
});
classesRouter.get('/',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
 try{const id=req.user!.institutionId!;const data=await withTenant(id,async c=>{
  await c.query("INSERT INTO institution_classes(institution_id,grade,name,created_by) SELECT $1,grade,'S'||grade::text,$2 FROM generate_series(1,6) AS series(grade) ON CONFLICT(institution_id,name) DO NOTHING",[id,req.user!.id]);
  return c.query('SELECT c.id,c.name,c.grade,c.section,c.parent_id AS "parentId",count(u.id)::int AS "studentCount" FROM institution_classes c LEFT JOIN users u ON u.class_id=c.id AND u.role::text=$2 WHERE c.institution_id=$1 GROUP BY c.id ORDER BY c.grade,c.parent_id NULLS FIRST,c.section',[id,'student']);
 });return res.json({classes:data.rows});}catch(e){next(e);}
});
classesRouter.post('/:classId/subclasses',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
 try{const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'INVALID_SECTION',message:'Use one letter A to Z.'});
 const id=req.user!.institutionId!;const created=await withTenant(id,async c=>{
  const parent=await c.query('SELECT id,grade FROM institution_classes WHERE id=$1 AND institution_id=$2 AND parent_id IS NULL',[req.params.classId,id]);
  if(!parent.rowCount)throw Object.assign(new Error('Class not found.'),{status:404});
  const grade=parent.rows[0].grade,name='S'+grade+p.data.section;
  const result=await c.query('INSERT INTO institution_classes(institution_id,grade,section,name,parent_id,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,grade,section,parent_id AS "parentId"',[id,grade,p.data.section,name,parent.rows[0].id,req.user!.id]);return result.rows[0];
 });return res.status(201).json({class:created});
 }catch(e:any){if(e?.status)return res.status(e.status).json({error:'CLASS_NOT_FOUND',message:e.message});if(e?.code==='23505')return res.status(409).json({error:'SUBCLASS_EXISTS',message:'This Sub-class already exists.'});next(e);}
});
