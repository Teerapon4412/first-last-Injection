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
  const response=await fetch(url,{...options,headers:{...(options.headers||{}),authorization:`Bearer ${token}`}});
  const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.error||`HTTP ${response.status}`);return result;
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
    localStorage.removeItem('piecePending');localStorage.removeItem('pieceDraft');
    show(`บันทึกข้อมูลและรูปครบแล้ว\nเลขที่บันทึก: ${id}\nสถานะแจ้ง LINE: ${record.notificationStatus==='sent'?'ส่งแล้ว':'กำลังส่ง'}`);
    form.reset();button.disabled=false;
  }catch(e){show(`รายการ ${id} ยังไม่เสร็จ: ${e.message}\nตรวจรายการหรือกดบันทึกอีกครั้งด้วยข้อมูลและรูปเดิม`);button.disabled=false;}
});
init();
