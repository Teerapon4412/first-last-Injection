import express from 'express';
import multer from 'multer';
import pg from 'pg';
import { google } from 'googleapis';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';

const app = express();
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const required = process.env.WORKER_ONLY==='true'
  ? ['DATABASE_URL','LINE_CHANNEL_ACCESS_TOKEN','LINE_GROUP_ID']
  : ['DATABASE_URL','LINE_CHANNEL_ID','LIFF_ID','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','GOOGLE_OAUTH_REFRESH_TOKEN','GOOGLE_DRIVE_FOLDER_ID','ADMIN_TOKEN'];
const missing = required.filter(k => !process.env[k]);
if (missing.length) console.warn('Missing configuration:', missing.join(', '));
const oauth = new google.auth.OAuth2(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN });
const drive = google.drive({ version:'v3', auth:oauth });

app.use(express.json({limit:'64kb'}));
app.use(express.static(path.resolve('public')));
const upload = multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1}});
const safeId = id => /^[A-Za-z0-9_-]{8,100}$/.test(String(id||''));

async function lineUser(req,res,next) {
  try {
    if (!process.env.LINE_CHANNEL_ID) throw new Error('LINE configuration missing');
    const token = (req.headers.authorization||'').replace(/^Bearer /,'');
    if (!token) return res.status(401).json({ok:false,error:'กรุณาเข้าสู่ LINE'});
    const body = new URLSearchParams({id_token:token,client_id:process.env.LINE_CHANNEL_ID});
    const reply = await fetch('https://api.line.me/oauth2/v2.1/verify',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body});
    const data = await reply.json();
    if (!reply.ok || !data.sub || String(data.aud)!==String(process.env.LINE_CHANNEL_ID)) return res.status(401).json({ok:false,error:'LINE token ไม่ถูกต้อง'});
    req.userId = data.sub;
    next();
  } catch(e) { next(e); }
}
function admin(req,res,next) {
  if (!process.env.ADMIN_TOKEN || req.headers['x-admin-token']!==process.env.ADMIN_TOKEN) return res.status(401).json({ok:false,error:'ไม่มีสิทธิ์ดูรายงาน'});
  next();
}
function validate(p) {
  if(!p||typeof p!=='object'||Array.isArray(p))throw new Error('ข้อมูลไม่ถูกต้อง');
  const keys=['recordId','reporterName','inspectionType','machineNo','partCode','checkedAt','leaderName','shift','inspectionStatus'];
  for (const k of keys) if (!String(p[k]||'').trim()) throw new Error('กรุณากรอก '+k);
  if (!safeId(p.recordId) || !['First Piece','Last Piece'].includes(p.inspectionType) || !['OK','NG'].includes(p.inspectionStatus) || !Number.isFinite(Date.parse(p.checkedAt))) throw new Error('ข้อมูลไม่ถูกต้อง');
  for (const k of keys) if (String(p[k]).length>200) throw new Error('ข้อมูลยาวเกินไป');
}
function exposed(row) {return {recordId:row.record_id,reporterName:row.reporter_name,inspectionType:row.inspection_type,machineNo:row.machine_no,partCode:row.part_code,checkedAt:row.checked_at,leaderName:row.leader_name,shift:row.shift,inspectionStatus:row.inspection_status,status:row.status,notificationStatus:row.notification_status,hasImage:!!row.image_file_id};}

