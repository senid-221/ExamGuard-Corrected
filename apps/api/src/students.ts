import { randomInt, createCipheriv, createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { requireAuth, requireRoles } from './auth.js';
import { withTenant } from './db.js';

export const studentsRouter = Router();
const studentSchema = z.object({
  classId: z.string().uuid(),
  sdmsCode: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9._/-]+$/),
  fullName: z.string().trim().min(2).max(160),
  identityPhotoDataUrl: z.string().max(2_000_000).optional(),
  identityConsent: z.literal(true).optional()
}).refine(v => !v.identityPhotoDataUrl || v.identityConsent === true, { message: 'Photo consent is required.' });
const words = ['Mango','River','Cloud','Tiger','Maple','Lemon','Sunny','Green','Cedar','Coral','Panda','Robin'];
function generateTemporaryPassword() {
  const first = words[randomInt(words.length)];
  let second = words[randomInt(words.length)];
  while (second === first) second = words[randomInt(words.length)];
  return `${first}${second}${randomInt(1000, 10000)}`;
}
function encryptPhoto(dataUrl: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(dataUrl);
  if (!match) throw Object.assign(new Error('Upload a JPEG, PNG or WebP student photo.'), { status: 400 });
  const photo = Buffer.from(match[2], 'base64');
  if (photo.length < 1_000 || photo.length > 1_400_000) throw Object.assign(new Error('Photo must be between 1 KB and 1.4 MB.'), { status: 413 });
  const encryptionKey = process.env.IDENTITY_ENCRYPTION_KEY;
  if (!encryptionKey || !/^[a-fA-F0-9]{64}$/.test(encryptionKey)) throw new Error('IDENTITY_ENCRYPTION_KEY must be configured as 64 hexadecimal characters.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(encryptionKey, 'hex'), iv);
  const encryptedPhoto = Buffer.concat([cipher.update(photo), cipher.final()]);
  return { encryptedPhoto, iv, authTag: cipher.getAuthTag(), mimeType: match[1], photoSha256: createHash('sha256').update(photo).digest('hex') };
}
async function savePhoto(client: any, studentId: string, institutionId: string, dataUrl: string) {
  const p = encryptPhoto(dataUrl);
  await client.query(
    `INSERT INTO student_identity_photos (student_id,institution_id,encrypted_photo,iv,auth_tag,mime_type,photo_sha256,consent_recorded_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now())
     ON CONFLICT(student_id) DO UPDATE SET encrypted_photo=EXCLUDED.encrypted_photo,iv=EXCLUDED.iv,
       auth_tag=EXCLUDED.auth_tag,mime_type=EXCLUDED.mime_type,photo_sha256=EXCLUDED.photo_sha256,consent_recorded_at=now(),captured_at=now()`,
    [studentId,institutionId,p.encryptedPhoto,p.iv,p.authTag,p.mimeType,p.photoSha256]
  );
  return p.photoSha256;
}
async function createStudent(client: any, institutionId: string, actorId: string, classId: string, sdmsCode: string, fullName: string, photoDataUrl?: string) {
  const password = generateTemporaryPassword();
  const passwordHash = await bcrypt.hash(password, 12);
  const code = sdmsCode.trim().toUpperCase();
  const inserted = await client.query(
    `INSERT INTO users (institution_id,email,sdms_code,full_name,role,password_hash,must_change_password,class_id)
     VALUES ($1,NULL,$2,$3,'student',$4,true,$5)
     RETURNING id,sdms_code,full_name,class_id`,
    [institutionId,code,fullName.trim(),passwordHash,classId]
  );
  const student = inserted.rows[0];
  let photoSha256: string | null = null;
  if (photoDataUrl) photoSha256 = await savePhoto(client, student.id, institutionId, photoDataUrl);
  await client.query(
    `INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
     VALUES($1,$2,'student.account.created','user',$3,$4::jsonb)`,
    [institutionId,actorId,student.id,JSON.stringify({sdmsCode:code,identityPhotoCaptured:Boolean(photoDataUrl),photoSha256})]
  );
  return { student, temporaryPassword: password };
}

studentsRouter.get('/', requireAuth, requireRoles('it_teacher'), async (req,res,next) => {
  try {
    const classId = z.string().uuid().safeParse(req.query.classId);
    if (!classId.success) return res.status(400).json({error:'CLASS_ID_REQUIRED'});
    const institutionId=req.user!.institutionId!;
    const data=await withTenant(institutionId, client=>client.query(
      `SELECT u.id,u.sdms_code AS "sdmsCode",u.full_name AS "fullName",u.class_id AS "classId",
              u.is_active AS "isActive",u.created_at AS "createdAt",
              (p.student_id IS NOT NULL) AS "hasIdentityPhoto"
       FROM users u LEFT JOIN student_identity_photos p ON p.student_id=u.id AND p.institution_id=u.institution_id
       WHERE u.institution_id=$1 AND u.class_id=$2 AND u.role::text='student'
       ORDER BY u.full_name`,[institutionId,classId.data]));
    res.json({students:data.rows});
  } catch(e){next(e);}
});

studentsRouter.get('/:studentId', requireAuth, requireRoles('it_teacher'), async(req,res,next)=>{
  try {
    const id=z.string().uuid().safeParse(req.params.studentId);
    if(!id.success)return res.status(400).json({error:'INVALID_STUDENT_ID'});
    const data=await withTenant(req.user!.institutionId!,client=>client.query(
      `SELECT u.id,u.sdms_code AS "sdmsCode",u.full_name AS "fullName",u.class_id AS "classId",
              u.is_active AS "isActive",u.created_at AS "createdAt",c.name AS "className",
              p.student_id IS NOT NULL AS "hasIdentityPhoto",p.captured_at AS "photoCapturedAt"
       FROM users u JOIN institution_classes c ON c.id=u.class_id AND c.institution_id=u.institution_id
       LEFT JOIN student_identity_photos p ON p.student_id=u.id AND p.institution_id=u.institution_id
       WHERE u.id=$1 AND u.institution_id=$2 AND u.role::text='student'`,[id.data,req.user!.institutionId]));
    if(!data.rowCount)return res.status(404).json({error:'STUDENT_NOT_FOUND'});
    res.json({student:data.rows[0]});
  }catch(e){next(e);}
});

studentsRouter.post('/import', requireAuth, requireRoles('it_teacher'), async(req,res,next)=>{
  try{
    const body=z.object({classId:z.string().uuid(),fileBase64:z.string().min(1).max(2_100_000)}).safeParse(req.body);
    if(!body.success)return res.status(400).json({error:'INVALID_IMPORT_INPUT',message:'Choose a class and a valid Excel workbook.'});
    const buffer=Buffer.from(body.data.fileBase64,'base64');
    if(buffer.length>1_500_000)return res.status(413).json({error:'FILE_TOO_LARGE',message:'Excel workbook must be smaller than 1.5 MB.'});
    // Excel table metadata is optional for this import. Some spreadsheet
    // editors write table relationships that ExcelJS cannot resolve and its
    // worksheet model loader then crashes while reading table.name. Ignore
    // tableParts and read the underlying worksheet cells instead.
    const workbook=new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as any, { ignoreNodes: ['tableParts'] });
    } catch (error) {
      console.error('[students/import] workbook parsing failed', error);
      return res.status(400).json({
        error: 'INVALID_EXCEL_WORKBOOK',
        message: 'The Excel file could not be read. Save it as a standard .xlsx workbook and try again.'
      });
    }
    const sheet=workbook.worksheets[0];
    if(!sheet)return res.status(400).json({error:'EMPTY_WORKBOOK'});
    const header=sheet.getRow(1).values as unknown[];
    const norm=(v:unknown)=>String(v??'').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ');
    const headers=header.map(norm);
    const codeIndex=headers.findIndex(v=>['sdms code','sdms','student code','registration number'].includes(v));
    const nameIndex=headers.findIndex(v=>['full name','student name','name'].includes(v));
    if(codeIndex<0||nameIndex<0)return res.status(400).json({error:'INVALID_COLUMNS',message:'Excel must contain columns named SDMS Code and Full Name.'});
    if(sheet.rowCount>202)return res.status(400).json({error:'TOO_MANY_ROWS',message:'Import up to 200 students at a time.'});
    const rows:Array<{row:number;code:string;name:string}>=[];
    for(let n=2;n<=sheet.rowCount;n++){
      const row=sheet.getRow(n);
      const code=String(row.getCell(codeIndex).text??'').trim();
      const name=String(row.getCell(nameIndex).text??'').trim();
      if(!code&&!name)continue;
      if(code.length<2||code.length>40||!/^[A-Za-z0-9._/-]+$/.test(code)||name.length<2||name.length>160)
        return res.status(400).json({error:'INVALID_ROW',message:`Check row ${n}: SDMS Code and Full Name are required and must be valid.`});
      rows.push({row:n,code:code.toUpperCase(),name});
    }
    if(!rows.length)return res.status(400).json({error:'NO_STUDENTS_FOUND'});
    if(new Set(rows.map(r=>r.code)).size!==rows.length)return res.status(400).json({error:'DUPLICATE_CODES_IN_FILE',message:'The Excel file contains duplicate SDMS codes.'});
    const institutionId=req.user!.institutionId!;
    const classCheck=await withTenant(institutionId,client=>client.query('SELECT id FROM institution_classes WHERE id=$1 AND institution_id=$2 AND parent_id IS NOT NULL',[body.data.classId,institutionId]));
    if(!classCheck.rowCount)return res.status(400).json({error:'INVALID_CLASS',message:'Choose a valid Sub-class.'});
    const credentials:any[]=[],failures:any[]=[];
    for(const row of rows){
      try{
        const result=await withTenant(institutionId,client=>createStudent(client,institutionId,req.user!.id,body.data.classId,row.code,row.name));
        credentials.push({row:row.row,sdmsCode:result.student.sdms_code,fullName:result.student.full_name,temporaryPassword:result.temporaryPassword});
      }catch(e:any){
        // Keep database details in server logs only; return a safe, actionable
        // explanation to the IT Teacher instead of hiding every failure.
        console.error('[students/import] row creation failed', {
          row: row.row,
          code: e?.code ?? null,
          constraint: e?.constraint ?? null,
          table: e?.table ?? null,
          column: e?.column ?? null
        });
        let reason = 'Could not create this student. Please contact your administrator with the import row number.';
        if (e?.code === '23505') {
          reason = ['users_institution_sdms_code_unique','students_sdms_code_global_unique'].includes(e?.constraint)
            ? 'This SDMS Code is already registered.'
            : 'This record conflicts with an existing database record.';
        } else if (e?.code === '23503') {
          reason = 'The selected class or account reference is no longer valid. Refresh the class list and try again.';
        } else if (e?.code === '23502' && e?.table === 'users' && e?.column === 'email') {
          reason = 'Database migration required: the users.email column must allow NULL for SDMS-based student accounts. Ask the administrator to apply migration 031_student_email_nullable.sql.';
        } else if (e?.code === '23502') {
          reason = 'A required database field is missing. Contact the system administrator with the import row number.';
        } else if (e?.code === '23514') {
          reason = 'One of the student details does not meet the database validation rules. Check the SDMS Code and Full Name.';
        } else if (e?.code === '42501') {
          reason = 'The database denied permission to create this student. Contact the system administrator.';
        } else if (e?.code) {
          reason = `The database rejected this student (error ${e.code}). Contact the system administrator.`;
        }
        failures.push({row:row.row,sdmsCode:row.code,reason});
      }
    }
    res.status(201).json({imported:credentials.length,failed:failures.length,credentials,failures,photoStep:'Add each student face photo from their student details.'});
  }catch(e){next(e);}
});

