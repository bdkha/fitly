# Fitly — Tài liệu thiết kế

> Kết quả phiên thảo luận 2026-08-16. Đây là bản chốt trước khi code.

## 1. Sản phẩm là gì

App nhắc nhở trên điện thoại, tạo nhắc nhở bằng **ngôn ngữ tự nhiên** (gõ hoặc nói tiếng Việt),
trong đó AI hiểu được **ràng buộc lịch** chứ không chỉ parse ngày giờ.

Câu ví dụ gốc phải chạy được:

> "tạo nhắc nhở tập chân 3 lần 1 tuần vào khoảng 22h và tránh các nhắc nhở tập tay có sẵn"

Lõi generic (nhắc nhở gì cũng được), có **gói workout đè lên**: reminder gắn tag `workout`
sẽ mở thêm trường nhóm cơ / sets / reps và media minh họa.

## 2. Các quyết định đã chốt

| Hạng mục | Quyết định |
|---|---|
| Đối tượng | Cá nhân trước, kiến trúc sẵn sàng mở rộng sau |
| Nền tảng | React Native + Expo, **development build** (không dùng Expo Go) |
| Bộ não AI | Gemini, structured output theo JSON schema |
| Voice | STT của hệ điều hành → text → LLM. Gửi audio thẳng lên Gemini để dành làm fallback |
| Dữ liệu | Local-only, SQLite trên máy + export/import file zip |
| Nguồn né trùng | Chỉ nhắc nhở trong app (thiết kế solver nhận "busy blocks" đa nguồn để sau cắm calendar) |
| Kiểu nhắc | Notification + snooze, nhắc lại khi chưa xong, đính thumbnail |
| Quyền của AI | **Chỉ tạo mới**. Sửa/xóa làm bằng UI |
| Chọn ngày | AI đề xuất **2–3 phương án**, người dùng chọn |
| Máy code | Windows là chính (`D:\Code\noname`), Mac chỉ để build/test iOS |

## 3. Kiến trúc AI — hai tầng

Nguyên tắc cốt lõi: **LLM không được tự chọn ngày giờ cụ thể.**

```
Giọng nói ──STT hệ thống──┐
                          ├──► text ──► [Tầng 1: Gemini] ──► ReminderSpec (JSON)
Gõ phím ──────────────────┘                   ▲                      │
                                              │                      ▼
                                    context: reminder        [Tầng 2: Solver]
                                    đang có + tag                    │
                                                                     ▼
                                                       2–3 phương án lịch cụ thể
                                                                     │
                                                                     ▼
                                                      [UI duyệt] ──► Lưu ──► Đặt thông báo
```

**Tầng 1** chỉ dịch ý định sang cấu trúc. **Tầng 2** là code thường, deterministic, test được,
chạy offline, không tốn token khi sửa lịch.

### ReminderSpec — thứ Gemini phải trả về

```jsonc
{
  "title": "Tập chân",
  "type": "workout",              // "generic" | "workout"
  "tags": ["workout", "legs"],    // danh mục cố định, không cho bịa
  "frequency": { "kind": "weekly_count", "value": 3 },
  "preferred_window": { "start": "21:30", "end": "22:30" },  // "khoảng 22h" → cửa sổ ±30p
  "duration_min": 45,
  "constraints": [
    { "kind": "avoid_same_day_tag", "value": "arms" }
  ],
  "start_date": "2026-08-17",
  "end_date": null,
  "confidence": 0.9,
  "missing": []                   // trường AI không suy ra được → UI hỏi lại
}
```

Validate bằng zod sau khi nhận. AI trả sai schema → thử lại 1 lần → thất bại thì mở form thủ công.

### Danh mục tag cố định

`legs, arms, chest, back, shoulders, core, cardio, fullbody` (workout)
`health, study, work, home, personal` (generic)

AI chỉ được chọn trong danh sách này. Đây là điều kiện để ràng buộc "tránh tập tay" hoạt động.

### Quy tắc của Solver

1. Rải đều trong tuần (3 lần → cách nhật kiểu T2/T4/T6).
2. Giờ nằm trong `preferred_window`.
3. Loại ngày vi phạm `constraints`.
4. Tránh chồng lấn thời lượng với occurrence đã có.
5. Sinh 2–3 phương án khác nhau, mỗi phương án kèm **lý do bằng tiếng Việt**
   ("T3/T5/T7 — né ngày tập tay T2/T4/T6").
