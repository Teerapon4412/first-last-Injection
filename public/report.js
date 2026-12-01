const form=document.querySelector('#access'),rows=document.querySelector('#rows'),summary=document.querySelector('#summary');
const exportButton=document.querySelector('#exportExcel');
form.addEventListener('submit',async e=>{
  e.preventDefault();rows.replaceChildren();summary.textContent='กำลังโหลด…';
  const key=document.querySelector('#key').value;
  try{
    const response=await fetch('/api/report',{headers:{'x-admin-token':key}});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'โหลดไม่ได้');
    summary.textContent=`แสดง ${result.records.length} รายการล่าสุด`;
    exportButton.disabled=false;
    for(const r of result.records){
      const tr=document.createElement('tr');
      for(const value of [new Date(r.checkedAt).toLocaleString('th-TH'),r.inspectionType,r.machineNo,r.partCode,r.moldNo||'-',r.inspectionStatus,`${r.status} · LINE ${r.notificationStatus}`]){
        const td=document.createElement('td');td.textContent=value;tr.append(td);
      }
      const td=document.createElement('td');
      if(r.hasImage){const button=document.createElement('button');button.textContent='ดูรูป';button.onclick=async()=>{
        const response=await fetch(`/api/report/${encodeURIComponent(r.recordId)}/image`,{headers:{'x-admin-token':key}});
        if(!response.ok){alert('เปิดรูปไม่ได้');return;}
        const url=URL.createObjectURL(await response.blob());window.open(url,'_blank','noopener');setTimeout(()=>URL.revokeObjectURL(url),60000);
      };td.append(button);}tr.append(td);rows.append(tr);
    }
  }catch(err){exportButton.disabled=true;summary.textContent=err.message;}
});
exportButton.addEventListener('click',async()=>{
  exportButton.disabled=true;
  const original=exportButton.textContent;exportButton.textContent='กำลังสร้าง Excel…';
  try{
    const response=await fetch('/api/report/export',{headers:{'x-admin-token':document.querySelector('#key').value}});
    if(!response.ok){
      const body=await response.text();let message='ดาวน์โหลดไม่สำเร็จ';
      try{message=JSON.parse(body).error||message;}catch{}
      throw new Error(message);
    }
    const url=URL.createObjectURL(await response.blob());
    const link=document.createElement('a');link.href=url;link.download=`First_Last_Piece_${new Date().toISOString().slice(0,10)}.xlsx`;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(err){summary.textContent=`ดาวน์โหลด Excel ไม่สำเร็จ: ${err.message}`;}
  finally{exportButton.textContent=original;exportButton.disabled=false;}
});
