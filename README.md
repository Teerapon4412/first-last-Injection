# First / Last Piece — Render test project

ระบบทดสอบแยกจาก Apps Script เดิม: LIFF → Express on Render → Postgres + Google Drive → LINE Messaging API. หน้า `/report.html` แสดงข้อมูลจาก Postgres รูปจาก Drive ผ่าน proxy ที่ต้องใช้รหัสผู้ดูรายงาน

## เตรียมก่อนใช้งาน

1. สร้าง repository ใหม่สำหรับโค้ดนี้ และ Render Blueprint จาก `render.yaml`; Blueprint มี web service, Postgres และ LINE background worker แยกกัน ใช้ LINE กลุ่มทดสอบก่อน
2. สร้าง LINE LIFF สำหรับทดสอบ ชี้ Endpoint URL มาที่ Render test service; ต้องเป็น channel ที่เปิด OpenID Connect และใช้ `LINE_CHANNEL_ID` ตรงกัน
3. เตรียม Google OAuth client และ refresh token ของบัญชีที่มีสิทธิ์เขียนในโฟลเดอร์ Drive ทดสอบ โดยเปิด Drive API; ใส่ค่าที่ Render Environment (ไม่ใส่ใน Git)
4. กำหนด `LINE_CHANNEL_ACCESS_TOKEN` กับ `LINE_GROUP_ID` ของกลุ่มทดสอบ; บอทต้องอยู่ในกลุ่มนั้น; ตั้ง `ADMIN_TOKEN` เป็นค่ายาวแบบสุ่ม
5. เปิด `/health` ตรวจตอบ `ok:true`; จากนั้นทดสอบ LIFF บนมือถือจริงและกรณีเน็ตหลุด

ค่า secret ใน `render.yaml` เป็น `sync:false` และต้องกรอกเองทั้ง web และ worker; worker ใช้ `LINE_CHANNEL_ACCESS_TOKEN` และ `LINE_GROUP_ID` ของกลุ่มทดสอบเท่านั้น ถ้า config ไม่ครบ หน้าเว็บยังเปิดได้ แต่คำขอจะไม่สำเร็จ

## ข้อจำกัดต้นแบบที่ต้องปิดก่อนใช้งานจริง

- การยืนยัน LINE ใช้ ID token จาก LIFF; ต้องตรวจวิธีได้ token ของ channel ที่ใช้อยู่จริง
- Report ใช้ `ADMIN_TOKEN` ชั่วคราว ควรเปลี่ยนเป็นสิทธิ์รายบุคคลสำหรับการใช้งานจริง
- LINE worker แยก process และ retry สถานะ `sending` ค้างหลัง 2 นาทีด้วย retry key เดิม ตรวจสถานะ `failed` เมื่อเกิน 5 ครั้งผ่าน Report เพื่อแก้ไขด้วยผู้ดูแล
- การอัปโหลดซ้ำพร้อมกันถูกล็อกด้วย `upload_token`; ถ้า Drive สำเร็จแต่ฐานข้อมูลล้มเหลวจะค้นไฟล์ชื่อเดิมเพื่อใช้ซ้ำ อย่างไรก็ตาม Drive อาจมีรูปกำพร้าจากข้อผิดพลาดที่ยังต้องตรวจตาม Record ID
- รูปเก่าจาก Drive/Sheets ยังไม่ได้ import; ทดสอบรายการใหม่ก่อน
- ยังไม่ได้ตรวจข้อความ LINE และหน้าฟอร์มเดิมแบบ pixel-to-pixel เพราะยังไม่มี source หน้า LIFF เดิม
- ราคา Render เป็นไปตาม plan ที่เลือกใน Blueprint; ตรวจยอดก่อนสร้างบริการ ไม่บันทึก token หรือรหัสผ่านใน repository

## ตรวจโค้ด

`npm install` แล้ว `npm run check`; การทดสอบครบเส้นทางต้องใช้ LINE, Postgres และ Google Drive test credentials จริง
