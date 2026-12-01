const form=document.querySelector('#form'),notice=document.querySelector('#auth'),progress=document.querySelector('#progress'),button=document.querySelector('#submit');
let liffId='';
let partCodes=new Set();
let moldNumbers=new Set();
let lineName='';
function searchableOptions(inputId,items){
  const input=document.querySelector(`#${inputId}`);
  const list=document.createElement('div');list.className='search-results';list.setAttribute('role','listbox');list.hidden=true;
  input.removeAttribute('list');input.after(list);
  let matches=[];let selected=0;
  function close(){list.hidden=true;list.replaceChildren();}
  function choose(item){input.value=item.value;input.dispatchEvent(new Event('change',{bubbles:true}));close();}
  function render(){
    const query=input.value.trim().toLocaleLowerCase();
    matches=items.filter(item=>!query||item.label.toLocaleLowerCase().includes(query)).slice(0,30);
    selected=0;list.replaceChildren();
    for(const [index,item] of matches.entries()){
      const option=document.createElement('button');option.type='button';option.className='search-option';
      option.setAttribute('role','option');option.textContent=item.label;
      option.addEventListener('pointerdown',event=>{event.preventDefault();choose(item);});
      option.addEventListener('click',()=>choose(item));list.append(option);
    }
    list.hidden=!matches.length;
  }
  input.addEventListener('input',render);input.addEventListener('focus',render);
  input.addEventListener('keydown',event=>{
    if(list.hidden)return;
    if(event.key==='Escape'){close();return;}
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){
      event.preventDefault();selected=(selected+(event.key==='ArrowDown'?1:-1)+matches.length)%matches.length;
      list.children[selected]?.scrollIntoView({block:'nearest'});return;
    }
    if(event.key==='Enter'&&matches.length){event.preventDefault();choose(matches[selected]);}
  });
  input.addEventListener('blur',()=>setTimeout(close,150));
}
function show(message){progress.hidden=false;progress.textContent=message;}
async function loadParts(){
  const response=await fetch('/parts.json');
  if(!response.ok)throw new Error('โหลด Master Data รหัสชิ้นงานไม่สำเร็จ');
  partCodes=new Set((await response.json()).map(code=>String(code).trim().toUpperCase()).filter(Boolean));
  const options=document.querySelector('#partOptions');
  options.replaceChildren(...[...partCodes].map(code=>new Option(code,code)));
  searchableOptions('partCode',[...partCodes].map(code=>({value:code,label:code})));
}
async function loadMolds(){
  const response=await fetch('/molds.json');
  if(!response.ok)throw new Error('โหลด Master Data Number Mold ไม่สำเร็จ');
  const molds=await response.json();
  moldNumbers=new Set(molds.map(item=>String(item.number).trim()));
  document.querySelector('#moldOptions').replaceChildren(...molds.map(item=>new Option(`${item.number} · ${item.name}`,item.number)));
  searchableOptions('moldNo',molds.map(item=>({value:String(item.number),label:`${item.number} · ${item.name}`})));
}
function restoreDraft(){
  const draft=JSON.parse(localStorage.getItem('pieceDraft')||'null');
  if(!draft)return false;
  for(const [key,value] of Object.entries(draft)){
    const element=form.elements[key];if(!element)continue;
    if(element instanceof RadioNodeList)element.value=value;
    else element.value=key==='checkedAt'?new Date(value).toISOString().slice(0,16):value;
  }
  return true;
}
const pendingActions=document.createElement('div');pendingActions.className='pending-actions';pendingActions.hidden=true;
const restoreButton=document.createElement('button');restoreButton.type='button';restoreButton.textContent='ใช้ข้อมูลรายการเดิม';
restoreButton.addEventListener('click',()=>{if(restoreDraft())show('คืนค่าข้อมูลรายการเดิมแล้ว · เลือกรูปเดิมแล้วกดบันทึก');});
const newButton=document.createElement('button');newButton.type='button';newButton.textContent='เริ่มรายการใหม่';
newButton.addEventListener('click',()=>{
  if(!confirm('เริ่มรายการใหม่? รายการเดิมจะยังอยู่ในระบบและอาจต้องตรวจสอบภายหลัง'))return;
  localStorage.removeItem('piecePending');localStorage.removeItem('pieceDraft');
  form.reset();form.elements.reporterName.value=lineName;form.elements.image.value='';form.elements.moldNo.required=true;pendingActions.hidden=true;
  show('เริ่มรายการใหม่แล้ว · กรอกข้อมูลและเลือกรูปใหม่ก่อนบันทึก');
});
pendingActions.append(restoreButton,newButton);progress.after(pendingActions);
async function init(){
  try{
    const config=await (await fetch('/api/config')).json();liffId=config.liffId;
    if(!liffId||!window.liff)throw new Error('ยังไม่ได้ตั้งค่า LIFF_ID');
    await liff.init({liffId});
    if(!liff.isLoggedIn()){liff.login();return;}
    await loadParts();
    await loadMolds();
    let profile;
    try{profile=await liff.getProfile();}catch(e){console.warn('LINE profile unavailable:',e.message);}
    lineName=String(profile?.displayName||liff.getDecodedIDToken()?.name||'').trim();
    if(!lineName)throw new Error('ไม่พบชื่อ LINE กรุณาเปิดสิทธิ์ profile ใน LIFF แล้วเปิดใหม่');
    document.querySelector('#lineName').textContent=lineName;
    const picture=document.querySelector('#profilePicture');
    if(profile?.pictureUrl)picture.src=profile.pictureUrl;
    document.querySelector('#lineProfile').hidden=false;
    form.elements.reporterName.value=lineName;
    notice.textContent='เชื่อมต่อ LINE แล้ว';form.hidden=false;
    const ackId=localStorage.getItem('pieceAckPending');
    if(ackId)api(`/api/records/${encodeURIComponent(ackId)}/notified`,{method:'POST'}).then(()=>localStorage.removeItem('pieceAckPending')).catch(()=>{});
    const now=new Date();now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
    form.elements.checkedAt.value=now.toISOString().slice(0,16);
    const pending=localStorage.getItem('piecePending');
    const draft=JSON.parse(localStorage.getItem('pieceDraft')||'null');
    if(pending&&draft){form.elements.moldNo.required=!!draft.moldNo;restoreDraft();}
    if(!pending)form.elements.reporterName.value=lineName;
    if(pending){pendingActions.hidden=false;show(`มีรายการค้าง ${pending} · เลือกรูปเดิม แล้วกดบันทึกเพื่อทำต่อ`);}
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
  const {imageUrl}=await api(`/api/records/${encodeURIComponent(id)}/notification-image`);
  const image=new URL(imageUrl,window.location.origin).href;
  const ok=fields.inspectionStatus==='OK',color=ok?'#06a653':'#d93040';
  const text=(value,color='#243746',weight='regular',size='sm')=>({type:'text',text:String(value),color,weight,size,wrap:true});
  const row=(label,value)=>({type:'box',layout:'horizontal',spacing:'sm',contents:[{...text(label,'#71808a'),flex:2},{...text(value),flex:3,align:'end'}]});
  const date=new Intl.DateTimeFormat('th-TH',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Bangkok'}).format(new Date(fields.checkedAt));
  const details=[row('เครื่องจักร',fields.machineNo),row('รหัสชิ้นงาน',fields.partCode)];
  if(fields.moldNo)details.push(row('Number Mold',fields.moldNo));
  details.push(row('ผลการตรวจ',fields.inspectionStatus),row('Leader',fields.leaderName),row('กะการทำงาน',fields.shift),row('วันที่ / เวลา',date));
  const message={type:'flex',altText:`${fields.inspectionType} ${fields.inspectionStatus} · ${fields.machineNo} · ${fields.partCode}`,contents:{type:'bubble',size:'mega',header:{type:'box',layout:'horizontal',backgroundColor:color,paddingAll:'lg',contents:[text(ok?'✓ OK':'✕ NG','#ffffff','bold','xl'),{...text(`${fields.inspectionType} Inspection`,'#ffffff','bold','md'),align:'end'}]},body:{type:'box',layout:'vertical',spacing:'md',contents:[{type:'box',layout:'horizontal',spacing:'md',contents:[{type:'image',url:image,size:'full',aspectRatio:'1:1',aspectMode:'cover',flex:2},{type:'box',layout:'vertical',spacing:'sm',flex:3,contents:details}]},{type:'box',layout:'vertical',backgroundColor:ok?'#e8f8ee':'#fdecef',cornerRadius:'md',paddingAll:'md',contents:[{...text(`${ok?'✓':'✕'} ผลการตรวจ: ${fields.inspectionStatus}`,color,'bold','lg'),align:'center'}]},text(`ผู้แจ้ง: ${fields.reporterName}`,'#71808a'),text(`เลขที่ ${id}`,'#a0a9af','regular','xs')]}}};
  try{await liff.sendMessages([message]);}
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
    const draft=JSON.parse(localStorage.getItem('pieceDraft')||'null');
    if(!lineName)throw new Error('ไม่พบชื่อ LINE กรุณาปิดและเปิด LIFF ใหม่');
    if(!draft)fields.reporterName=lineName;
    if(!draft){
      fields.partCode=fields.partCode.trim().toUpperCase();fields.moldNo=fields.moldNo.trim();
      if(!partCodes.has(fields.partCode))throw new Error('กรุณาเลือกรหัสชิ้นงานจาก Master Data');
      if(!moldNumbers.has(fields.moldNo))throw new Error('กรุณาเลือก Number Mold จาก Master Data');
    }
    if(draft&&Object.keys(fields).some(key=>(fields[key]||'')!==(draft[key]||''))){
      pendingActions.hidden=false;
      show(`รายการ ${id} มีข้อมูลต่างจากที่บันทึกไว้ · กด “ใช้ข้อมูลรายการเดิม” เพื่อทำต่อ หรือ “เริ่มรายการใหม่” หากต้องการเปลี่ยนข้อมูล`);
      button.disabled=false;return;
    }
    if(!localStorage.getItem('pieceDraft'))localStorage.setItem('pieceDraft',JSON.stringify(fields));
    show('กำลังบันทึกข้อมูล…');
    let {record}=await api('/api/records',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(fields)});
    if(record.status!=='complete'){
      show('บันทึกข้อมูลแล้ว · กำลังอัปโหลดรูป…');
      const file=form.elements.image.files[0];if(!file)throw new Error('กรุณาเลือกรูป');
      let uploadFile=file;
      if(file.type==='image/webp'){
        const bitmap=await createImageBitmap(file);
        const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
        canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close();
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.85));
        if(!blob)throw new Error('แปลงรูป WEBP ไม่สำเร็จ กรุณาเลือกรูป JPG หรือ PNG');
        uploadFile=new File([blob],file.name.replace(/\.webp$/i,'.jpg'),{type:'image/jpeg'});
      }
      const body=new FormData();body.append('image',uploadFile);
      ({record}=await api(`/api/records/${encodeURIComponent(id)}/image`,{method:'POST',body}));
    }
    show('บันทึกข้อมูลและรูปครบแล้ว · กำลังแจ้งกลุ่ม LINE…');
    await notifyInChat(id,fields);
    try{await api(`/api/records/${encodeURIComponent(id)}/notified`,{method:'POST'});localStorage.removeItem('pieceAckPending');}catch(e){console.warn('Notification acknowledgement delayed:',e.message);}
    localStorage.removeItem('piecePending');localStorage.removeItem('pieceDraft');
    pendingActions.hidden=true;
    show(`บันทึกข้อมูลและรูปครบแล้ว\nเลขที่บันทึก: ${id}\nส่งข้อความเข้ากลุ่ม LINE แล้ว`);
    form.reset();form.elements.reporterName.value=lineName;button.disabled=false;
  }catch(e){show(`รายการ ${id} ยังไม่เสร็จ: ${e.message}\nตรวจรายการหรือกดบันทึกอีกครั้งด้วยข้อมูลและรูปเดิม`);button.disabled=false;}
});
init();
