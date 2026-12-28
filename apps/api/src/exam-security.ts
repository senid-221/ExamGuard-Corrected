import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const examSecurityRouter = Router();
const attemptParams = z.object({ attemptId: z.string().uuid() });
const violationBody = z.object({ event: z.enum(['tab_hidden','window_blur','fullscreen_exit','new_tab_shortcut','navigation_attempt','reload_attempt','print_attempt','page_exit_attempt']), detail: z.string().max(200).optional() });

/** Server-authoritative deadline check. The browser timer is display-only. */
async function finalizeIfExpired(client: any, attemptId: string, studentId: string, institutionId: string) {
  const found = await client.query(
    `SELECT a.id, a.status, a.started_at, e.duration_minutes
     FROM exam_attempts a JOIN examinations e ON e.id = a.exam_id
     WHERE a.id=$1 AND a.student_id=$2 AND a.institution_id=$3 FOR UPDATE OF a`,
    [attemptId, studentId, institutionId]
  );
  const attempt = found.rows[0];
  if (!attempt) return { error: 'ATTEMPT_NOT_FOUND' };
  const identity = await client.query(
    `SELECT status FROM student_identity_match_reviews WHERE attempt_id=$1 AND student_id=$2 AND institution_id=$3`,
    [attemptId, studentId, institutionId]
  );
  if (identity.rows[0]?.status !== 'approved') return { error: 'IDENTITY_APPROVAL_REQUIRED' };
  if (attempt.status !== 'in_progress') return { finished: true, status: attempt.status };
  const deadline = new Date(new Date(attempt.started_at).getTime() + Number(attempt.duration_minutes) * 60_000);
  if (Date.now() < deadline.getTime()) return { finished: false, deadline };
  await client.query(
    `UPDATE exam_attempts SET status='auto_submitted', submitted_at=now(), ended_reason='time_expired' WHERE id=$1`,
    [attemptId]
  );
  await client.query(
    `INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
     VALUES($1,$2,'exam.auto_submitted','exam_attempt',$3,'{"reason":"time_expired"}'::jsonb)`,
    [institutionId, studentId, attemptId]
  );
  return { finished: true, status: 'auto_submitted', deadline };
}

examSecurityRouter.post('/attempts/:attemptId/violations', requireAuth, requireRoles('student'), async (req,res,next) => {
  try {
    const params=attemptParams.safeParse(req.params), body=violationBody.safeParse(req.body);
    if(!params.success || !body.success) return res.status(400).json({error:'INVALID_INPUT'});
    const result=await withTenant(req.user!.institutionId!, async client => {
      const timing=await finalizeIfExpired(client,params.data.attemptId,req.user!.id,req.user!.institutionId!);
      if(timing.finished) return { ...timing, warning:false, violations:0 };
      const previous=await client.query(
        `SELECT violation_count,last_violation_at FROM exam_attempts
         WHERE id=$1 AND student_id=$2 AND institution_id=$3 AND status='in_progress' FOR UPDATE`,
        [params.data.attemptId,req.user!.id,req.user!.institutionId!]
      );
      if (!previous.rowCount) return {error:'ATTEMPT_NOT_ACTIVE'};
      const lastIncident=previous.rows[0].last_violation_at ? new Date(previous.rows[0].last_violation_at).getTime() : 0;
      if (lastIncident && Date.now()-lastIncident < 3_000) {
        return {finished:false,warning:false,duplicate:true,violations:Number(previous.rows[0].violation_count),message:'Related browser focus events were grouped as one incident.'};
      }
      const updated=await client.query(
        `UPDATE exam_attempts SET violation_count=violation_count+1,last_violation_at=now()
         WHERE id=$1 AND student_id=$2 AND institution_id=$3 AND status='in_progress'
         RETURNING violation_count`,
        [params.data.attemptId,req.user!.id,req.user!.institutionId!]
      );
      if(!updated.rowCount) return {error:'ATTEMPT_NOT_ACTIVE'};
      const count=Number(updated.rows[0].violation_count);
      await client.query(
        `INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
         VALUES($1,$2,'exam.integrity_violation','exam_attempt',$3,$4::jsonb)`,
        [req.user!.institutionId,req.user!.id,params.data.attemptId,JSON.stringify({event:body.data.event,detail:body.data.detail ?? null,violationCount:count})]
      );
      if(count>=2) {
        await client.query(`UPDATE exam_attempts SET status='voided',submitted_at=now(),ended_reason='second_integrity_violation' WHERE id=$1`,[params.data.attemptId]);
        await client.query('UPDATE users SET blocked_until=now()+interval \'1 hour\' WHERE id=$1 AND institution_id=$2',[req.user!.id,req.user!.institutionId]);
        await client.query(
          `INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
           VALUES($1,$2,'exam.account_locked','user',$2,'{"reason":"second_integrity_violation","lockout_minutes":60}'::jsonb)`,
          [req.user!.institutionId,req.user!.id]
        );
        return {finished:true,status:'voided',warning:false,violations:count,blockedMinutes:60};
      }
      return {finished:false,warning:true,violations:count,message:'Warning: stay on the examination page. A second violation will end your exam.'};
    });
    if(result.error) return res.status(result.error === 'IDENTITY_APPROVAL_REQUIRED' ? 423 : 404).json(result);
    return res.json(result);
  } catch(error){next(error);}
});

examSecurityRouter.post('/attempts/:attemptId/submit', requireAuth, requireRoles('student'), async(req,res,next)=>{
  try{
    const params=attemptParams.safeParse(req.params);
    if(!params.success) return res.status(400).json({error:'INVALID_INPUT'});
    const result=await withTenant(req.user!.institutionId!,async client=>{
      const found=await client.query(
        `SELECT a.id,a.status,a.started_at,e.duration_minutes FROM exam_attempts a
         JOIN examinations e ON e.id=a.exam_id WHERE a.id=$1 AND a.student_id=$2 AND a.institution_id=$3 FOR UPDATE OF a`,
        [params.data.attemptId,req.user!.id,req.user!.institutionId!]
      );
      const a=found.rows[0]; if(!a) return {error:'ATTEMPT_NOT_FOUND'};
      const identity=await client.query(
        `SELECT status FROM student_identity_match_reviews WHERE attempt_id=$1 AND student_id=$2 AND institution_id=$3`,
        [params.data.attemptId,req.user!.id,req.user!.institutionId]
      );
      if(identity.rows[0]?.status!=='approved') return {error:'IDENTITY_APPROVAL_REQUIRED'};
      if(a.status!=='in_progress') return {status:a.status,alreadyFinished:true};
      const deadline=new Date(new Date(a.started_at).getTime()+Number(a.duration_minutes)*60000);
      const expired=Date.now()>=deadline.getTime();
      await client.query(
        `UPDATE exam_attempts SET status=$2,submitted_at=now(),ended_reason=$3 WHERE id=$1`,
        [a.id,expired?'auto_submitted':'submitted',expired?'time_expired':'student_submitted']
      );
      return {status:expired?'auto_submitted':'submitted',blockedMinutes:0};
    });
    if(result.error) return res.status(result.error === 'IDENTITY_APPROVAL_REQUIRED' ? 423 : 404).json(result);
    return res.json(result);
  }catch(error){next(error);}
});
