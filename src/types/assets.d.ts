/**
 * Khai báo cho import CSS mà template mặc định của Expo dùng cho bản web.
 * App này chỉ chạy mobile; giữ shim để `tsc --noEmit` sạch, làm tín hiệu
 * kiểm tra kiểu còn đáng tin.
 */
declare module '*.css';
declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}
