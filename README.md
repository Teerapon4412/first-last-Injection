# First / Last Piece — Render test

ระบบทดสอบแยกจาก Apps Script เดิม: LIFF → Express on Render → PostgreSQL + Google Drive. หลังบันทึกข้อมูลและรูปเสร็จ หน้า LIFF ใช้ `liff.sendMessages()` ส่งข้อความในนามผู้กรอกเข้าห้องกลุ่มที่เปิดฟอร์ม

## ตั้งค่า

1. LIFF ทดสอบต้องเปิด scopes `openid` และ `chat_message.write` และ Endpoint URL ชี้ Web Service ทดสอบ
2. Web Service ใช้ `DATABASE_URL`, `LINE_CHANNEL_ID` (LINE Login channel ที่มี LIFF), `LIFF_ID`, `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, `GOOGLE_DRIVE_FOLDER_ID` และ `ADMIN_TOKEN`. กรอกเฉพาะใน Render Environment และอย่าเก็บ secret ใน GitHub
3. `ADMIN_TOKEN` ต้องมีค่าก่อนเริ่ม Web Service เพื่อสร้างตารางฐานข้อมูลและเปิดหน้า Report
4. ให้ผู้กรอกแตะลิงก์ LIFF ทดสอบ **จากห้องกลุ่ม LINE** และรอจนหน้าเว็บแสดงว่าเก็บข้อมูล รูป และส่งข้อความเรียบร้อย การเปิดจาก Chrome หรือ Recently used services ใช้ `liff.sendMessages()` เข้ากลุ่มไม่ได้
5. หากข้อความส่งไม่สำเร็จ รายการและรูปยังคงอยู่; เปิดจากกลุ่ม เลือกรูปเดิม แล้วลองบันทึกรายการเดิมอีกครั้ง อย่าส่งรายการใหม่ซ้ำ

## Worker เดิม

`render.yaml` ยังคงประกาศ background worker จากต้นแบบเพื่อเลี่ยงการลบ resource เมื่อ Blueprint ซิงก์อัตโนมัติ แต่การแจ้งเตือนรุ่นนี้ไม่ใช้ worker, `LINE_CHANNEL_ACCESS_TOKEN` หรือ `LINE_GROUP_ID`. หยุด worker ทดสอบใน Render ด้วยตนเองหลังตรวจว่า Web Service ใช้โค้ดล่าสุดแล้ว. อย่าลบหรือเปลี่ยนระบบ Apps Script เดิม

## ข้อจำกัด

- ข้อความเข้ากลุ่มส่งจาก LIFF browser ของผู้กรอกเท่านั้น; หากผู้ใช้ปิดหน้าก่อนส่ง ข้อความจะไม่ถูกส่งจากเซิร์ฟเวอร์ในภายหลัง
- รายงาน `/report.html` ใช้ `ADMIN_TOKEN` สำหรับการทดสอบ ควรทำสิทธิ์รายบุคคลก่อนเปิดใช้งานจริง
- ยังไม่ได้ย้ายข้อมูลเก่าจาก Sheets/Drive
