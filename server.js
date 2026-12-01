import express from 'express';
import multer from 'multer';
import pg from 'pg';
import { google } from 'googleapis';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {randomUUID,createHmac,timingSafeEqual} from 'node:crypto';
import sharp from 'sharp';
import ExcelJS from 'exceljs';

const app = express();
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const required = ['DATABASE_URL','LINE_CHANNEL_ID','LIFF_ID','GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','GOOGLE_OAUTH_REFRESH_TOKEN','GOOGLE_DRIVE_FOLDER_ID','ADMIN_TOKEN'];
const missing = required.filter(k => !process.env[k]);
if (missing.length) console.warn('Missing configuration:', missing.join(', '));
const oauth = new google.auth.OAuth2(process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET);
oauth.setCredentials({ refresh_token: process.env.GOOGLE_OAUTH_REFRESH_TOKEN });
const drive = google.drive({ version:'v3', auth:oauth });

app.use(express.json({limit:'64kb'}));
app.use(express.static(path.resolve('public')));
const upload = multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1}});
const safeId = id => /^[A-Za-z0-9_-]{8,100}$/.test(String(id||''));
const imageSignature=(id,expires)=>createHmac('sha256',process.env.GOOGLE_OAUTH_CLIENT_SECRET||'').update(`line-image-v1:${id}:${expires}`).digest('hex');

async function lineUser(req,res,next) {
  try {
    if (!process.env.LINE_CHANNEL_ID) throw new Error('LINE configuration missing');
    const token = (req.headers.authorization||'').replace(/^Bearer /,'');
    if (!token) return res.status(401).json({ok:false,error:'กรุณาเข้าสู่ LINE'});
    const body = new URLSearchParams({id_token:token,client_id:process.env.LINE_CHANNEL_ID});
    const reply = await fetch('https://api.line.me/oauth2/v2.1/verify',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body});
    const data = await reply.json();
    if (!reply.ok) {
      const reason = String(data.error_description||data.error||'unknown').slice(0,100);
      console.warn('LINE ID token verification failed:',reply.status,reason);
      return res.status(401).json({ok:false,error:reason==='IdToken expired.'?'LINE token หมดอายุ กรุณาเปิด LIFF ใหม่':'LINE token ไม่ผ่านการตรวจสอบ กรุณาตรวจ LINE_CHANNEL_ID และเปิด LIFF ใหม่'});
    }
    if (!data.sub || String(data.aud)!==String(process.env.LINE_CHANNEL_ID)) {
      console.warn('LINE ID token audience or subject mismatch');
      return res.status(401).json({ok:false,error:'LINE Channel ID ไม่ตรงกับ LIFF'});
    }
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
  for (const k of [...keys,'moldNo']) if (String(p[k]||'').length>200) throw new Error('ข้อมูลยาวเกินไป');
}
function exposed(row) {return {recordId:row.record_id,reporterName:row.reporter_name,inspectionType:row.inspection_type,machineNo:row.machine_no,partCode:row.part_code,moldNo:row.mold_no||'',checkedAt:row.checked_at,leaderName:row.leader_name,shift:row.shift,inspectionStatus:row.inspection_status,status:row.status,notificationStatus:row.notification_status,hasImage:!!row.image_file_id};}

