const access=document.querySelector('#access');
const filters=document.querySelector('#filters');
const summary=document.querySelector('#summary');
const content=document.querySelector('#dashboardContent');
const exportButton=document.querySelector('#exportExcel');
const rows=document.querySelector('#rows');
const number=new Intl.NumberFormat('th-TH');
const dateFormat=new Intl.DateTimeFormat('th-TH',{timeZone:'Asia/Bangkok',dateStyle:'short',timeStyle:'short'});
function query(){
  const params=new URLSearchParams();
  for(const [key,value] of new FormData(filters))if(value)params.set(key,value);
  return params.toString();
}
async function request(url){
  const response=await fetch(url,{headers:{'x-admin-token':document.querySelector('#key').value}});
  if(!response.ok){let message=`HTTP ${response.status}`;try{message=(await response.json()).error||message;}catch{}throw new Error(message);}
  return response;
}
function value(id,n){document.querySelector(id).textContent=number.format(n||0);}
function drawMachines(items){
  const chart=document.querySelector('#machineChart');chart.replaceChildren();
  if(!items.length){chart.textContent='ยังไม่มีรายการในช่วงที่เลือก';chart.classList.add('empty-chart');return;}
  chart.classList.remove('empty-chart');const max=Math.max(...items.map(item=>item.total),1);
  for(const item of items){
    const line=document.createElement('div');line.className='bar-item';
    const name=document.createElement('span');name.textContent=item.machine;
    const track=document.createElement('div');track.className='bar-track';
    const fill=document.createElement('div');fill.className='bar-fill';fill.style.width=`${100*item.total/max}%`;
    track.append(fill);const count=document.createElement('b');count.textContent=number.format(item.total);
    line.title=`${item.machine}: ทั้งหมด ${item.total}, NG ${item.ng}`;line.append(name,track,count);chart.append(line);
  }
}
function drawDays(items){
  const chart=document.querySelector('#dailyChart');chart.replaceChildren();
  if(!items.length){chart.textContent='ยังไม่มีรายการในช่วงที่เลือก';chart.classList.add('empty-chart');return;}
  chart.classList.remove('empty-chart');const max=Math.max(...items.map(item=>item.total),1);
  for(const item of items){
    const column=document.createElement('div');column.className='day-item';column.title=`${item.day}: ทั้งหมด ${item.total}, NG ${item.ng}`;
    const bars=document.createElement('div');bars.className='day-bars';
    const all=document.createElement('div');all.className='day-bar';all.style.height=`${100*item.total/max}%`;
    const ng=document.createElement('div');ng.className='day-bar ng';ng.style.height=`${item.ng?100*item.ng/max:0}%`;
    bars.append(all,ng);const label=document.createElement('span');label.className='day-label';label.textContent=item.day.slice(5).replace('-','/');
    column.append(bars,label);chart.append(column);
  }
}
function drawRows(records){
  rows.replaceChildren();document.querySelector('#recordCount').textContent=`แสดง ${number.format(records.length)} รายการล่าสุด (สูงสุด 200 รายการ)`;
  if(!records.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=10;td.textContent='ไม่พบรายการตามตัวกรอง';tr.append(td);rows.append(tr);return;}
  for(const record of records){
    const tr=document.createElement('tr');
    for(const [index,cellValue] of [dateFormat.format(new Date(record.checkedAt)),record.inspectionType,record.machineNo,record.partCode,record.moldNo||'–',record.inspectionStatus,record.reporterName,record.leaderName,`${record.status} · LINE ${record.notificationStatus}`].entries()){
      const td=document.createElement('td');
      if(index===5){const badge=document.createElement('span');badge.className=`badge ${record.inspectionStatus.toLowerCase()}`;badge.textContent=cellValue;td.append(badge);}
      else td.textContent=cellValue;
      tr.append(td);
    }
    const td=document.createElement('td');
    if(record.hasImage){const button=document.createElement('button');button.textContent='ดูรูป';button.addEventListener('click',async()=>{
      button.disabled=true;
      try{const response=await request(`/api/report/${encodeURIComponent(record.recordId)}/image`);const url=URL.createObjectURL(await response.blob());window.open(url,'_blank','noopener');setTimeout(()=>URL.revokeObjectURL(url),60000);}
      catch(e){summary.textContent=`เปิดรูปไม่ได้: ${e.message}`;}finally{button.disabled=false;}
    });td.append(button);}
    tr.append(td);rows.append(tr);
  }
}
async function loadDashboard(){
  summary.textContent='กำลังโหลด Dashboard…';
  try{
    const response=await request(`/api/report/dashboard?${query()}`);const data=await response.json();
    const machineSelect=document.querySelector('#machineFilter'),selected=machineSelect.value;
    machineSelect.replaceChildren(new Option('ทุกเครื่อง',''),...data.machineOptions.map(machine=>new Option(machine,machine)));
    machineSelect.value=selected;
    value('#totalCount',data.totals.total);value('#firstCount',data.totals.first_piece);value('#lastCount',data.totals.last_piece);
    value('#okCount',data.totals.ok);value('#ngCount',data.totals.ng);value('#sentCount',data.totals.notified);
    drawMachines(data.machines);drawDays(data.days);drawRows(data.records);
    const from=filters.elements.from.value,to=filters.elements.to.value;
    document.querySelector('#periodLabel').textContent=from||to?`ช่วงวันที่ ${from||'เริ่มต้น'} ถึง ${to||'ปัจจุบัน'}`:'ทุกช่วงเวลา';
    content.hidden=false;exportButton.disabled=false;
    summary.textContent=`สรุป ${number.format(data.totals.total)} รายการ · บันทึกพร้อมรูป ${number.format(data.totals.complete)} รายการ`;
  }catch(error){summary.textContent=`เปิด Dashboard ไม่ได้: ${error.message}`;}
}
access.addEventListener('submit',event=>{event.preventDefault();loadDashboard();});
filters.addEventListener('submit',event=>{event.preventDefault();loadDashboard();});
document.querySelector('#clearFilters').addEventListener('click',()=>{filters.reset();loadDashboard();});
exportButton.addEventListener('click',async()=>{
  exportButton.disabled=true;exportButton.textContent='กำลังสร้าง Excel…';
  try{
    const response=await request(`/api/report/export?${query()}`);
    const url=URL.createObjectURL(await response.blob());
    const link=document.createElement('a');link.href=url;link.download=`First_Last_Piece_${new Date().toISOString().slice(0,10)}.xlsx`;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  }catch(error){summary.textContent=`ดาวน์โหลด Excel ไม่สำเร็จ: ${error.message}`;}
  finally{exportButton.textContent='ดาวน์โหลด Excel';exportButton.disabled=false;}
});