6. Không giải được → nói rõ vướng cái gì, đề xuất nới ràng buộc nào.

## 4. Mô hình dữ liệu

Điểm then chốt: **tách quy tắc lặp khỏi từng lần xảy ra.**

```
reminders (quy tắc)
  id, title, notes, type, tags[], frequency_kind, frequency_value,
  window_start, window_end, duration_min, timezone,
  start_date, end_date, is_active, created_at

constraints
  id, reminder_id, kind, value

occurrences (từng buổi cụ thể)
  id, reminder_id, scheduled_at, status, completed_at, rescheduled_from
  status: pending | done | skipped | missed

workout_details          -- chỉ khi type = workout
  reminder_id, muscle_group, sets, reps, weight_kg

media
  id, owner_type, owner_id, kind, local_uri, thumb_uri,
  width, height, duration_ms, bytes

notification_registry    -- để hủy đúng thông báo khi bấm Hoàn thành
  occurrence_id, notification_id, seq   -- seq 0 = chính, 1..n = nhắc lại
```

Không gộp `reminders` và `occurrences` — nếu gộp sẽ không làm được: đánh dấu hoàn thành từng
buổi, streak, bỏ qua 1 buổi, dời riêng 1 buổi.

## 5. Notification — thiết kế chống đứt

### Bài toán 64 slot của iOS

```
1 buổi = 1 thông báo chính + 2 nhắc lại = 3 slot
5 reminder × 3 buổi/tuần = 15 buổi/tuần = 45 slot/tuần
→ iOS chứa được ~1.4 tuần
```

**Độ phủ thực tế** (đo bằng `npm run check:notifications`, ngân sách iOS 58 slot, 2 lần nhắc lại):

| Tải | iOS phủ được | Android phủ được |
|---|---|---|
| 3 buổi/tuần | 44.3 ngày | 154 ngày |
| 7 buổi/tuần | 19.0 ngày | 66 ngày |
| **15 buổi/tuần** | **8.9 ngày** ⚠ | 30.8 ngày |
| 21 buổi/tuần | 6.3 ngày ⚠ | 22 ngày |

Từ khoảng 12 buổi/tuần trở lên, iOS không phủ nổi cửa sổ 10 ngày. App KHÔNG im lặng
trong trường hợp này: `diagnostics()` trả về `coverageShort` và màn Cài đặt nói thẳng
số ngày thực tế phủ được.

**Giải pháp:** rolling window 10 ngày.

- Nạp lại lịch mỗi lần mở app (foreground event).
- `expo-background-task` chạy nền định kỳ để nạp lại khi app không được mở.
- Thông báo cuối cửa sổ đóng vai trò cảnh báo "mở app để cập nhật lịch".
- Nếu không mở app 10 ngày liền, thông báo sẽ đứt. Đây là giới hạn iOS, không lách được.

### Nhắc lại khi chưa hoàn thành

Local notification không tự biết trạng thái. Cách làm:
đăng ký sẵn cả 3 lần → khi bấm **Hoàn thành**, app tra `notification_registry` và **hủy các lần còn lại**.
Hoạt động kể cả offline.

### Android

**expo-notifications âm thầm hạ cấp báo thức.** Đọc mã nguồn
`ExpoSchedulingDelegate.setupAlarm` (SDK 57):

```kotlin
if (SDK_INT < S || alarmManager.canScheduleExactAlarms()) {
  setExactAndAllowWhileIdle(...)   // chính xác
} else {
  setAndAllowWhileIdle(...)        // KHÔNG chính xác, hệ thống được dồn lại
}
```

Không ném lỗi, không ghi log. Thiếu quyền thì nhắc nhở 22:00 có thể kêu lúc 22:07 hoặc trễ hơn
trong Doze.

**Đo thật trên máy (Xiaomi, Android 15, targetSdk 36):**

```
$ adb shell cmd appops get app.fitly.mobile SCHEDULE_EXACT_ALARM
Uid mode: SCHEDULE_EXACT_ALARM: allow
```