app.get('/health',(_req,res)=>res.json({ok:true}));
app.get('/api/config',(_req,res)=>res.json({liffId:process.env.LIFF_ID||''}));
app.post('/api/records',lineUser,async(req,res,next)=>{
  try {
    const p=req.body;
    try{validate(p);}catch(e){return res.status(400).json({ok:false,error:e.message});}
    await db.query(`INSERT INTO piece_inspections(record_id,user_id,reporter_name,inspection_type,machine_no,part_code,checked_at,leader_name,shift,inspection_status,mold_no)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(record_id) DO NOTHING`,[p.recordId,req.userId,p.reporterName,p.inspectionType,p.machineNo,p.partCode,p.checkedAt,p.leaderName,p.shift,p.inspectionStatus,p.moldNo||null]);
    const {rows:[row]}=await db.query('SELECT * FROM piece_inspections WHERE record_id=$1',[p.recordId]);
    if(row.user_id!==req.userId) return res.status(409).json({ok:false,error:'เลขที่บันทึกถูกใช้แล้ว'});
    if(row.inspection_type!==p.inspectionType||row.machine_no!==p.machineNo||row.part_code!==p.partCode||row.mold_no!==(p.moldNo||null)||row.inspection_status!==p.inspectionStatus||row.reporter_name!==p.reporterName||row.leader_name!==p.leaderName||row.shift!==p.shift||new Date(row.checked_at).getTime()!==Date.parse(p.checkedAt))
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
app.post('/api/records/:id/notified',lineUser,async(req,res,next)=>{
  try {
    const {rows:[row]}=await db.query("UPDATE piece_inspections SET notification_status='sent',notification_sent_at=now(),notification_error=NULL,updated_at=now() WHERE record_id=$1 AND user_id=$2 AND status='complete' RETURNING *",[req.params.id,req.userId]);
    if(!row)return res.status(404).json({ok:false,error:'ไม่พบรายการที่บันทึกครบ'});
    res.json({ok:true,record:exposed(row)});
  }catch(e){next(e);}
});
app.get('/api/records/:id/notification-image',lineUser,async(req,res,next)=>{
  try{
    if(!safeId(req.params.id))return res.status(400).json({ok:false,error:'เลขที่รายการไม่ถูกต้อง'});
    const {rows:[row]}=await db.query("SELECT image_file_id FROM piece_inspections WHERE record_id=$1 AND user_id=$2 AND status='complete'",[req.params.id,req.userId]);
    if(!row?.image_file_id)return res.status(404).json({ok:false,error:'ไม่พบรูปของรายการ'});
    const expires=Math.floor(Date.now()/1000)+365*24*60*60;
    const signature=imageSignature(req.params.id,expires);
    res.json({ok:true,imageUrl:`/api/notification-images/${encodeURIComponent(req.params.id)}?expires=${expires}&signature=${signature}`});
  }catch(e){next(e);}
});
app.get('/api/notification-images/:id',async(req,res,next)=>{
  try{
    const {id}=req.params,{expires,signature}=req.query;
    if(!safeId(id)||typeof expires!=='string'||!/^\d{10}$/.test(expires)||Number(expires)<Date.now()/1000||typeof signature!=='string'||!(/^[a-f0-9]{64}$/.test(signature)))return res.status(403).end();
    if(!process.env.GOOGLE_OAUTH_CLIENT_SECRET)return res.status(503).end();
    if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(imageSignature(id,expires),'hex')))return res.status(403).end();
    const {rows:[row]}=await db.query("SELECT image_file_id FROM piece_inspections WHERE record_id=$1 AND status='complete'",[id]);
    if(!row?.image_file_id)return res.status(404).end();
    const response=await drive.files.get({fileId:row.image_file_id,alt:'media'},{responseType:'stream'});
    res.set({'content-type':'image/jpeg','cache-control':'public, max-age=86400','x-content-type-options':'nosniff'});
    response.data.on('error',next).pipe(sharp().rotate().resize({width:1024,height:1024,fit:'inside',withoutEnlargement:true}).jpeg({quality:78})).on('error',next).pipe(res);
  }catch(e){next(e);}
});
app.get('/api/report',admin,async(req,res,next)=>{
  try {
    const limit=Math.min(Math.max(Number(req.query.limit)||50,1),200);
    const {rows}=await db.query('SELECT * FROM piece_inspections ORDER BY checked_at DESC LIMIT $1',[limit]);
    res.json({ok:true,records:rows.map(exposed)});
  }catch(e){next(e);}
});
function reportFilter(query){
  const clauses=[],values=[];
  const add=(sql,value)=>{values.push(value);clauses.push(sql.replace('?',`$${values.length}`));};
  for(const key of ['from','to'])if(query[key]&&(!/^\d{4}-\d{2}-\d{2}$/.test(query[key])||Number.isNaN(Date.parse(query[key]))))throw new Error('วันที่ไม่ถูกต้อง');
  if(query.from)add("(checked_at AT TIME ZONE 'Asia/Bangkok')::date >= ?::date",query.from);
  if(query.to)add("(checked_at AT TIME ZONE 'Asia/Bangkok')::date <= ?::date",query.to);
  for(const [key,column] of [['machine','machine_no'],['type','inspection_type'],['result','inspection_status']]){
    if(query[key]){
      if(typeof query[key]!=='string'||query[key].length>80)throw new Error('ตัวกรองไม่ถูกต้อง');
      add(`${column} = ?`,query[key]);
    }
  }
  return {where:clauses.length?` WHERE ${clauses.join(' AND ')}`:'',values};
}
app.get('/api/report/dashboard',admin,async(req,res,next)=>{
  try{
    let filter;try{filter=reportFilter(req.query);}catch(e){return res.status(400).json({ok:false,error:e.message});}
    const {where,values}=filter;
    const [totals,machines,days,recent,options]=await Promise.all([
      db.query(`SELECT COUNT(*)::int AS total,COUNT(*) FILTER (WHERE inspection_type='First Piece')::int AS first_piece,COUNT(*) FILTER (WHERE inspection_type='Last Piece')::int AS last_piece,COUNT(*) FILTER (WHERE inspection_status='OK')::int AS ok,COUNT(*) FILTER (WHERE inspection_status='NG')::int AS ng,COUNT(*) FILTER (WHERE status='complete')::int AS complete,COUNT(*) FILTER (WHERE notification_status='sent')::int AS notified FROM piece_inspections${where}`,values),
      db.query(`SELECT machine_no AS machine,COUNT(*)::int AS total,COUNT(*) FILTER (WHERE inspection_status='NG')::int AS ng FROM piece_inspections${where} GROUP BY machine_no ORDER BY total DESC,machine_no`,values),
      db.query(`SELECT to_char(checked_at AT TIME ZONE 'Asia/Bangkok','YYYY-MM-DD') AS day,COUNT(*)::int AS total,COUNT(*) FILTER (WHERE inspection_status='NG')::int AS ng FROM piece_inspections${where} GROUP BY 1 ORDER BY day DESC LIMIT 30`,values),
      db.query(`SELECT * FROM piece_inspections${where} ORDER BY checked_at DESC,record_id DESC LIMIT 200`,values),
      db.query('SELECT DISTINCT machine_no FROM piece_inspections ORDER BY machine_no')
    ]);
    res.json({ok:true,totals:totals.rows[0],machines:machines.rows,days:days.rows.reverse(),records:recent.rows.map(exposed),machineOptions:options.rows.map(row=>row.machine_no)});
  }catch(e){next(e);}
});
app.get('/api/report/export',admin,async(req,res,next)=>{
  try{
    let filter;try{filter=reportFilter(req.query);}catch(e){return res.status(400).json({ok:false,error:e.message});}
    const {rows}=await db.query(`SELECT * FROM piece_inspections${filter.where} ORDER BY checked_at DESC, record_id DESC`,filter.values);
    res.set({'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':`attachment; filename="First_Last_Piece_${new Date().toISOString().slice(0,10)}.xlsx"`,'cache-control':'no-store'});
    const workbook=new ExcelJS.stream.xlsx.WorkbookWriter({stream:res,useStyles:true});
    const sheet=workbook.addWorksheet('First Last Piece',{views:[{state:'frozen',ySplit:1}]});
    sheet.columns=[
      {header:'เลขที่รายการ',key:'recordId',width:37},
      {header:'วันเวลาตรวจ (ไทย)',key:'checkedAt',width:22},
      {header:'ประเภท',key:'inspectionType',width:18},
      {header:'เครื่องจักร',key:'machineNo',width:14},
      {header:'รหัสชิ้นงาน',key:'partCode',width:26},
      {header:'Number Mold',key:'moldNo',width:17},
      {header:'ผลการตรวจ',key:'inspectionStatus',width:15},
      {header:'ชื่อ Leader',key:'leaderName',width:25},
      {header:'Shift',key:'shift',width:17},
      {header:'ชื่อผู้แจ้ง LINE',key:'reporterName',width:27},
      {header:'สถานะบันทึก',key:'status',width:19},
      {header:'สถานะแจ้ง LINE',key:'notificationStatus',width:19},
      {header:'มีรูป',key:'hasImage',width:12}
    ];
    sheet.autoFilter='A1:M1';
    sheet.getRow(1).eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF126E83'}};});
    sheet.getRow(1).commit();
    for(const row of rows){
      const checkedAt=new Date(new Date(row.checked_at).getTime()+7*60*60*1000);
      const excelRow=sheet.addRow({recordId:row.record_id,checkedAt,inspectionType:row.inspection_type,machineNo:row.machine_no,partCode:row.part_code,moldNo:row.mold_no||'',inspectionStatus:row.inspection_status,leaderName:row.leader_name,shift:row.shift,reporterName:row.reporter_name,status:row.status,notificationStatus:row.notification_status,hasImage:row.image_file_id?'มี':'ไม่มี'});
      excelRow.getCell('checkedAt').numFmt='dd/mm/yyyy hh:mm';
      excelRow.commit();
    }
    sheet.commit();await workbook.commit();
  }catch(e){if(res.headersSent){console.error('Report export failed:',e.message);res.destroy();}else next(e);}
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

app.use((err,_req,res,_next)=>{
  const googleCode=String(err?.response?.data?.error||err?.code||err?.message||'');
  // Google SDK errors may embed OAuth credentials in request config. Log only a code.
  console.error('Request failed:',googleCode.slice(0,80));
  const deletedClient=googleCode==='deleted_client';
  res.status(err.code==='LIMIT_FILE_SIZE'?413:500).json({ok:false,error:err.code==='LIMIT_FILE_SIZE'?'รูปใหญ่เกิน 5 MB':deletedClient?'Google OAuth client ถูกลบ กรุณาสร้าง OAuth Client ใหม่และอัปเดตค่า Google ใน Render':'ระบบขัดข้อง กรุณาตรวจสถานะก่อนส่งซ้ำ'});
});
if(!missing.length){const ddl=await readFile(new URL('./schema.sql',import.meta.url),'utf8');await db.query(ddl);}
app.listen(process.env.PORT||3000,()=>console.log('First/Last test listening'));
