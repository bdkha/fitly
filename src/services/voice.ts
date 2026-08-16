import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { useCallback, useRef, useState } from 'react';

/**
 * Nhận dạng giọng nói bằng STT CỦA HỆ ĐIỀU HÀNH — miễn phí, nhanh, chạy được
 * gần như offline. Đổi lại hay nghe sai số/giờ và tên bài tập tiếng Anh
 * ("squat", "deadlift"), nên màn duyệt trước khi lưu là bắt buộc.
 *
 * Toàn bộ phụ thuộc vào expo-speech-recognition gói gọn trong file này. Nếu
 * module không build được với SDK 57 (rủi ro đã ghi trong SPEC.md) thì chỉ cần
 * thay file này bằng bản ghi âm rồi gửi audio lên Gemini.
 */

export type VoiceStatus = 'idle' | 'listening' | 'denied' | 'error';

export interface VoiceInput {
  status: VoiceStatus;
  /** Bản ghi tạm thời, cập nhật liên tục khi đang nói. */
  transcript: string;
  errorMessage: string | null;
  start: () => Promise<void>;
  stop: () => void;
}

export function useVoiceInput(onFinalResult: (text: string) => void): VoiceInput {
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [transcript, setTranscript] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const latest = useRef('');

  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results?.[0]?.transcript ?? '';
    latest.current = text;
    setTranscript(text);
    if (event.isFinal && text.trim().length > 0) {
      onFinalResult(text.trim());
    }
  });

  useSpeechRecognitionEvent('error', (event) => {
    setStatus('error');
    setErrorMessage(
      event.error === 'no-speech'
        ? 'Không nghe thấy gì. Thử nói lại gần micro hơn.'
        : 'Không nhận dạng được giọng nói. Bạn gõ tay cũng được.',
    );
  });

  useSpeechRecognitionEvent('end', () => {
    setStatus((current) => (current === 'listening' ? 'idle' : current));
    // Một số máy Android không gửi cờ isFinal — vớt lại kết quả cuối ở đây.
    const text = latest.current.trim();
    if (text.length > 0) onFinalResult(text);
  });

  const start = useCallback(async () => {
    setErrorMessage(null);
    setTranscript('');
    latest.current = '';

    const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!permission.granted) {
      setStatus('denied');
      setErrorMessage('Cần quyền micro để nhập bằng giọng nói.');
      return;
    }

    try {
      ExpoSpeechRecognitionModule.start({
        lang: 'vi-VN',
        interimResults: true,
        continuous: false,
        // Tên bài tập hay là tiếng Anh giữa câu tiếng Việt — gợi ý trước cho
        // bộ nhận dạng đỡ nghe nhầm.
        contextualStrings: [
          'squat',
          'deadlift',
          'plank',
          'cardio',
          'gym',
          'set',
          'rep',
          'tạ',
        ],
      });
      setStatus('listening');
    } catch {
      setStatus('error');
      setErrorMessage('Không khởi động được micro.');
    }
  }, []);

  const stop = useCallback(() => {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // đang không nghe thì thôi
    }
    setStatus('idle');
  }, []);

  return { status, transcript, errorMessage, start, stop };
}