Quyền được **cấp sẵn**, không bị từ chối. Vì vậy Fitly không xuất hiện trong danh sách
Cài đặt → Alarms & reminders — Android chỉ liệt kê ở đó những app đang chờ người dùng quyết định.
Kết luận: trên máy này báo thức là **chính xác**, không bị hạ cấp.

Đừng giả định điều ngược lại cho mọi máy: hành vi mặc định khác nhau giữa các phiên bản Android
và các ROM. **Không có API JS nào hỏi được trạng thái** — expo-notifications không expose
`canScheduleExactAlarms` — nên app không hiện được đúng/sai, chỉ mở thẳng
`android.settings.REQUEST_SCHEDULE_EXACT_ALARM` để người dùng tự kiểm tra khi thấy thông báo trễ.

- Android 13+ có `USE_EXACT_ALARM` (tự động cấp) nhưng Google Play giới hạn cho app đồng hồ
  báo thức/lịch — giai đoạn cá nhân không vướng, cần xem lại nếu lên store.
- Doze mode và **OEM tự kill app nền** (Xiaomi/Oppo/Vivo/Samsung) là rủi ro lớn nhất ở VN.
  Bắt buộc có màn hướng dẫn tắt tối ưu pin. Không có cách lách bằng code.

### MIUI không phát âm mặc định của hệ thống

Đo thật, 16/08/2026, Xiaomi/Android 15. Channel được tạo đúng:

```
mId='reminders-v2'  mImportance=5  mVibrationEnabled=true
mSound=content://settings/system/notification_sound
mUserLockedFields=0
```

Thông báo hiện ra nhưng **không tiếng, không rung**. Người dùng phải tự vào cài đặt channel
chọn một âm cụ thể; sau đó:

```
mSound=content://media/internal/audio/media/149?title=BirdCicada_preview
mUserLockedFields=30
```

Kết luận: MIUI bỏ qua con trỏ `settings/system/notification_sound` với app bên thứ ba. Channel
khai báo đúng vẫn ra im lặng, và **app không có cách nào biết** — không có lỗi, không có log.

**Hệ quả vận hành:** một khi `mUserLockedFields` khác 0, app vĩnh viễn không sửa được các
trường đó nữa (quy tắc Android, lựa chọn người dùng thắng). Vì vậy **không được đổi
`CHANNEL_ID` nữa** — đổi id là mất hết chỉnh tay của người dùng và họ phải bật lại từ đầu.
Chỉ bump khi thật sự buộc phải, và phải báo trước.

### Đính media vào thông báo

- iOS: `attachments` của expo-notifications — chạy được, hiện cả video.
- Android: expo-notifications **chưa expose BigPictureStyle**. Có thể phải viết config plugin nhỏ
  hoặc chấp nhận chỉ hiện icon. **Rủi ro trung bình — verify sớm ở Giai đoạn 1.**
- Với video luôn sinh thumbnail và dùng thumbnail cho thông báo, để 2 nền tảng nhất quán.

## 6. Media

- Chọn file: `expo-image-picker` (dùng PHPicker/Photo Picker của hệ thống → không cần quyền toàn bộ thư viện).
- **Luôn copy vào sandbox app** qua `expo-file-system`. Chỉ giữ URI sẽ mất file khi user xóa ảnh gốc.
- Ảnh: nén cạnh dài về 1600px (`expo-image-manipulator`) + sinh thumbnail 300px.
- Video: giới hạn 60 giây, sinh thumbnail bằng `expo-video-thumbnails`.
- Có màn hình xem dung lượng đã dùng + dọn media mồ côi.

## 7. Bảo mật & riêng tư

- **Không hard-code API key Gemini vào source.** Nhập ở màn Settings, lưu bằng `expo-secure-store`.
- Nội dung nhắc nhở được gửi lên Gemini khi tạo bằng AI. Giai đoạn cá nhân chấp nhận được;
  nếu lên store phải có privacy policy và khai báo trên App Store/Play Console.
- Toàn bộ dữ liệu còn lại nằm trên máy, không rời thiết bị.

## 8. Stack

| Vai trò | Thư viện |
|---|---|
| Khung | Expo (dev build) + expo-router |
| DB | expo-sqlite + Drizzle ORM |
| Thông báo | expo-notifications + expo-background-task |
| Giọng nói | expo-speech-recognition (cộng đồng, không phải first-party) |
| Media | expo-image-picker, expo-image-manipulator, expo-video-thumbnails, expo-file-system |
| Bí mật | expo-secure-store |
| Validate | zod |
| Build | EAS Build |