studentsRouter.post('/:studentId/identity-photo',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
  try{
    const id=z.string().uuid().safeParse(req.params.studentId);
    const body=z.object({identityPhotoDataUrl:z.string().max(2_000_000),identityConsent:z.literal(true)}).safeParse(req.body);
    if(!id.success||!body.success)return res.status(400).json({error:'INVALID_INPUT',message:'A student photo and school authorization are required.'});
    const institutionId=req.user!.institutionId!;
    const photoHash=await withTenant(institutionId,async client=>{
      const student=await client.query(`SELECT id FROM users WHERE id=$1 AND institution_id=$2 AND role::text='student'`,[id.data,institutionId]);
      if(!student.rowCount)return null;
      const hash=await savePhoto(client,id.data,institutionId,body.data.identityPhotoDataUrl);
      await client.query(`INSERT INTO audit_events(institution_id,actor_id,event_type,target_type,target_id,metadata)
       VALUES($1,$2,'student.identity_photo.updated','user',$3,$4::jsonb)`,
       [institutionId,req.user!.id,id.data,JSON.stringify({photoSha256:hash})]);
      return hash;
    });
    if(!photoHash)return res.status(404).json({error:'STUDENT_NOT_FOUND'});
    res.status(200).json({message:'Student identity photo saved securely.',photoSha256:photoHash});
  }catch(e:any){if(e?.status)return res.status(e.status).json({error:'INVALID_PHOTO',message:e.message});next(e);}
});