app.get('/health',(_req,res)=>res.json({ok:true}));
app.get('/api/config',(_req,res)=>res.json({liffId:process.env.LIFF_ID||''}));
app.post('/api/records',lineUser,async(req,res,next)=>{
  try {
    const p=req.body;
    try{validate(p);}catch(e){return res.status(400).json({ok:false,error:e.message});}
    await db.query(`INSERT INTO piece_inspections(record_id,user_id,reporter_name,inspection_type,machine_no,part_code,checked_at,leader_name,shift,inspection_status)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(record_id) DO NOTHING`,[p.recordId,req.userId,p.reporterName,p.inspectionType,p.machineNo,p.partCode,p.checkedAt,p.leaderName,p.shift,p.inspectionStatus]);
    const {rows:[row]}=await db.query('SELECT * FROM piece_inspections WHERE record_id=$1',[p.recordId]);
    if(row.user_id!==req.userId) return res.status(409).json({ok:false,error:'เลขที่บันทึกถูกใช้แล้ว'});
    if(row.inspection_type!==p.inspectionType||row.machine_no!==p.machineNo||row.part_code!==p.partCode||row.inspection_status!==p.inspectionStatus||row.reporter_name!==p.reporterName||row.leader_name!==p.leaderName||row.shift!==p.shift||new Date(row.checked_at).getTime()!==Date.parse(p.checkedAt))
      return res.status(409).json({ok:false,error:'ข้อมูลรายการเดิมไม่ตรงกับแบบฟอร์ม กรุณาตรวจรายการค้างก่อนส่งใหม่'});
    res.json({ok:true,record:exposed(row)});
  }catch(e){next(e);}
});
app.get('/api/records/:id',lineUser,async(req,res,next)=>{
  try {
    const {rows:[row]}=await db.query('SELECT * FROM piece_inspections WHERE record_id=$1 AND user_id=$2',[req.params.id,req.userId]);
    if(!row)return res.status(404).json({ok:false,error:'ไม่พบรายการ'});
    res.json({ok:true,record:exposed(row)});
  }catch(e){next(e);}
});
app.post('/api/records/:id/image',lineUser,upload.single('image'),async(req,res,next)=>{
  let uploadToken;
  try {
    if(!safeId(req.params.id)||!req.file||!['image/jpeg','image/png','image/webp'].includes(req.file.mimetype))return res.status(400).json({ok:false,error:'ต้องแนบ JPG, PNG หรือ WEBP ไม่เกิน 5 MB'});
    const id=req.params.id;
    const {rows:[row]}=await db.query('SELECT * FROM piece_inspections WHERE record_id=$1 AND user_id=$2',[id,req.userId]);
    if(!row)return res.status(404).json({ok:false,error:'ไม่พบรายการ'});
    if(row.status==='complete')return res.json({ok:true,record:exposed(row)});
    uploadToken=randomUUID();
    const claimed=await db.query(`UPDATE piece_inspections SET status='uploading',upload_started_at=now(),upload_token=$3,updated_at=now()
      WHERE record_id=$1 AND user_id=$2 AND (status='pending' OR (status='uploading' AND upload_started_at<now()-interval '10 minutes')) RETURNING record_id`,[id,req.userId,uploadToken]);
    if(!claimed.rowCount)return res.status(409).json({ok:false,error:'กำลังอัปโหลดรูปจากอีกคำขอ กรุณารอสักครู่แล้วตรวจสถานะ'});
    const name=`${id}_condition.${req.file.mimetype.split('/')[1].replace('jpeg','jpg')}`;
    // On uncertain database results, reuse an existing image under the same ID.
    const escaped=name.replace(/'/g,"\\'");
    const prior=await drive.files.list({q:`name = '${escaped}' and '${process.env.GOOGLE_DRIVE_FOLDER_ID}' in parents and trashed = false`,fields:'files(id,name)',pageSize:10});
    if((prior.data.files||[]).length>1)throw new Error('พบรูปซ้ำใน Drive กรุณาตรวจรายการก่อนส่งใหม่');
    const file=prior.data.files?.[0] || (await drive.files.create({requestBody:{name,parents:[process.env.GOOGLE_DRIVE_FOLDER_ID]},media:{mimeType:req.file.mimetype,body:Readable.from(req.file.buffer)},fields:'id,name'})).data;
    const result=await db.query(`UPDATE piece_inspections SET image_file_id=$1,status='complete',upload_token=NULL,updated_at=now()
      WHERE record_id=$2 AND user_id=$3 AND status='uploading' AND upload_token=$4 RETURNING *`,[file.id,id,req.userId,uploadToken]);
    if(!result.rowCount) return res.status(409).json({ok:false,error:'รายการถูกบันทึกพร้อมรูปแล้ว กรุณาตรวจสถานะ'});
    res.json({ok:true,record:exposed(result.rows[0])});
  }catch(e){
    if(uploadToken&&safeId(req.params.id)&&req.userId)await db.query("UPDATE piece_inspections SET status='pending',upload_token=NULL WHERE record_id=$1 AND user_id=$2 AND status='uploading' AND upload_token=$3",[req.params.id,req.userId,uploadToken]).catch(console.error);
    next(e);
  }
});
app.get('/api/report',admin,async(req,res,next)=>{
  try {
    const limit=Math.min(Math.max(Number(req.query.limit)||50,1),200);
    const {rows}=await db.query('SELECT * FROM piece_inspections ORDER BY checked_at DESC LIMIT $1',[limit]);
    res.json({ok:true,records:rows.map(exposed)});
  }catch(e){next(e);}
});
app.get('/api/report/:id/image',admin,async(req,res,next)=>{
  try {
    const {rows:[row]}=await db.query('SELECT image_file_id FROM piece_inspections WHERE record_id=$1',[req.params.id]);
    if(!row?.image_file_id)return res.status(404).end();
    const response=await drive.files.get({fileId:row.image_file_id,alt:'media'}, {responseType:'stream'});
    res.set('content-type',response.headers['content-type']||'image/jpeg');
    response.data.on('error',next).pipe(res);
  }catch(e){next(e);}
});

async function dispatchLine() {
  if(missing.length)return;
  const {rows}=await db.query(`UPDATE piece_inspections SET notification_status='sending',notification_attempts=notification_attempts+1,updated_at=now()
    WHERE record_id=(SELECT record_id FROM piece_inspections WHERE status='complete' AND
      (notification_status='pending' OR (notification_status='failed' AND updated_at<now()-interval '1 minute'*power(2,notification_attempts)) OR (notification_status='sending' AND updated_at<now()-interval '2 minutes'))
      AND notification_attempts<5 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`);
  const row=rows[0]; if(!row)return;
  try {
    const message=`${row.inspection_type} ${row.inspection_status}\nเครื่อง ${row.machine_no} · ${row.part_code}\nผู้แจ้ง ${row.reporter_name}\nRecord ID: ${row.record_id}`;
    const h=createHash('sha256').update(row.record_id).digest('hex');
    const retryKey=`${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
    const reply=await fetch('https://api.line.me/v2/bot/message/push',{method:'POST',headers:{authorization:`Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,'content-type':'application/json','X-Line-Retry-Key':retryKey},body:JSON.stringify({to:process.env.LINE_GROUP_ID,messages:[{type:'text',text:message}]})});
    // 409 with this stable retry key means LINE already accepted the request.
    if(!reply.ok && reply.status!==409)throw new Error(`LINE HTTP ${reply.status}: ${(await reply.text()).slice(0,200)}`);
    await db.query("UPDATE piece_inspections SET notification_status='sent',notification_sent_at=now(),notification_error=NULL WHERE record_id=$1",[row.record_id]);
  }catch(e){await db.query("UPDATE piece_inspections SET notification_status='failed',notification_error=$2 WHERE record_id=$1",[row.record_id,String(e.message).slice(0,300)]);}
}
app.use((err,_req,res,_next)=>{console.error(err);res.status(err.code==='LIMIT_FILE_SIZE'?413:500).json({ok:false,error:err.code==='LIMIT_FILE_SIZE'?'รูปใหญ่เกิน 5 MB':'ระบบขัดข้อง กรุณาตรวจสถานะก่อนส่งซ้ำ'});});
if(!missing.length){const ddl=await readFile(new URL('./schema.sql',import.meta.url),'utf8');await db.query(ddl);}
if(process.env.WORKER_ONLY==='true'){
  if(missing.length)throw new Error('Worker configuration incomplete');
  setInterval(()=>dispatchLine().catch(console.error),10000);
  dispatchLine().catch(console.error);
}else app.listen(process.env.PORT||3000,()=>console.log('First/Last test listening'));
