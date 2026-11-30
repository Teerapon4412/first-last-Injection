const form=document.querySelector('#form'),notice=document.querySelector('#auth'),progress=document.querySelector('#progress'),button=document.querySelector('#submit');
let liffId='';
function show(message){progress.hidden=false;progress.textContent=message;}
async function init(){
  try{
    const config=await (await fetch('/api/config')).json();liffId=config.liffId;
    if(!liffId||!window.liff)throw new Error('ยังไม่ได้ตั้งค่า LIFF_ID');
    await liff.init({liffId});
    if(!liff.isLoggedIn()){liff.login();return;}
    notice.textContent='เชื่อมต่อ LINE แล้ว';form.hidden=false;
    const ackId=localStorage.getItem('pieceAckPending');
    if(ackId)api(`/api/records/${encodeURIComponent(ackId)}/notified`,{method:'POST'}).then(()=>localStorage.removeItem('pieceAckPending')).catch(()=>{});
    const now=new Date();now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
    form.elements.checkedAt.value=now.toISOString().slice(0,16);
    const pending=localStorage.getItem('piecePending');
    const draft=JSON.parse(localStorage.getItem('pieceDraft')||'null');
    if(pending&&draft){for(const [key,value] of Object.entries(draft)){const element=form.elements[key];if(!element)continue;if(element instanceof RadioNodeList)element.value=value;else element.value=key==='checkedAt'?new Date(value).toISOString().slice(0,16):value;}}
    if(pending)show(`มีรายการค้าง ${pending} · เลือกรูปเดิม แล้วกดบันทึกเพื่อทำต่อ`);
  }catch(e){notice.textContent=`เปิดแบบฟอร์มไม่ได้: ${e.message}`;}
}
async function api(url,options={}){
  const token=liff.getIDToken();if(!token)throw new Error('ไม่พบ LINE ID token');
  // LIFF browser cannot call liff.login() again. A fresh launch is required
  // when its one-hour ID token has expired.
  try {
    const payload=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
    if(Number(payload.exp)*1000<=Date.now()+30000)throw new Error('LINE token หมดอายุ กรุณาปิดหน้าต่าง LIFF แล้วเปิดลิงก์จากกลุ่ม LINE ใหม่ เลือกรูปเดิมและกดบันทึกอีกครั้ง');
  }catch(e){if(e.message.startsWith('LINE token หมดอายุ'))throw e;}
  const response=await fetch(url,{...options,headers:{...(options.headers||{}),authorization:`Bearer ${token}`}});
  const result=await response.json();if(!response.ok||!result.ok){
    if(response.status===401&&result.error?.includes('token หมดอายุ'))throw new Error('LINE token หมดอายุ กรุณาปิดหน้าต่าง LIFF แล้วเปิดลิงก์จากกลุ่ม LINE ใหม่ เลือกรูปเดิมและกดบันทึกอีกครั้ง');
    throw new Error(result.error||`HTTP ${response.status}`);
  }return result;
}
async function notifyInChat(id,fields){
  if(localStorage.getItem(`pieceNotified:${id}`)==='sent')return;
  if(!liff.isInClient() || liff.getContext()?.type!=='group')throw new Error('บันทึกครบแล้ว แต่ต้องเปิด LIFF จากลิงก์ในกลุ่ม LINE เพื่อแจ้งเตือน');
  const message=`${fields.inspectionType} ${fields.inspectionStatus}\nเครื่อง ${fields.machineNo} · ${fields.partCode}\nผู้แจ้ง ${fields.reporterName}\nLeader ${fields.leaderName} · ${fields.shift}\nRecord ID: ${id}`;
  try{await liff.sendMessages([{type:'text',text:message}]);}
  catch(e){throw new Error(`บันทึกครบแล้ว แต่ส่ง LINE ไม่สำเร็จ (${e.code||'LIFF'}) กรุณาเปิดจากลิงก์ในกลุ่มแล้วลองอีกครั้ง`);}
  // Persist before acknowledging to avoid a second message if the acknowledgement fails.
  localStorage.setItem(`pieceNotified:${id}`,'sent');
  localStorage.setItem('pieceAckPending',id);
}
form.addEventListener('submit',async event=>{
  event.preventDefault();button.disabled=true;
  let id=localStorage.getItem('piecePending');
  if(!id){id=`PIECE-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;localStorage.setItem('piecePending',id);}
  try{
    const fields=Object.fromEntries(new FormData(form).entries());delete fields.image;
    fields.recordId=id;fields.checkedAt=new Date(fields.checkedAt).toISOString();
    if(!localStorage.getItem('pieceDraft'))localStorage.setItem('pieceDraft',JSON.stringify(fields));
    show('กำลังบันทึกข้อมูล…');
    let {record}=await api('/api/records',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(fields)});
    if(record.status!=='complete'){
      show('บันทึกข้อมูลแล้ว · กำลังอัปโหลดรูป…');
      const file=form.elements.image.files[0];if(!file)throw new Error('กรุณาเลือกรูป');
      const body=new FormData();body.append('image',file);
      ({record}=await api(`/api/records/${encodeURIComponent(id)}/image`,{method:'POST',body}));
    }
    show('บันทึกข้อมูลและรูปครบแล้ว · กำลังแจ้งกลุ่ม LINE…');
    await notifyInChat(id,fields);
    try{await api(`/api/records/${encodeURIComponent(id)}/notified`,{method:'POST'});localStorage.removeItem('pieceAckPending');}catch(e){console.warn('Notification acknowledgement delayed:',e.message);}
    localStorage.removeItem('piecePending');localStorage.removeItem('pieceDraft');
    show(`บันทึกข้อมูลและรูปครบแล้ว\nเลขที่บันทึก: ${id}\nส่งข้อความเข้ากลุ่ม LINE แล้ว`);
    form.reset();button.disabled=false;
  }catch(e){show(`รายการ ${id} ยังไม่เสร็จ: ${e.message}\nตรวจรายการหรือกดบันทึกอีกครั้งด้วยข้อมูลและรูปเดิม`);button.disabled=false;}
});
init();