Tầng dữ liệu đi qua repository pattern — sau này cắm Supabase không phải viết lại UI.

## 9. Lộ trình

### Giai đoạn 1 — Lõi chạy được — ĐÃ XONG

Gõ/nói → AI sinh spec → solver đề xuất 2–3 phương án → duyệt → lưu → thông báo → đánh dấu
hoàn thành → màn chi tiết đính ảnh/video.

**Tiêu chí nghiệm thu còn lại cần thiết bị thật:** thông báo thực sự kêu sau khi khóa máy qua đêm.
Chưa xác nhận được cho tới khi có dev build.

### Giai đoạn 2 — ĐÃ XONG

Lịch tuần · Thư viện bài tập dùng lại · Thống kê + streak · Sao lưu/khôi phục ra file zip.

Một điểm thu hẹp có chủ đích: lịch tuần dùng **chạm để dời buổi** thay vì kéo thả. Kéo thả cần
tinh chỉnh cảm giác trên thiết bị thật, mà một thao tác kéo thả sai cảm giác còn tệ hơn danh
sách nút bấm chạy chắc chắn. Thêm sau khi có máy để thử.

### Để ngỏ, chưa làm

Kéo thả trong lịch tuần · sửa/xóa bằng giọng nói · đọc lịch hệ thống · gửi audio thẳng lên
Gemini · sync đa thiết bị · lên store.

## 11. Kiểm tra tự động

`npm run check` chạy toàn bộ. Tất cả đều chạy được trên máy dev Windows, không cần thiết bị.

| Lệnh | Phủ cái gì |
|---|---|
| `check:solver` | Bộ giải lịch, dùng chính câu ví dụ ở mục 1 |
| `check:repo` | Tầng dữ liệu trên SQLite thật (`node:sqlite`), gồm cả migration |
| `check:notifications` | Toán ngân sách 64 slot của iOS |
| `check:stats` | Quy tắc streak và tỷ lệ hoàn thành |
| `check:backup` | Sao lưu/khôi phục giữa hai database thật |
| `typecheck` | Toàn bộ mã nguồn |

Tầng dữ liệu test được nhờ mọi truy cập database đi qua interface `SqlDriver`: bản chạy thật
dùng `expo-sqlite`, bản test dùng `node:sqlite`.

## 10. Rủi ro đã nhận diện

| Rủi ro | Mức | Xử lý |
|---|---|---|
| OEM Android kill app nền → không kêu | **Cao** | Onboarding hướng dẫn tắt tối ưu pin; test máy thật sớm |
| iOS 64 notification | Cao | Rolling window 10 ngày + background task |
| Ảnh trên thông báo Android | Trung bình | Verify ở Giai đoạn 1; fallback chỉ hiện icon |
| ~~`expo-speech-recognition` mới hỗ trợ tới SDK 56~~ | **ĐÃ GIẢI QUYẾT** | Build thật trên Xiaomi Android 15 ngày 16/08/2026: `BUILD SUCCESSFUL in 12m 23s`, module biên dịch bình thường với SDK 57 / RN 0.86. Không cần fallback `expo-audio` |
| Báo thức không chính xác trên Android 12+ | **Cao** | expo-notifications âm thầm hạ cấp khi thiếu `SCHEDULE_EXACT_ALARM` (xem mục 5). Không có API JS để kiểm tra → màn Cài đặt hướng dẫn bật thủ công |
| MIUI chặn cài qua USB (`INSTALL_FAILED_USER_RESTRICTED`) | Thấp | Chỉ ảnh hưởng lúc phát triển. Bật "Cài đặt qua USB" trong Tùy chọn nhà phát triển, hoặc chép APK sang máy cài tay |
| STT nghe sai số/giờ và tên bài tập tiếng Anh | Trung bình | Bắt buộc màn duyệt trước khi lưu; fallback gửi audio lên Gemini |
| Gemini trả sai schema | Thấp | zod validate + retry 1 lần + fallback form thủ công |
| Media phình dung lượng | Thấp | Nén, giới hạn video 60s, màn quản lý dung lượng |
```