studentsRouter.post('/',requireAuth,requireRoles('it_teacher'),async(req,res,next)=>{
  try{
    const parsed=studentSchema.safeParse(req.body);
    if(!parsed.success)return res.status(400).json({error:'INVALID_INPUT',details:parsed.error.flatten()});
    const institutionId=req.user!.institutionId!;
    const result=await withTenant(institutionId,async client=>{
      const classCheck=await client.query('SELECT id FROM institution_classes WHERE id=$1 AND institution_id=$2 AND parent_id IS NOT NULL',[parsed.data.classId,institutionId]);
      if(!classCheck.rowCount)throw Object.assign(new Error('Choose a valid Sub-class.'),{status:400});
      return createStudent(client,institutionId,req.user!.id,parsed.data.classId,parsed.data.sdmsCode,parsed.data.fullName,parsed.data.identityPhotoDataUrl);
    });
    res.status(201).json({message:'Student account created. Copy the temporary password now.',student:result.student,credentials:{sdmsCode:result.student.sdms_code,temporaryPassword:result.temporaryPassword},passwordShownOnce:true});
  }catch(e:any){if(e?.status)return res.status(e.status).json({error:'INVALID_INPUT',message:e.message});if(e?.code==='23505')return res.status(409).json({error:'SDMS_CODE_ALREADY_EXISTS'});next(e);}
});
