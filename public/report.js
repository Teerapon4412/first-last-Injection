const form=document.querySelector('#access'),rows=document.querySelector('#rows'),summary=document.querySelector('#summary');
form.addEventListener('submit',async e=>{
  e.preventDefault();rows.replaceChildren();summary.textContent='กำลังโหลด…';
  const key=document.querySelector('#key').value;
  try{
    const response=await fetch('/api/report',{headers:{'x-admin-token':key}});
    const result=await response.json();if(!response.ok)throw new Error(result.error||'โหลดไม่ได้');
    summary.textContent=`แสดง ${result.records.length} รายการล่าสุด`;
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
  }catch(err){summary.textContent=err.message;}
});
