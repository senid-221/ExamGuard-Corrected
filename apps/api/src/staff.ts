import { randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const staffRouter = Router();
const staffSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().email().max(254)
});

staffRouter.get('/', requireAuth, requireRoles('institution_admin', 'it_teacher'), async (req, res, next) => {
  try {
    const institutionId = req.user!.institutionId!;
    const visibleRole = req.user!.role === 'institution_admin' ? 'it_teacher' : 'teacher';
    const result = await withTenant(institutionId, client => client.query(
      `SELECT id, full_name AS "fullName", email, role, is_active AS "isActive", created_at AS "createdAt"
       FROM users WHERE institution_id = $1 AND role::text = $2 ORDER BY full_name`,
      [institutionId, visibleRole]
    ));
    const counts = await withTenant(institutionId, client => client.query(
      `SELECT role::text AS role, count(*)::int AS count FROM users
       WHERE institution_id = $1 GROUP BY role`, [institutionId]
    ));
    return res.json({ staff: result.rows, counts: Object.fromEntries(counts.rows.map(row => [row.role, row.count])) });
  } catch (error) { next(error); }
});

staffRouter.post('/', requireAuth, requireRoles('institution_admin', 'it_teacher'), async (req, res, next) => {
  try {
    const parsed = staffSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
    const institutionId = req.user!.institutionId!;
    const role = req.user!.role === 'institution_admin' ? 'it_teacher' : 'teacher';
    const temporaryPassword = randomBytes(9).toString('base64url');
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    const created = await withTenant(institutionId, async client => {
      const result = await client.query(
        `INSERT INTO users (institution_id, email, full_name, role, password_hash, is_active, must_change_password)
         VALUES ($1, $2, $3, $4, $5, true, true)
         RETURNING id, full_name AS "fullName", email, role, must_change_password AS "mustChangePassword", created_at AS "createdAt"`,
        [institutionId, parsed.data.email.toLowerCase(), parsed.data.fullName, role, passwordHash]
      );
      await client.query(
        `INSERT INTO audit_events (institution_id, actor_id, event_type, target_type, target_id, metadata)
         VALUES ($1, $2, $3, 'user', $4, $5::jsonb)`,
        [institutionId, req.user!.id, role + '.account.created', result.rows[0].id, JSON.stringify({ email: parsed.data.email.toLowerCase(), role })]
      );
      return result.rows[0];
    });
    return res.status(201).json({
      message: 'Account created. Copy the temporary password now; it will not be shown again.',
      staff: created, credentials: { email: created.email, temporaryPassword }, passwordShownOnce: true
    });
  } catch (error: any) {
    if (error?.code === '23505') return res.status(409).json({ error: 'EMAIL_ALREADY_IN_USE', message: 'This email address is already in use.' });
    next(error);
  }
});

staffRouter.post('/import', requireAuth, requireRoles('it_teacher'), async (req, res, next) => {
 try {
  const encoded=z.string().min(1).max(2000000).safeParse(req.body?.fileBase64);
  if(!encoded.success)return res.status(400).json({error:'INVALID_FILE',message:'Upload an Excel file smaller than 1.5 MB.'});
  const workbook=new ExcelJS.Workbook();
  const excelBuffer = Buffer.from(encoded.data, 'base64') as unknown as Parameters<typeof workbook.xlsx.load>[0];
  await workbook.xlsx.load(excelBuffer);
  const sheet=workbook.worksheets[0]; if(!sheet||sheet.rowCount<2)return res.status(400).json({error:'EMPTY_WORKBOOK',message:'Add a header row and at least one teacher.'});
  const headers=new Map<string,number>(); sheet.getRow(1).eachCell((c,n)=>headers.set(String(c.text||c.value||'').trim().toLowerCase(),n));
  const nc=headers.get('full name')??headers.get('fullname'), ec=headers.get('email');
  if(!nc||!ec)return res.status(400).json({error:'INVALID_COLUMNS',message:'Required columns: Full Name and Email.'});
  const rows:Array<{row:number;name:string;email:string}>=[], failures:Array<{row:number;reason:string}>=[];
  const seen=new Set<string>();
  sheet.eachRow((row,n)=>{if(n===1)return;const name=String(row.getCell(nc).text||'').trim(),email=String(row.getCell(ec).text||'').trim().toLowerCase();if(!name&&!email)return;if(name.length<2||name.length>160||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){failures.push({row:n,reason:'Full Name or Email is invalid.'});return;}if(seen.has(email)){failures.push({row:n,reason:'Email is repeated in this file.'});return;}seen.add(email);rows.push({row:n,name,email});});
  if(rows.length+failures.length>200)return res.status(413).json({error:'TOO_MANY_ROWS',message:'Import up to 200 teachers per file.'});
  if(!rows.length)return res.status(400).json({error:'NO_VALID_ROWS',message:'No valid teacher rows were found.',failures});
  const created:Array<{fullName:string;email:string;temporaryPassword:string}>=[];
  await withTenant(req.user!.institutionId!,async client=>{for(const item of rows){const temporaryPassword=randomBytes(9).toString('base64url'),hash=await bcrypt.hash(temporaryPassword,12);
   await client.query('SAVEPOINT teacher_import_row');
   try {
    const result=await client.query('INSERT INTO users (institution_id,email,full_name,role,password_hash,is_active,must_change_password) VALUES ($1,$2,$3,$4,$5,true,true) ON CONFLICT DO NOTHING RETURNING id,full_name AS "fullName",email',[req.user!.institutionId,item.email,item.name,'teacher',hash]);
    if(!result.rowCount){await client.query('RELEASE SAVEPOINT teacher_import_row');failures.push({row:item.row,reason:'This email is already registered.'});continue;}
    const teacher=result.rows[0];await client.query("INSERT INTO audit_events (institution_id,actor_id,event_type,target_type,target_id,metadata) VALUES ($1,$2,'teacher.account.created','user',$3,$4::jsonb)",[req.user!.institutionId,req.user!.id,teacher.id,JSON.stringify({email:item.email,source:'excel_import'})]);
    created.push({fullName:teacher.fullName,email:teacher.email,temporaryPassword});
    await client.query('RELEASE SAVEPOINT teacher_import_row');
   } catch (rowError:any) {
    await client.query('ROLLBACK TO SAVEPOINT teacher_import_row');
    await client.query('RELEASE SAVEPOINT teacher_import_row');
    if(rowError?.code==='23505'){failures.push({row:item.row,reason:'This email is already registered.'});continue;}
    throw rowError;
   }
  }});
  return res.status(201).json({imported:created.length,failed:failures.length,credentials:created,failures,passwordShownOnce:true});
 }catch(error){next(error);}
});
